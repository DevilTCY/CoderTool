package dhcpsim

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
)

// CaptureFunc runs script on the target device until ctx ends. stdout receives
// the binary output; stderr receives text lines.
type CaptureFunc func(ctx context.Context, script string, stdout func(io.Reader) error, stderr func(string)) error

// captureScript asks tcpdump for the DHCP traffic on every interface of the server.
// The server sees both the simulated requests and its own responses.
func captureScript(v6 bool) string {
	ports := "port 67 or port 68"
	if v6 {
		ports = "port 546 or port 547"
	}
	// Closing the SSH session alone leaves tcpdump running until its next write.
	// The watcher reads the session stdin and stops tcpdump when it reaches EOF.
	return "command -v tcpdump >/dev/null 2>&1 || { echo 'tcpdump: command not found' >&2; exit 127; }\n" +
		"exec 3<&0\n" +
		"tcpdump -i any -U -n -s 0 -w - 'udp and (" + ports + ")' &\n" +
		"p=$!\n" +
		"( cat <&3 >/dev/null; kill $p 2>/dev/null ) &\n" +
		"wait $p"
}

const (
	linkEthernet = 1
	linkRaw      = 101
	linkSLL      = 113
	linkSLL2     = 276
)

// readPcap parses a pcap stream and hands each DHCP UDP payload to feed.
func readPcap(r io.Reader, v6 bool, feed func(payload []byte, from string)) error {
	head := make([]byte, 24)
	if _, err := io.ReadFull(r, head); err != nil {
		return fmt.Errorf("读取抓包文件头失败：%w", err)
	}
	var order binary.ByteOrder
	switch binary.LittleEndian.Uint32(head) {
	case 0xa1b2c3d4, 0xa1b23c4d:
		order = binary.LittleEndian
	case 0xd4c3b2a1, 0x4d3cb2a1:
		order = binary.BigEndian
	default:
		return errors.New("抓包输出不是 pcap 格式")
	}
	link := order.Uint32(head[20:24]) & 0x0fffffff
	rec := make([]byte, 16)
	for {
		if _, err := io.ReadFull(r, rec); err != nil {
			if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				return nil
			}
			return err
		}
		n := order.Uint32(rec[8:12])
		if n > 262144 {
			return errors.New("抓包记录长度异常")
		}
		frame := make([]byte, n)
		if _, err := io.ReadFull(r, frame); err != nil {
			return nil
		}
		if payload, from, ok := udpPayload(frame, link, v6); ok {
			feed(payload, from)
		}
	}
}

func udpPayload(frame []byte, link uint32, v6 bool) ([]byte, string, bool) {
	var proto uint16
	var ip []byte
	switch link {
	case linkEthernet:
		if len(frame) < 14 {
			return nil, "", false
		}
		proto, ip = binary.BigEndian.Uint16(frame[12:14]), frame[14:]
		for (proto == 0x8100 || proto == 0x88a8) && len(ip) >= 4 {
			proto, ip = binary.BigEndian.Uint16(ip[2:4]), ip[4:]
		}
	case linkSLL:
		if len(frame) < 16 {
			return nil, "", false
		}
		proto, ip = binary.BigEndian.Uint16(frame[14:16]), frame[16:]
	case linkSLL2:
		if len(frame) < 20 {
			return nil, "", false
		}
		proto, ip = binary.BigEndian.Uint16(frame[0:2]), frame[20:]
	case linkRaw:
		if len(frame) < 1 {
			return nil, "", false
		}
		proto, ip = 0x0800, frame
		if frame[0]>>4 == 6 {
			proto = 0x86dd
		}
	default:
		return nil, "", false
	}
	var udp []byte
	var src net.IP
	switch {
	case proto == 0x0800 && !v6:
		if len(ip) < 20 || ip[0]>>4 != 4 || ip[9] != 17 {
			return nil, "", false
		}
		ihl := int(ip[0]&0x0f) * 4
		if len(ip) < ihl+8 {
			return nil, "", false
		}
		src, udp = net.IP(ip[12:16]), ip[ihl:]
	case proto == 0x86dd && v6:
		if len(ip) < 48 || ip[6] != 17 {
			return nil, "", false
		}
		src, udp = net.IP(ip[8:24]), ip[40:]
	default:
		return nil, "", false
	}
	sport := binary.BigEndian.Uint16(udp[0:2])
	ulen := int(binary.BigEndian.Uint16(udp[4:6]))
	if ulen < 8 || ulen > len(udp) {
		ulen = len(udp)
	}
	return append([]byte(nil), udp[8:ulen]...), net.JoinHostPort(src.String(), strconv.Itoa(int(sport))), true
}
