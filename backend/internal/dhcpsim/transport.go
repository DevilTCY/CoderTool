package dhcpsim

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"runtime"
	"strconv"
	"sync"
)

// Iface is a local network interface that can be used to send packets.
type Iface struct {
	Name  string   `json:"name"`
	Index int      `json:"index"`
	MAC   string   `json:"mac"`
	Up    bool     `json:"up"`
	V4    []string `json:"v4"`
	V6    []string `json:"v6"`
}

func Interfaces() ([]Iface, error) {
	list, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	out := make([]Iface, 0, len(list))
	for _, it := range list {
		if it.Flags&net.FlagLoopback != 0 {
			continue
		}
		item := Iface{Name: it.Name, Index: it.Index, MAC: it.HardwareAddr.String(), Up: it.Flags&net.FlagUp != 0, V4: []string{}, V6: []string{}}
		addrs, _ := it.Addrs()
		for _, a := range addrs {
			n, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			if n.IP.To4() != nil {
				item.V4 = append(item.V4, n.String())
			} else {
				item.V6 = append(item.V6, n.String())
			}
		}
		if len(item.V4) == 0 && len(item.V6) == 0 {
			continue
		}
		out = append(out, item)
	}
	return out, nil
}

// dispatcher routes responses from every source to the waiting step by transaction id.
type dispatcher struct {
	mu      sync.Mutex
	v6      bool
	waiting map[string]*waiter
	seen    map[string]bool
}

type waiter struct {
	ch       chan *Reply
	chaddr   net.HardwareAddr
	clientID []byte
}

func newDispatcher(v6 bool) *dispatcher {
	return &dispatcher{v6: v6, waiting: map[string]*waiter{}, seen: map[string]bool{}}
}

func (d *dispatcher) wait(xid []byte, chaddr net.HardwareAddr, clientID []byte) chan *Reply {
	ch := make(chan *Reply, 4)
	d.mu.Lock()
	d.waiting[string(xid)] = &waiter{ch: ch, chaddr: chaddr, clientID: clientID}
	d.mu.Unlock()
	return ch
}

func (d *dispatcher) done(xid []byte) {
	d.mu.Lock()
	delete(d.waiting, string(xid))
	d.mu.Unlock()
}

func (d *dispatcher) requestSeen(xid []byte) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.seen[string(xid)]
}

func (d *dispatcher) forget(xid []byte) {
	d.mu.Lock()
	delete(d.seen, string(xid))
	d.mu.Unlock()
}

// feed takes one UDP payload. It returns true when the payload matched a waiting step.
func (d *dispatcher) feed(payload []byte, from, via string) bool {
	if d.v6 {
		if isRequest6(payload) {
			d.mu.Lock()
			d.seen[string(payload[1:4])] = true
			d.mu.Unlock()
			return false
		}
	} else if isRequest4(payload) {
		d.mu.Lock()
		d.seen[string(payload[4:8])] = true
		d.mu.Unlock()
		return false
	}
	var r *Reply
	var err error
	if d.v6 {
		r, err = decode6(payload)
	} else {
		r, err = decode4(payload)
	}
	if err != nil {
		return false
	}
	r.From, r.Via = from, via
	d.mu.Lock()
	w := d.waiting[string(r.xid)]
	d.mu.Unlock()
	if w == nil {
		return false
	}
	if !d.v6 && len(w.chaddr) > 0 && (len(r.chaddr) < len(w.chaddr) || !bytes.Equal(r.chaddr[:len(w.chaddr)], w.chaddr)) {
		return false
	}
	if d.v6 && len(w.clientID) > 0 && len(r.clientID) > 0 && !bytes.Equal(r.clientID, w.clientID) {
		return false
	}
	select {
	case w.ch <- r:
	default:
	}
	return true
}

// local sends from this host and reads responses addressed to the client port.
type local struct {
	conn      *net.UDPConn
	v6        bool
	zone      string
	bound     string
	canListen bool
}

func clientPort(v6 bool) int {
	if v6 {
		return 546
	}
	return 68
}

func pickIface(name string) (*net.Interface, error) {
	if name == "" {
		return nil, nil
	}
	it, err := net.InterfaceByName(name)
	if err != nil {
		return nil, fmt.Errorf("找不到网卡 %s", name)
	}
	return it, nil
}

func ifaceIP(it *net.Interface, v6 bool) net.IP {
	if it == nil {
		return nil
	}
	addrs, _ := it.Addrs()
	for _, a := range addrs {
		n, ok := a.(*net.IPNet)
		if !ok {
			continue
		}
		if v6 && n.IP.To4() == nil && n.IP.IsLinkLocalUnicast() {
			return n.IP
		}
		if !v6 && n.IP.To4() != nil {
			return n.IP.To4()
		}
	}
	return nil
}

// openLocal binds the DHCP client port. Without it the host cannot receive server
// responses; when allowEphemeral is set the run continues and relies on capture.
func openLocal(ctx context.Context, p *Plan, allowEphemeral bool) (*local, []string, error) {
	v6 := p.V6()
	it, err := pickIface(p.Iface)
	if err != nil {
		return nil, nil, err
	}
	if v6 && it == nil {
		return nil, nil, errors.New("DHCPv6 直连需要选择发送网卡（用它的链路本地地址发组播）")
	}
	ip := ifaceIP(it, v6)
	if it != nil && ip == nil {
		return nil, nil, fmt.Errorf("网卡 %s 没有可用的 %s 地址", it.Name, map[bool]string{false: "IPv4", true: "IPv6 链路本地"}[v6])
	}
	network := "udp4"
	if v6 {
		network = "udp6"
	}
	zone := ""
	if it != nil {
		zone = it.Name
	}
	port := clientPort(v6)
	var candidates []string
	specific := ""
	if ip != nil {
		if v6 {
			specific = net.JoinHostPort(ip.String()+"%"+zone, strconv.Itoa(port))
		} else {
			specific = net.JoinHostPort(ip.String(), strconv.Itoa(port))
		}
	}
	// Windows delivers broadcasts to a socket bound to the interface address, and
	// that binding also picks the outgoing interface. Elsewhere bind the wildcard.
	if specific != "" && (runtime.GOOS == "windows" || v6) {
		candidates = append(candidates, specific)
	}
	if v6 {
		candidates = append(candidates, net.JoinHostPort("::", strconv.Itoa(port)))
	} else {
		candidates = append(candidates, net.JoinHostPort("0.0.0.0", strconv.Itoa(port)))
	}
	lc := net.ListenConfig{Control: controlFor(zone)}
	var firstErr error
	for _, addr := range candidates {
		pc, err := lc.ListenPacket(ctx, network, addr)
		if err == nil {
			return &local{conn: pc.(*net.UDPConn), v6: v6, zone: zone, bound: addr, canListen: true}, nil, nil
		}
		if firstErr == nil {
			firstErr = err
		}
	}
	hint := "Linux/macOS 需要 root 权限；Windows 上该端口可能被系统 DHCP 客户端独占。"
	if !allowEphemeral {
		return nil, nil, fmt.Errorf("无法占用本机 UDP %d 端口（%v）。%s服务端只会把响应发到这个端口；可开启「设备抓包」在服务端一侧观察响应", port, firstErr, hint)
	}
	eph := "0.0.0.0:0"
	if v6 {
		eph = net.JoinHostPort(ip.String()+"%"+zone, "0")
	} else if ip != nil {
		eph = net.JoinHostPort(ip.String(), "0")
	}
	pc, err := lc.ListenPacket(ctx, network, eph)
	if err != nil {
		return nil, nil, fmt.Errorf("无法打开本机 UDP 端口：%v", err)
	}
	warn := fmt.Sprintf("无法占用本机 UDP %d 端口（%v），改用临时端口 %s 发送。本机收不到响应，结果只来自设备抓包。%s", port, firstErr, pc.LocalAddr(), hint)
	return &local{conn: pc.(*net.UDPConn), v6: v6, zone: zone, bound: pc.LocalAddr().String()}, []string{warn}, nil
}

func (l *local) send(b []byte, dst *net.UDPAddr) error {
	_, err := l.conn.WriteToUDP(b, dst)
	return err
}

func (l *local) read(d *dispatcher) {
	buf := make([]byte, 65535)
	for {
		n, from, err := l.conn.ReadFromUDP(buf)
		if err != nil {
			return
		}
		if !l.canListen {
			continue
		}
		d.feed(append([]byte(nil), buf[:n]...), from.String(), "local")
	}
}

func (l *local) close() { _ = l.conn.Close() }

// destination picks where one step goes in direct mode.
func (l *local) destination(p *Plan, s *Step) (*net.UDPAddr, string) {
	if p.V6() {
		if p.Dest == "unicast" || s.Unicast {
			return &net.UDPAddr{IP: net.ParseIP(p.Server), Port: p.Port}, "单播 " + net.JoinHostPort(p.Server, strconv.Itoa(p.Port))
		}
		return &net.UDPAddr{IP: net.ParseIP("ff02::1:2"), Port: p.Port, Zone: l.zone}, "组播 [ff02::1:2]:" + strconv.Itoa(p.Port)
	}
	if s.Unicast || p.Dest == "unicast" {
		return &net.UDPAddr{IP: net.ParseIP(p.Server), Port: p.Port}, "单播 " + net.JoinHostPort(p.Server, strconv.Itoa(p.Port))
	}
	return &net.UDPAddr{IP: net.IPv4bcast, Port: p.Port}, "广播 255.255.255.255:" + strconv.Itoa(p.Port)
}
