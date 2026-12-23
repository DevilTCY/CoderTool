// Package dhcpsim sends DHCPv4/DHCPv6 client packets built by the desktop draft
// and correlates the server responses. Packets are sent from the local host in
// direct mode; replies may also be observed by capturing on the server over SSH.
package dhcpsim

import (
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"
)

const (
	MaxClients     = 512
	MaxSteps       = 16
	MaxConcurrency = 64
)

// Plan is the fully expanded run: every client with its own packets per step.
// Values that only exist after a previous response are left as placeholders.
type Plan struct {
	Protocol    string   `json:"protocol"`
	Iface       string   `json:"iface"`
	Server      string   `json:"server"`
	Port        int      `json:"port"`
	Dest        string   `json:"dest"`
	TimeoutMs   int      `json:"timeoutMs"`
	Retries     int      `json:"retries"`
	Concurrency int      `json:"concurrency"`
	Capture     bool     `json:"capture"`
	Device      string   `json:"device"`
	Clients     []Client `json:"clients"`
}

type Client struct {
	IP    string `json:"ip"`
	MAC   string `json:"mac"`
	ID    string `json:"id"`
	Steps []Step `json:"steps"`
}

type Step struct {
	Msg     string  `json:"msg"`
	State   string  `json:"state"`
	Expect  string  `json:"expect"`
	Unicast bool    `json:"unicast"`
	Packet  Packet  `json:"packet"`
	parsed  *parsed `json:"-"`
}

// Packet is the wire description produced by the draft encoder.
// IPv4 uses the BOOTP header fields; IPv6 uses MsgType and the option tree.
type Packet struct {
	XID     string `json:"xid"`
	Flags   int    `json:"flags"`
	Ciaddr  Val    `json:"ciaddr"`
	Giaddr  string `json:"giaddr"`
	Hops    int    `json:"hops"`
	Chaddr  string `json:"chaddr"`
	MsgType int    `json:"msgType"`
	Opts    []Opt  `json:"opts"`
}

// Val is either a literal value or a placeholder resolved from an earlier response.
type Val struct {
	V  string `json:"v,omitempty"`
	PH string `json:"ph,omitempty"`
}

type Opt struct {
	Code int    `json:"code"`
	Hex  string `json:"hex,omitempty"`
	PH   string `json:"ph,omitempty"`
	Head string `json:"head,omitempty"`
	Sub  []Opt  `json:"sub,omitempty"`
	// HasHex distinguishes an empty value (Rapid Commit) from a missing one.
	HasHex bool `json:"hasHex,omitempty"`
}

type parsed struct {
	xid    []byte
	chaddr net.HardwareAddr
}

func (p *Plan) V6() bool { return p.Protocol == "ipv6" }

func (p *Plan) Timeout() time.Duration { return time.Duration(p.TimeoutMs) * time.Millisecond }

// Normalize fills defaults and rejects plans that cannot be sent as described.
func (p *Plan) Normalize() error {
	switch p.Protocol {
	case "ipv4", "ipv6":
	default:
		return errors.New("协议只能是 ipv4 或 ipv6")
	}
	if p.Port == 0 {
		if p.V6() {
			p.Port = 547
		} else {
			p.Port = 67
		}
	}
	if p.Port < 1 || p.Port > 65535 {
		return errors.New("服务端端口要在 1–65535 之间")
	}
	if p.Dest == "" {
		p.Dest = "broadcast"
	}
	if p.Dest != "broadcast" && p.Dest != "unicast" {
		return errors.New("发送目标只能是广播或单播")
	}
	if p.TimeoutMs == 0 {
		p.TimeoutMs = 3000
	}
	if p.TimeoutMs < 200 || p.TimeoutMs > 60000 {
		return errors.New("超时要在 200–60000 毫秒之间")
	}
	if p.Retries < 0 || p.Retries > 10 {
		return errors.New("重试次数要在 0–10 之间")
	}
	if p.Concurrency == 0 {
		p.Concurrency = 8
	}
	if p.Concurrency < 1 || p.Concurrency > MaxConcurrency {
		return fmt.Errorf("并发数要在 1–%d 之间", MaxConcurrency)
	}
	p.Server = strings.TrimSpace(p.Server)
	if p.Server != "" {
		ip := net.ParseIP(strings.Trim(p.Server, "[]"))
		if ip == nil || (ip.To4() != nil) == p.V6() {
			return fmt.Errorf("服务端地址 %s 不是有效的 %s 地址", p.Server, map[bool]string{false: "IPv4", true: "IPv6"}[p.V6()])
		}
		p.Server = ip.String()
	}
	if p.Capture && strings.TrimSpace(p.Device) == "" {
		return errors.New("设备抓包需要先在「去向」选择目标设备")
	}
	if len(p.Clients) == 0 {
		return errors.New("没有可发送的客户端")
	}
	if len(p.Clients) > MaxClients {
		return fmt.Errorf("一次最多发送 %d 个客户端", MaxClients)
	}
	needServer := false
	for ci := range p.Clients {
		c := &p.Clients[ci]
		if len(c.Steps) == 0 {
			return fmt.Errorf("客户端 %s 没有步骤", c.IP)
		}
		if len(c.Steps) > MaxSteps {
			return fmt.Errorf("每个客户端最多 %d 个步骤", MaxSteps)
		}
		for si := range c.Steps {
			s := &c.Steps[si]
			pp, err := parseStep(p.V6(), s)
			if err != nil {
				return fmt.Errorf("客户端 %s 第 %d 步：%w", c.IP, si+1, err)
			}
			s.parsed = pp
			if s.Unicast || p.Dest == "unicast" {
				needServer = true
			}
		}
	}
	if needServer && p.Server == "" {
		return errors.New("有报文需要单播到服务端，请在「去向」选择设备或填写服务端地址")
	}
	return nil
}

func parseStep(v6 bool, s *Step) (*parsed, error) {
	if s.Msg == "" {
		return nil, errors.New("缺少报文类型")
	}
	xid, err := hex.DecodeString(s.Packet.XID)
	want := 4
	if v6 {
		want = 3
	}
	if err != nil || len(xid) != want {
		return nil, fmt.Errorf("事务号应为 %d 字节十六进制", want)
	}
	out := &parsed{xid: xid}
	if v6 {
		if s.Packet.MsgType < 1 || s.Packet.MsgType > 255 {
			return nil, errors.New("DHCPv6 消息类型无效")
		}
	} else {
		mac, err := net.ParseMAC(s.Packet.Chaddr)
		if err != nil || len(mac) != 6 {
			return nil, errors.New("chaddr 不是有效的 MAC")
		}
		out.chaddr = mac
		if s.Packet.Ciaddr.PH == "" && s.Packet.Ciaddr.V != "" && net.ParseIP(s.Packet.Ciaddr.V).To4() == nil {
			return nil, errors.New("ciaddr 不是有效的 IPv4")
		}
		if s.Packet.Giaddr != "" && net.ParseIP(s.Packet.Giaddr).To4() == nil {
			return nil, errors.New("giaddr 不是有效的 IPv4")
		}
	}
	if err := checkOpts(s.Packet.Opts); err != nil {
		return nil, err
	}
	return out, nil
}

func checkOpts(list []Opt) error {
	for _, o := range list {
		if o.Hex != "" || o.HasHex {
			if _, err := hex.DecodeString(o.Hex); err != nil {
				return fmt.Errorf("选项 %d 的十六进制值无效", o.Code)
			}
			continue
		}
		if o.Head != "" {
			if _, err := hex.DecodeString(o.Head); err != nil {
				return fmt.Errorf("选项 %d 的头部无效", o.Code)
			}
		}
		if len(o.Sub) > 0 {
			if err := checkOpts(o.Sub); err != nil {
				return err
			}
			continue
		}
		if o.PH == "" && o.Head == "" {
			return fmt.Errorf("选项 %d 没有值", o.Code)
		}
	}
	return nil
}
