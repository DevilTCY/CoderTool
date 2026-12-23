package dhcpsim

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"net"
	"strings"
)

var magicCookie = []byte{99, 130, 83, 99}

// memo keeps the values a client learned from earlier responses, keyed by the
// placeholder names the draft uses, for example "OFFER.yiaddr".
type memo map[string][]byte

type missingError struct{ ph string }

func (e missingError) Error() string { return "缺少 " + e.ph }

func (m memo) get(ph string) ([]byte, error) {
	v, ok := m[ph]
	if !ok || len(v) == 0 {
		return nil, missingError{ph}
	}
	return v, nil
}

func encode4(p Packet, xid []byte, mac net.HardwareAddr, m memo) ([]byte, error) {
	b := make([]byte, 236, 576)
	b[0], b[1], b[2], b[3] = 1, 1, 6, byte(p.Hops)
	copy(b[4:8], xid)
	binary.BigEndian.PutUint16(b[10:12], uint16(p.Flags))
	ciaddr := net.IPv4zero.To4()
	if p.Ciaddr.PH != "" {
		v, err := m.get(p.Ciaddr.PH)
		if err != nil {
			return nil, err
		}
		ciaddr = v
	} else if p.Ciaddr.V != "" {
		ciaddr = net.ParseIP(p.Ciaddr.V).To4()
	}
	copy(b[12:16], ciaddr)
	if p.Giaddr != "" {
		copy(b[24:28], net.ParseIP(p.Giaddr).To4())
	}
	copy(b[28:34], mac)
	b = append(b, magicCookie...)
	for _, o := range p.Opts {
		data, err := optData(o, m, false)
		if err != nil {
			return nil, err
		}
		if len(data) > 255 {
			return nil, fmt.Errorf("选项 %d 超过 255 字节", o.Code)
		}
		b = append(b, byte(o.Code), byte(len(data)))
		b = append(b, data...)
	}
	b = append(b, 255)
	for len(b) < 300 {
		b = append(b, 0)
	}
	return b, nil
}

func encode6(p Packet, xid []byte, m memo) ([]byte, error) {
	b := []byte{byte(p.MsgType)}
	b = append(b, xid...)
	for _, o := range p.Opts {
		enc, err := tlv6(o, m)
		if err != nil {
			return nil, err
		}
		b = append(b, enc...)
	}
	return b, nil
}

func tlv6(o Opt, m memo) ([]byte, error) {
	data, err := optData(o, m, true)
	if err != nil {
		return nil, err
	}
	if len(data) > 0xffff {
		return nil, fmt.Errorf("选项 %d 过长", o.Code)
	}
	out := make([]byte, 4, 4+len(data))
	binary.BigEndian.PutUint16(out[0:2], uint16(o.Code))
	binary.BigEndian.PutUint16(out[2:4], uint16(len(data)))
	return append(out, data...), nil
}

func optData(o Opt, m memo, v6 bool) ([]byte, error) {
	if o.Hex != "" || o.HasHex {
		return hex.DecodeString(o.Hex)
	}
	if len(o.Sub) > 0 {
		head, err := hex.DecodeString(o.Head)
		if err != nil {
			return nil, err
		}
		for _, s := range o.Sub {
			if v6 {
				enc, err := tlv6(s, m)
				if err != nil {
					return nil, err
				}
				head = append(head, enc...)
				continue
			}
			data, err := optData(s, m, false)
			if err != nil {
				return nil, err
			}
			head = append(head, byte(s.Code), byte(len(data)))
			head = append(head, data...)
		}
		return head, nil
	}
	if o.PH != "" {
		return m.get(o.PH)
	}
	return hex.DecodeString(o.Head)
}

// Reply is a decoded server response.
type Reply struct {
	Kind     string            `json:"kind"`
	Status   string            `json:"status,omitempty"`
	Rapid    bool              `json:"rapid,omitempty"`
	Summary  string            `json:"summary"`
	From     string            `json:"from"`
	Via      string            `json:"via"`
	Opts     []ReplyOpt        `json:"opts"`
	xid      []byte            `json:"-"`
	chaddr   net.HardwareAddr  `json:"-"`
	clientID []byte            `json:"-"`
	values   map[string][]byte `json:"-"`
	noLease  bool              `json:"-"`
}

type ReplyOpt struct {
	Code int    `json:"code"`
	Name string `json:"name"`
	Text string `json:"text"`
	Hex  string `json:"hex"`
}

var v4Names = map[byte]string{1: "子网掩码", 3: "路由器", 6: "DNS", 12: "主机名", 15: "域名", 28: "广播地址", 42: "NTP", 50: "请求地址", 51: "租期", 53: "消息类型", 54: "Server-ID", 56: "消息", 58: "T1", 59: "T2", 61: "Client-ID", 81: "FQDN", 82: "中继代理信息", 119: "域搜索"}
var v4Types = map[byte]string{1: "DISCOVER", 2: "OFFER", 3: "REQUEST", 4: "DECLINE", 5: "ACK", 6: "NAK", 7: "RELEASE", 8: "INFORM"}
var v6Names = map[uint16]string{1: "CLIENTID", 2: "SERVERID", 3: "IA_NA", 4: "IA_TA", 5: "IAADDR", 6: "ORO", 7: "PREFERENCE", 8: "ELAPSED_TIME", 13: "STATUS_CODE", 14: "RAPID_COMMIT", 23: "DNS", 24: "DOMAIN_SEARCH", 25: "IA_PD", 26: "IAPREFIX", 31: "SNTP", 39: "FQDN", 82: "SOL_MAX_RT"}
var v6Types = map[byte]string{1: "SOLICIT", 2: "ADVERTISE", 3: "REQUEST", 4: "CONFIRM", 5: "RENEW", 6: "REBIND", 7: "REPLY", 8: "RELEASE", 9: "DECLINE", 10: "RECONFIGURE", 11: "INFORMATION-REQUEST", 12: "RELAY-FORW", 13: "RELAY-REPL"}
var v6Status = map[uint16]string{0: "Success", 1: "UnspecFail", 2: "NoAddrsAvail", 3: "NoBinding", 4: "NotOnLink", 5: "UseMulticast", 6: "NoPrefixAvail"}

// isRequest4 reports a client packet; captures on the server see both directions.
func isRequest4(b []byte) bool { return len(b) >= 240 && b[0] == 1 }

func decode4(b []byte) (*Reply, error) {
	if len(b) < 240 || b[0] != 2 || !bytes.Equal(b[236:240], magicCookie) {
		return nil, fmt.Errorf("不是 DHCPv4 响应")
	}
	r := &Reply{xid: append([]byte(nil), b[4:8]...), values: map[string][]byte{}}
	hlen := int(b[2])
	if hlen > 16 {
		hlen = 16
	}
	r.chaddr = append(net.HardwareAddr(nil), b[28:28+hlen]...)
	yiaddr := net.IP(append([]byte(nil), b[16:20]...))
	var msgType byte
	var serverID []byte
	lease := -1
	opts := b[240:]
	for i := 0; i < len(opts); {
		code := opts[i]
		if code == 0 {
			i++
			continue
		}
		if code == 255 {
			break
		}
		if i+1 >= len(opts) || i+2+int(opts[i+1]) > len(opts) {
			return nil, fmt.Errorf("选项 %d 长度越界", code)
		}
		data := opts[i+2 : i+2+int(opts[i+1])]
		i += 2 + len(data)
		switch code {
		case 53:
			if len(data) == 1 {
				msgType = data[0]
			}
		case 54:
			serverID = append([]byte(nil), data...)
		case 51:
			if len(data) == 4 {
				lease = int(binary.BigEndian.Uint32(data))
			}
		case 61:
			r.clientID = append([]byte(nil), data...)
		}
		r.Opts = append(r.Opts, ReplyOpt{Code: int(code), Name: v4Names[code], Text: text4(code, data), Hex: hex.EncodeToString(data)})
	}
	if msgType == 0 {
		return nil, fmt.Errorf("缺少选项 53")
	}
	r.Kind = v4Types[msgType]
	if r.Kind == "" {
		r.Kind = fmt.Sprintf("TYPE-%d", msgType)
	}
	r.noLease = lease < 0
	parts := []string{}
	if !yiaddr.IsUnspecified() {
		parts = append(parts, "yiaddr "+yiaddr.String())
		r.values[r.Kind+".yiaddr"] = yiaddr.To4()
	}
	if serverID != nil {
		parts = append(parts, "Server-ID "+net.IP(serverID).String())
		r.values[r.Kind+".Server-ID"] = serverID
	}
	if lease >= 0 {
		parts = append(parts, fmt.Sprintf("租期 %d 秒", lease))
	}
	for _, o := range r.Opts {
		if o.Code == 56 {
			parts = append(parts, "消息 "+o.Text)
		}
	}
	r.Summary = strings.Join(parts, " · ")
	return r, nil
}

func text4(code byte, data []byte) string {
	switch code {
	case 1, 3, 6, 28, 42, 50, 54:
		if len(data)%4 == 0 && len(data) > 0 {
			ips := []string{}
			for i := 0; i < len(data); i += 4 {
				ips = append(ips, net.IP(data[i:i+4]).String())
			}
			return strings.Join(ips, ", ")
		}
	case 51, 58, 59:
		if len(data) == 4 {
			return fmt.Sprintf("%d 秒", binary.BigEndian.Uint32(data))
		}
	case 53:
		if len(data) == 1 {
			return v4Types[data[0]]
		}
	case 12, 15, 56:
		return string(data)
	}
	return ""
}

func isRequest6(b []byte) bool {
	if len(b) < 4 {
		return false
	}
	switch b[0] {
	case 1, 3, 4, 5, 6, 8, 9, 11:
		return true
	}
	return false
}

type tlv struct {
	code uint16
	data []byte
}

func walk6(b []byte) ([]tlv, error) {
	var out []tlv
	for i := 0; i < len(b); {
		if i+4 > len(b) {
			return nil, fmt.Errorf("选项头不完整")
		}
		code := binary.BigEndian.Uint16(b[i:])
		n := int(binary.BigEndian.Uint16(b[i+2:]))
		if i+4+n > len(b) {
			return nil, fmt.Errorf("选项 %d 长度越界", code)
		}
		out = append(out, tlv{code, b[i+4 : i+4+n]})
		i += 4 + n
	}
	return out, nil
}

func decode6(b []byte) (*Reply, error) {
	if len(b) < 4 || (b[0] != 2 && b[0] != 7) {
		return nil, fmt.Errorf("不是 DHCPv6 响应")
	}
	r := &Reply{xid: append([]byte(nil), b[1:4]...), values: map[string][]byte{}}
	r.Kind = v6Types[b[0]]
	opts, err := walk6(b[4:])
	if err != nil {
		return nil, err
	}
	top, iaStatus := "", ""
	parts := []string{}
	zeroLife := false
	for _, o := range opts {
		text := ""
		switch o.code {
		case 1:
			r.clientID = append([]byte(nil), o.data...)
			text = hex.EncodeToString(o.data)
		case 2:
			r.values[r.Kind+".SERVERID"] = append([]byte(nil), o.data...)
			text = hex.EncodeToString(o.data)
		case 13:
			top, text = statusText(o.data)
		case 14:
			r.Rapid = true
		case 3, 4, 25:
			head := 12
			if o.code == 4 {
				head = 4
			}
			if len(o.data) < head {
				return nil, fmt.Errorf("%s 长度不足", v6Names[o.code])
			}
			subs, err := walk6(o.data[head:])
			if err != nil {
				return nil, err
			}
			items := []string{}
			for _, s := range subs {
				switch s.code {
				case 5:
					if len(s.data) >= 24 {
						key := r.Kind + ".IAADDR"
						if _, ok := r.values[key]; !ok {
							r.values[key] = append([]byte(nil), s.data[:24]...)
						}
						valid := binary.BigEndian.Uint32(s.data[20:24])
						zeroLife = zeroLife || valid == 0
						items = append(items, fmt.Sprintf("%s（有效期 %d 秒）", net.IP(s.data[:16]), valid))
						if st := nestedStatus(s.data[24:]); st != "" && st != "Success" && iaStatus == "" {
							iaStatus = st
						}
					}
				case 26:
					if len(s.data) >= 25 {
						key := r.Kind + ".IAPREFIX"
						if _, ok := r.values[key]; !ok {
							r.values[key] = append([]byte(nil), s.data[:25]...)
						}
						valid := binary.BigEndian.Uint32(s.data[4:8])
						zeroLife = zeroLife || valid == 0
						items = append(items, fmt.Sprintf("%s/%d（有效期 %d 秒）", net.IP(s.data[9:25]), s.data[8], valid))
						if st := nestedStatus(s.data[25:]); st != "" && st != "Success" && iaStatus == "" {
							iaStatus = st
						}
					}
				case 13:
					st, msg := statusText(s.data)
					items = append(items, msg)
					if st != "Success" && iaStatus == "" {
						iaStatus = st
					}
				}
			}
			text = strings.Join(items, "；")
			if len(items) > 0 {
				parts = append(parts, v6Names[o.code]+" "+text)
			}
		case 23:
			ips := []string{}
			for i := 0; i+16 <= len(o.data); i += 16 {
				ips = append(ips, net.IP(o.data[i:i+16]).String())
			}
			text = strings.Join(ips, ", ")
		}
		name := v6Names[o.code]
		r.Opts = append(r.Opts, ReplyOpt{Code: int(o.code), Name: name, Text: text, Hex: hex.EncodeToString(o.data)})
	}
	switch {
	case top != "":
		r.Status = top
	case iaStatus != "":
		r.Status = iaStatus
	default:
		r.Status = "Success"
	}
	if zeroLife && r.Status == "Success" {
		parts = append(parts, "有资源有效期为 0")
	}
	if r.Rapid {
		parts = append([]string{"Rapid Commit"}, parts...)
	}
	r.Summary = strings.Join(append([]string{"状态 " + r.Status}, parts...), " · ")
	return r, nil
}

func statusText(b []byte) (string, string) {
	if len(b) < 2 {
		return "UnspecFail", "状态码格式错误"
	}
	code := binary.BigEndian.Uint16(b)
	name := v6Status[code]
	if name == "" {
		name = fmt.Sprintf("Status-%d", code)
	}
	if len(b) > 2 {
		return name, name + "：" + string(b[2:])
	}
	return name, name
}

func nestedStatus(b []byte) string {
	subs, err := walk6(b)
	if err != nil {
		return ""
	}
	for _, s := range subs {
		if s.code == 13 {
			st, _ := statusText(s.data)
			return st
		}
	}
	return ""
}

// judge compares a response with the step's expectation from the draft.
func judge(v6 bool, expect string, r *Reply) (pass bool, actual string) {
	if !v6 {
		actual = r.Kind
		switch expect {
		case "ACK（无租期）":
			return r.Kind == "ACK", actual
		default:
			return r.Kind == expect, actual
		}
	}
	actual = r.Kind + " · " + r.Status
	if r.Rapid {
		actual = r.Kind + "（Rapid）· " + r.Status
	}
	switch expect {
	case "ADVERTISE":
		return r.Kind == "ADVERTISE" && r.Status == "Success", actual
	case "REPLY（Rapid）":
		return r.Kind == "REPLY" && r.Rapid && r.Status == "Success", actual
	case "REPLY", "REPLY · Success":
		return r.Kind == "REPLY" && r.Status == "Success", actual
	case "REPLY · NotOnLink":
		return r.Kind == "REPLY" && r.Status == "NotOnLink", actual
	case "REPLY · NoBinding":
		return r.Kind == "REPLY" && r.Status == "NoBinding", actual
	}
	return false, actual
}
