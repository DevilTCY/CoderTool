package dhcpsim

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/hex"
	"io"
	"net"
	"strings"
	"sync"
	"testing"
	"time"
)

type recorder struct {
	mu      sync.Mutex
	results map[[2]int]Result
	logs    []string
}

func newRecorder() *recorder { return &recorder{results: map[[2]int]Result{}} }

func (r *recorder) Result(res Result) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.results[[2]int{res.Client, res.Step}] = res
}

func (r *recorder) Log(level, text string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.logs = append(r.logs, level+" "+text)
}

func (r *recorder) get(c, s int) Result {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.results[[2]int{c, s}]
}

func discover(mac string, xid string) Step {
	return Step{Msg: "DISCOVER", Expect: "OFFER", Packet: Packet{XID: xid, Flags: 0x8000, Chaddr: mac, Opts: []Opt{
		{Code: 53, Hex: "01"}, {Code: 61, Hex: "01" + strings.ReplaceAll(mac, ":", "")}, {Code: 55, Hex: "01030f06"},
	}}}
}

func request(mac string, xid string) Step {
	return Step{Msg: "REQUEST", State: "selecting", Expect: "ACK", Packet: Packet{XID: xid, Flags: 0x8000, Chaddr: mac, Opts: []Opt{
		{Code: 53, Hex: "03"}, {Code: 50, PH: "OFFER.yiaddr"}, {Code: 54, PH: "OFFER.Server-ID"},
	}}}
}

func release(mac string, xid string) Step {
	return Step{Msg: "RELEASE", Expect: "无响应", Unicast: true, Packet: Packet{XID: xid, Chaddr: mac, Ciaddr: Val{PH: "ACK.yiaddr"}, Opts: []Opt{
		{Code: 53, Hex: "07"}, {Code: 54, PH: "ACK.Server-ID"},
	}}}
}

func reply4(req []byte, msgType byte, yiaddr, server net.IP) []byte {
	b := make([]byte, 236)
	b[0], b[1], b[2] = 2, 1, 6
	copy(b[4:8], req[4:8])
	copy(b[10:12], req[10:12])
	copy(b[16:20], yiaddr.To4())
	copy(b[28:44], req[28:44])
	b = append(b, magicCookie...)
	b = append(b, 53, 1, msgType, 54, 4)
	b = append(b, server.To4()...)
	b = append(b, 51, 4, 0, 0, 0x0e, 0x10, 255)
	return b
}

func options4(b []byte) map[byte][]byte {
	out := map[byte][]byte{}
	opts := b[240:]
	for i := 0; i < len(opts) && opts[i] != 255; {
		if opts[i] == 0 {
			i++
			continue
		}
		out[opts[i]] = opts[i+2 : i+2+int(opts[i+1])]
		i += 2 + int(opts[i+1])
	}
	return out
}

func TestEncode4FillsPlaceholders(t *testing.T) {
	s := request("00:11:22:00:00:01", "0a0b0c0d")
	if _, err := parseStep(false, &s); err != nil {
		t.Fatal(err)
	}
	mac, _ := net.ParseMAC(s.Packet.Chaddr)
	if _, err := encode4(s.Packet, []byte{1, 2, 3, 4}, mac, memo{}); err == nil || !strings.Contains(err.Error(), "OFFER.yiaddr") {
		t.Fatalf("missing placeholder should fail, got %v", err)
	}
	m := memo{"OFFER.yiaddr": net.ParseIP("192.0.2.9").To4(), "OFFER.Server-ID": net.ParseIP("192.0.2.1").To4()}
	b, err := encode4(s.Packet, []byte{1, 2, 3, 4}, mac, m)
	if err != nil {
		t.Fatal(err)
	}
	if len(b) < 300 || b[0] != 1 || !bytes.Equal(b[4:8], []byte{1, 2, 3, 4}) || b[10] != 0x80 || !bytes.Equal(b[28:34], mac) {
		t.Fatalf("bad header % x", b[:44])
	}
	o := options4(b)
	if !bytes.Equal(o[50], []byte{192, 0, 2, 9}) || !bytes.Equal(o[54], []byte{192, 0, 2, 1}) || !bytes.Equal(o[53], []byte{3}) {
		t.Fatalf("options %v", o)
	}
}

func TestDecode4AndJudge(t *testing.T) {
	s := discover("00:11:22:00:00:01", "01020304")
	mac, _ := net.ParseMAC(s.Packet.Chaddr)
	req, _ := encode4(s.Packet, []byte{1, 2, 3, 4}, mac, memo{})
	r, err := decode4(reply4(req, 2, net.ParseIP("10.0.0.5"), net.ParseIP("10.0.0.1")))
	if err != nil {
		t.Fatal(err)
	}
	if r.Kind != "OFFER" || !bytes.Equal(r.values["OFFER.yiaddr"], []byte{10, 0, 0, 5}) || !bytes.Equal(r.values["OFFER.Server-ID"], []byte{10, 0, 0, 1}) {
		t.Fatalf("decoded %+v", r)
	}
	if pass, _ := judge(false, "OFFER", r); !pass {
		t.Fatal("OFFER should satisfy OFFER")
	}
	if pass, actual := judge(false, "NAK", r); pass || actual != "OFFER" {
		t.Fatal("OFFER should not satisfy NAK")
	}
	if _, err := decode4(req); err == nil {
		t.Fatal("a request is not a reply")
	}
}

func opt6(code uint16, data []byte) []byte {
	b := make([]byte, 4)
	binary.BigEndian.PutUint16(b, code)
	binary.BigEndian.PutUint16(b[2:], uint16(len(data)))
	return append(b, data...)
}

func TestDecode6StatusAndPlaceholders(t *testing.T) {
	addr := append(net.ParseIP("2001:db8::5").To16(), 0, 0, 0x0e, 0x10, 0, 0, 0x1c, 0x20)
	ia := append([]byte{0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0}, opt6(5, addr)...)
	msg := append([]byte{2, 0xaa, 0xbb, 0xcc}, opt6(1, []byte{0, 3, 0, 1, 1, 2, 3, 4, 5, 6})...)
	msg = append(msg, opt6(2, []byte{0, 1, 0, 1, 9, 9})...)
	msg = append(msg, opt6(3, ia)...)
	r, err := decode6(msg)
	if err != nil {
		t.Fatal(err)
	}
	if r.Kind != "ADVERTISE" || r.Status != "Success" || len(r.values["ADVERTISE.IAADDR"]) != 24 || !bytes.Equal(r.values["ADVERTISE.SERVERID"], []byte{0, 1, 0, 1, 9, 9}) {
		t.Fatalf("decoded %+v", r)
	}
	if pass, _ := judge(true, "ADVERTISE", r); !pass {
		t.Fatal("ADVERTISE expected")
	}
	nb := append([]byte{0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0}, opt6(13, append([]byte{0, 3}, "no binding"...))...)
	rep := append([]byte{7, 1, 2, 3}, opt6(3, nb)...)
	r, err = decode6(rep)
	if err != nil {
		t.Fatal(err)
	}
	if r.Status != "NoBinding" {
		t.Fatalf("status %s", r.Status)
	}
	if pass, _ := judge(true, "REPLY", r); pass {
		t.Fatal("NoBinding is not a plain success")
	}
	if pass, _ := judge(true, "REPLY · NoBinding", r); !pass {
		t.Fatal("NoBinding expected")
	}
}

func TestEncode6NestedPlaceholder(t *testing.T) {
	p := Packet{MsgType: 3, XID: "010203", Opts: []Opt{
		{Code: 1, Hex: "00030001001122000001"},
		{Code: 2, PH: "ADVERTISE.SERVERID"},
		{Code: 3, Head: "000000010000000000000000", Sub: []Opt{{Code: 5, PH: "ADVERTISE.IAADDR"}}},
		{Code: 14, HasHex: true},
	}}
	addr := append(net.ParseIP("2001:db8::5").To16(), make([]byte, 8)...)
	b, err := encode6(p, []byte{1, 2, 3}, memo{"ADVERTISE.SERVERID": {0, 1, 2}, "ADVERTISE.IAADDR": addr})
	if err != nil {
		t.Fatal(err)
	}
	opts, err := walk6(b[4:])
	if err != nil || len(opts) != 4 {
		t.Fatalf("opts %v %v", opts, err)
	}
	if opts[2].code != 3 || len(opts[2].data) != 12+4+24 || opts[3].code != 14 || len(opts[3].data) != 0 {
		t.Fatalf("ia %+v", opts)
	}
}

func pcapStream(frames [][]byte) []byte {
	var buf bytes.Buffer
	head := make([]byte, 24)
	binary.LittleEndian.PutUint32(head[0:], 0xa1b2c3d4)
	binary.LittleEndian.PutUint32(head[20:], linkSLL2)
	buf.Write(head)
	for _, f := range frames {
		rec := make([]byte, 16)
		binary.LittleEndian.PutUint32(rec[8:], uint32(len(f)))
		binary.LittleEndian.PutUint32(rec[12:], uint32(len(f)))
		buf.Write(rec)
		buf.Write(f)
	}
	return buf.Bytes()
}

func sll2IPv4UDP(src net.IP, sport, dport uint16, payload []byte) []byte {
	f := make([]byte, 20)
	binary.BigEndian.PutUint16(f[0:], 0x0800)
	ip := make([]byte, 20)
	ip[0], ip[9] = 0x45, 17
	copy(ip[12:16], src.To4())
	udp := make([]byte, 8)
	binary.BigEndian.PutUint16(udp[0:], sport)
	binary.BigEndian.PutUint16(udp[2:], dport)
	binary.BigEndian.PutUint16(udp[4:], uint16(8+len(payload)))
	f = append(f, ip...)
	f = append(f, udp...)
	return append(f, payload...)
}

func TestReadPcapSLL2(t *testing.T) {
	stream := pcapStream([][]byte{sll2IPv4UDP(net.ParseIP("10.0.0.1"), 67, 68, []byte("hello"))})
	var got []string
	if err := readPcap(bytes.NewReader(stream), false, func(p []byte, from string) { got = append(got, string(p)+"@"+from) }); err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0] != "hello@10.0.0.1:67" {
		t.Fatalf("got %v", got)
	}
}

// fakeServer answers DORA on loopback and records what it receives.
func fakeServer(t *testing.T, ack bool) (*net.UDPConn, *[][]byte) {
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	seen := [][]byte{}
	go func() {
		buf := make([]byte, 1500)
		for {
			n, from, err := conn.ReadFromUDP(buf)
			if err != nil {
				return
			}
			req := append([]byte(nil), buf[:n]...)
			mu.Lock()
			seen = append(seen, req)
			mu.Unlock()
			o := options4(req)
			back := &net.UDPAddr{IP: from.IP, Port: 68}
			switch o[53][0] {
			case 1:
				_, _ = conn.WriteToUDP(reply4(req, 2, net.ParseIP("10.0.0.5"), net.ParseIP("10.0.0.1")), back)
			case 3:
				if ack && bytes.Equal(o[50], []byte{10, 0, 0, 5}) && bytes.Equal(o[54], []byte{10, 0, 0, 1}) {
					_, _ = conn.WriteToUDP(reply4(req, 5, net.ParseIP("10.0.0.5"), net.ParseIP("10.0.0.1")), back)
				}
			}
		}
	}()
	return conn, &seen
}

func requirePort68(t *testing.T) {
	c, err := net.ListenUDP("udp4", &net.UDPAddr{Port: 68})
	if err != nil {
		t.Skip("本机无法绑定 UDP 68：", err)
	}
	c.Close()
}

func TestRunDORAOnLoopback(t *testing.T) {
	requirePort68(t)
	srv, seen := fakeServer(t, true)
	defer srv.Close()
	port := srv.LocalAddr().(*net.UDPAddr).Port
	plan := &Plan{Protocol: "ipv4", Server: "127.0.0.1", Port: port, Dest: "unicast", TimeoutMs: 500, Retries: 0, Concurrency: 2}
	for i, mac := range []string{"00:11:22:00:00:01", "00:11:22:00:00:02"} {
		x := hex.EncodeToString([]byte{0xde, 0xad, 0, byte(i)})
		plan.Clients = append(plan.Clients, Client{IP: "10.0.0.5", MAC: mac, Steps: []Step{discover(mac, x), request(mac, x), release(mac, "ffff00"+hex.EncodeToString([]byte{byte(i)}))}})
	}
	rec := newRecorder()
	sum, err := Run(context.Background(), plan, Options{}, rec)
	if err != nil {
		t.Fatal(err)
	}
	if sum.Total != 6 || sum.Pass != 6 {
		t.Fatalf("summary %+v logs %v", sum, rec.logs)
	}
	if r := rec.get(0, 0); r.Reply == nil || r.Reply.Via != "local" || r.Actual != "OFFER" {
		t.Fatalf("discover %+v", r)
	}
	if r := rec.get(1, 1); r.Actual != "ACK" {
		t.Fatalf("request %+v", r)
	}
	// DISCOVER and REQUEST of one client share the transaction id.
	if rec.get(0, 0).XID != rec.get(0, 1).XID || rec.get(0, 0).XID == rec.get(1, 0).XID {
		t.Fatal("xid grouping broken")
	}
	var rel []byte
	for _, b := range *seen {
		if options4(b)[53][0] == 7 {
			rel = b
		}
	}
	if rel == nil || !bytes.Equal(rel[12:16], []byte{10, 0, 0, 5}) {
		t.Fatal("RELEASE should carry ACK.yiaddr in ciaddr")
	}
}

func TestRunSkipsStepsWithoutEarlierResponse(t *testing.T) {
	requirePort68(t)
	srv, _ := fakeServer(t, false)
	srv.Close() // nothing answers
	port := srv.LocalAddr().(*net.UDPAddr).Port
	mac := "00:11:22:00:00:09"
	plan := &Plan{Protocol: "ipv4", Server: "127.0.0.1", Port: port, Dest: "unicast", TimeoutMs: 200, Retries: 1, Concurrency: 1,
		Clients: []Client{{IP: "10.0.0.9", MAC: mac, Steps: []Step{discover(mac, "00000001"), request(mac, "00000001")}}}}
	rec := newRecorder()
	sum, err := Run(context.Background(), plan, Options{}, rec)
	if err != nil {
		t.Fatal(err)
	}
	if r := rec.get(0, 0); r.Status != StatusTimeout || r.Attempts != 2 {
		t.Fatalf("discover %+v", r)
	}
	if r := rec.get(0, 1); r.Status != StatusSkipped || !strings.Contains(r.Detail, "OFFER.yiaddr") {
		t.Fatalf("request %+v", r)
	}
	if sum.Timeout != 1 || sum.Skipped != 1 || len(sum.Hints) == 0 {
		t.Fatalf("summary %+v", sum)
	}
}

// The server answers somewhere the host cannot hear; only the device capture sees it.
func TestRunUsesDeviceCapture(t *testing.T) {
	srv, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	frames := make(chan []byte, 8)
	go func() {
		buf := make([]byte, 1500)
		for {
			n, _, err := srv.ReadFromUDP(buf)
			if err != nil {
				return
			}
			req := append([]byte(nil), buf[:n]...)
			frames <- sll2IPv4UDP(net.ParseIP("10.9.9.9"), 68, 67, req)
			if options4(req)[53][0] == 1 {
				frames <- sll2IPv4UDP(net.ParseIP("10.0.0.1"), 67, 68, reply4(req, 2, net.ParseIP("10.0.0.7"), net.ParseIP("10.0.0.1")))
			}
		}
	}()
	capture := func(ctx context.Context, script string, stdout func(io.Reader) error, stderr func(string)) error {
		if !strings.Contains(script, "tcpdump") {
			t.Errorf("script %q", script)
		}
		pr, pw := io.Pipe()
		go func() {
			_, _ = pw.Write(pcapStream(nil))
			stderr("tcpdump: listening on any, link-type LINUX_SLL2")
			for {
				select {
				case f := <-frames:
					rec := make([]byte, 16)
					binary.LittleEndian.PutUint32(rec[8:], uint32(len(f)))
					_, _ = pw.Write(append(rec, f...))
				case <-ctx.Done():
					pw.Close()
					return
				}
			}
		}()
		return stdout(pr)
	}
	mac := "00:11:22:00:00:0a"
	plan := &Plan{Protocol: "ipv4", Server: "127.0.0.1", Port: srv.LocalAddr().(*net.UDPAddr).Port, Dest: "unicast", TimeoutMs: 800, Concurrency: 1, Capture: true, Device: "dev",
		Clients: []Client{{IP: "10.0.0.7", MAC: mac, Steps: []Step{discover(mac, "00000002"), request(mac, "00000002")}}}}
	rec := newRecorder()
	done := make(chan struct{})
	var sum Summary
	go func() {
		defer close(done)
		sum, err = Run(context.Background(), plan, Options{Capture: capture}, rec)
	}()
	select {
	case <-done:
	case <-time.After(15 * time.Second):
		t.Fatal("run did not finish")
	}
	if err != nil {
		t.Fatal(err)
	}
	if r := rec.get(0, 0); r.Status != StatusPass || r.Reply == nil || r.Reply.Via != "capture" {
		t.Fatalf("discover %+v logs %v", r, rec.logs)
	}
	r := rec.get(0, 1)
	if r.Status != StatusTimeout || !strings.Contains(r.Detail, "服务端收到了请求") {
		t.Fatalf("request %+v", r)
	}
	if sum.Pass != 1 || sum.Timeout != 1 {
		t.Fatalf("summary %+v", sum)
	}
}

func TestNormalizeRejectsUnicastWithoutServer(t *testing.T) {
	mac := "00:11:22:00:00:01"
	p := &Plan{Protocol: "ipv4", Clients: []Client{{IP: "10.0.0.1", MAC: mac, Steps: []Step{release(mac, "00000001")}}}}
	if err := p.Normalize(); err == nil || !strings.Contains(err.Error(), "单播") {
		t.Fatalf("got %v", err)
	}
	p = &Plan{Protocol: "ipv4", Capture: true, Clients: p.Clients, Server: "10.0.0.1"}
	if err := p.Normalize(); err == nil || !strings.Contains(err.Error(), "设备") {
		t.Fatalf("got %v", err)
	}
}
