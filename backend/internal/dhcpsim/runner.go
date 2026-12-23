package dhcpsim

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	StatusRunning   = "running"
	StatusPass      = "pass"
	StatusFail      = "fail"
	StatusTimeout   = "timeout"
	StatusSkipped   = "skipped"
	StatusError     = "error"
	StatusCancelled = "cancelled"
)

// Result is the outcome of one step for one client.
type Result struct {
	Client   int    `json:"client"`
	Step     int    `json:"step"`
	IP       string `json:"ip"`
	MAC      string `json:"mac"`
	Msg      string `json:"msg"`
	Expect   string `json:"expect"`
	Status   string `json:"status"`
	Actual   string `json:"actual"`
	Detail   string `json:"detail"`
	Dest     string `json:"dest"`
	XID      string `json:"xid"`
	Attempts int    `json:"attempts"`
	RttMs    int64  `json:"rttMs"`
	At       string `json:"at"`
	Reply    *Reply `json:"reply,omitempty"`
}

type Observer interface {
	Result(Result)
	Log(level, text string)
}

type Options struct {
	Capture CaptureFunc
	// ExePath is shown in the firewall hint on Windows.
	ExePath string
}

type Summary struct {
	Total     int      `json:"total"`
	Pass      int      `json:"pass"`
	Fail      int      `json:"fail"`
	Timeout   int      `json:"timeout"`
	Skipped   int      `json:"skipped"`
	Error     int      `json:"error"`
	Cancelled int      `json:"cancelled"`
	Hints     []string `json:"hints"`
}

func (s *Summary) add(status string) {
	s.Total++
	switch status {
	case StatusPass:
		s.Pass++
	case StatusFail:
		s.Fail++
	case StatusTimeout:
		s.Timeout++
	case StatusSkipped:
		s.Skipped++
	case StatusError:
		s.Error++
	case StatusCancelled:
		s.Cancelled++
	}
}

type run struct {
	p          *Plan
	obs        Observer
	disp       *dispatcher
	out        *local
	captureOn  bool
	mu         sync.Mutex
	xids       map[string][]byte
	summary    Summary
	clientPort int
}

// Run executes the plan. A returned error means nothing was sent.
func Run(ctx context.Context, p *Plan, opt Options, obs Observer) (Summary, error) {
	if err := p.Normalize(); err != nil {
		return Summary{}, err
	}
	r := &run{p: p, obs: obs, disp: newDispatcher(p.V6()), xids: map[string][]byte{}, clientPort: clientPort(p.V6())}
	for _, w := range Preflight(p) {
		obs.Log("warn", w)
	}
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	var captureDone chan struct{}
	if p.Capture {
		if opt.Capture == nil {
			return Summary{}, errors.New("当前后端不支持设备抓包")
		}
		captureDone = make(chan struct{})
		r.captureOn = r.startCapture(ctx, opt.Capture, captureDone)
	}
	out, warns, err := openLocal(ctx, p, r.captureOn)
	if err != nil {
		stop()
		if captureDone != nil {
			<-captureDone
		}
		return Summary{}, err
	}
	for _, w := range warns {
		obs.Log("warn", w)
	}
	r.out = out
	obs.Log("info", fmt.Sprintf("本机绑定 %s，%d 个客户端，每个 %d 步；超时 %d 毫秒，重试 %d 次，并发 %d。", out.bound, len(p.Clients), len(p.Clients[0].Steps), p.TimeoutMs, p.Retries, p.Concurrency))
	go out.read(r.disp)

	jobs := make(chan int)
	var wg sync.WaitGroup
	for i := 0; i < p.Concurrency && i < len(p.Clients); i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for ci := range jobs {
				r.client(ctx, ci)
			}
		}()
	}
feed:
	for ci := range p.Clients {
		select {
		case jobs <- ci:
		case <-ctx.Done():
			break feed
		}
	}
	close(jobs)
	wg.Wait()
	// Remaining clients never started when the run was cancelled.
	if ctx.Err() != nil {
		r.mu.Lock()
		done := r.summary.Total
		r.mu.Unlock()
		total := 0
		for _, c := range p.Clients {
			total += len(c.Steps)
		}
		r.mu.Lock()
		r.summary.Cancelled += total - done
		r.summary.Total = total
		r.mu.Unlock()
	}
	out.close()
	stop()
	if captureDone != nil {
		<-captureDone
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.summary.Timeout > 0 {
		r.summary.Hints = append(r.summary.Hints, timeoutHints(p, r.captureOn, opt.ExePath)...)
	}
	return r.summary, nil
}

func (r *run) startCapture(ctx context.Context, fn CaptureFunc, done chan struct{}) bool {
	ready := make(chan error, 1)
	var once sync.Once
	signal := func(err error) { once.Do(func() { ready <- err }) }
	var lastErr string
	go func() {
		defer close(done)
		err := fn(ctx, captureScript(r.p.V6()), func(stdout io.Reader) error {
			return readPcap(stdout, r.p.V6(), func(payload []byte, from string) {
				r.disp.feed(payload, from, "capture")
			})
		}, func(line string) {
			if strings.Contains(line, "listening on") {
				signal(nil)
				return
			}
			lastErr = line
		})
		if ctx.Err() == nil {
			msg := lastErr
			if msg == "" && err != nil {
				msg = err.Error()
			}
			if msg == "" {
				msg = "抓包进程提前退出"
			}
			signal(errors.New(msg))
		}
	}()
	select {
	case err := <-ready:
		if err != nil {
			r.obs.Log("warn", "设备抓包没有启动："+captureHint(err.Error())+"。继续只用本机接收。")
			return false
		}
		r.obs.Log("info", "设备抓包已启动，服务端收到的请求和发出的响应都会用来判定结果。")
		return true
	case <-time.After(8 * time.Second):
		r.obs.Log("warn", "设备抓包 8 秒内没有就绪，继续只用本机接收。")
		return false
	case <-ctx.Done():
		return false
	}
}

func captureHint(msg string) string {
	switch {
	case strings.Contains(msg, "command not found"):
		return "设备上没有 tcpdump"
	case strings.Contains(msg, "ermission") || strings.Contains(msg, "not permitted"):
		return "当前 SSH 用户没有抓包权限（需要 root）：" + msg
	}
	return msg
}

func (r *run) xidFor(draft string, bytes int) []byte {
	r.mu.Lock()
	defer r.mu.Unlock()
	if v, ok := r.xids[draft]; ok {
		return v
	}
	for {
		b := make([]byte, bytes)
		_, _ = rand.Read(b)
		key := string(b)
		used := false
		for _, v := range r.xids {
			if string(v) == key {
				used = true
				break
			}
		}
		if !used {
			r.xids[draft] = b
			return b
		}
	}
}

func (r *run) emit(res Result) {
	res.At = time.Now().Format("15:04:05.000")
	if res.Status != StatusRunning {
		r.mu.Lock()
		r.summary.add(res.Status)
		r.mu.Unlock()
	}
	r.obs.Result(res)
}

func (r *run) client(ctx context.Context, ci int) {
	c := r.p.Clients[ci]
	m := memo{}
	for si := range c.Steps {
		s := &c.Steps[si]
		base := Result{Client: ci, Step: si, IP: c.IP, MAC: c.MAC, Msg: s.Msg, Expect: s.Expect}
		if ctx.Err() != nil {
			base.Status, base.Detail = StatusCancelled, "已取消"
			r.emit(base)
			continue
		}
		r.emit(withStatus(base, StatusRunning))
		res := r.step(ctx, c, s, m, base)
		r.emit(res)
	}
}

func withStatus(r Result, s string) Result { r.Status = s; return r }

func (r *run) step(ctx context.Context, c Client, s *Step, m memo, res Result) Result {
	v6 := r.p.V6()
	xidBytes := 4
	if v6 {
		xidBytes = 3
	}
	xid := r.xidFor(c.MAC+"#"+s.Packet.XID, xidBytes)
	res.XID = "0x" + hex.EncodeToString(xid)
	var payload []byte
	var err error
	if v6 {
		payload, err = encode6(s.Packet, xid, m)
	} else {
		payload, err = encode4(s.Packet, xid, s.parsed.chaddr, m)
	}
	if err != nil {
		var miss missingError
		if errors.As(err, &miss) {
			res.Status, res.Detail = StatusSkipped, fmt.Sprintf("前面的步骤没有拿到 %s，这一步无法构造。", miss.ph)
			return res
		}
		res.Status, res.Detail = StatusError, "构造报文失败："+err.Error()
		return res
	}
	dst, label := r.out.destination(r.p, s)
	res.Dest = label
	var clientID []byte
	if v6 {
		clientID, _ = hex.DecodeString(c.ID)
	}
	ch := r.disp.wait(xid, s.parsed.chaddr, clientID)
	defer r.disp.done(xid)
	defer r.disp.forget(xid)
	silent := s.Expect == "无响应"
	tries := r.p.Retries + 1
	if silent {
		tries = 1
	}
	tag := fmt.Sprintf("#%d %s %s", res.Client+1, c.IP, s.Msg)
	for attempt := 1; attempt <= tries; attempt++ {
		res.Attempts = attempt
		start := time.Now()
		if err := r.out.send(payload, dst); err != nil {
			res.Status, res.Detail = StatusError, "发送失败："+err.Error()
			r.obs.Log("error", tag+" 发送失败："+err.Error())
			return res
		}
		r.obs.Log("info", fmt.Sprintf("%s → %s xid %s，%d 字节%s", tag, label, res.XID, len(payload), map[bool]string{true: fmt.Sprintf("（第 %d 次）", attempt), false: ""}[attempt > 1]))
		timer := time.NewTimer(r.p.Timeout())
		select {
		case reply := <-ch:
			timer.Stop()
			res.RttMs = time.Since(start).Milliseconds()
			for k, v := range reply.values {
				m[k] = v
			}
			pass, actual := judge(v6, s.Expect, reply)
			res.Actual, res.Reply = actual, reply
			res.Status = StatusFail
			if pass {
				res.Status = StatusPass
			}
			via := "本机收到"
			if reply.Via == "capture" {
				via = "设备抓包观察到（本机没收到）"
			}
			res.Detail = via + "，来自 " + reply.From
			if reply.Summary != "" {
				res.Detail += "；" + reply.Summary
			}
			if !pass {
				res.Detail = "期望 " + s.Expect + "，实际 " + actual + "。" + res.Detail
			}
			r.obs.Log(map[bool]string{true: "info", false: "warn"}[pass], fmt.Sprintf("%s ← %s %s（%d 毫秒，%s）", tag, actual, reply.Summary, res.RttMs, via))
			return res
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
			res.Status, res.Detail = StatusCancelled, "已取消"
			return res
		}
	}
	seen := r.captureOn && r.disp.requestSeen(xid)
	if silent {
		res.Status, res.Actual = StatusPass, "无响应"
		res.Detail = fmt.Sprintf("符合预期：%d 毫秒内没有响应。", r.p.TimeoutMs)
		if r.captureOn {
			res.Detail += map[bool]string{true: "设备抓包确认服务端收到了这包。", false: "注意：设备抓包没有看到这包，服务端可能根本没收到。"}[seen]
		}
		return res
	}
	res.Status, res.Actual = StatusTimeout, "无响应"
	switch {
	case r.captureOn && seen:
		res.Detail = "服务端收到了请求，但没有发出响应。请查服务端日志：地址池、ACL、MAC 策略或租约状态。"
	case r.captureOn:
		res.Detail = "设备抓包没有看到这包请求：报文没有到达服务端（广播不能跨网段，或被路由、防火墙拦截）。"
	default:
		res.Detail = fmt.Sprintf("发了 %d 次都没有收到响应。本机收不到不代表服务端没回，开启「设备抓包」可以区分。", res.Attempts)
	}
	r.obs.Log("warn", tag+" 超时："+res.Detail)
	return res
}

// Preflight lists conditions under which the host will likely miss responses.
func Preflight(p *Plan) []string {
	var out []string
	v6 := p.V6()
	nets := localNets(p.Iface, v6)
	if p.Server != "" && len(nets) > 0 {
		ip := net.ParseIP(p.Server)
		onLink := false
		for _, n := range nets {
			if n.Contains(ip) {
				onLink = true
				break
			}
		}
		if !onLink {
			if v6 {
				out = append(out, fmt.Sprintf("服务端 %s 不在本机网卡的 IPv6 前缀内。直连组播 ff02::1:2 只在本链路传播，到不了远端服务端；改成单播时服务端也可能按 RFC 8415 拒绝（UseMulticast）。", p.Server))
			} else {
				out = append(out, fmt.Sprintf("服务端 %s 不在本机网卡的网段内。直连广播到不了它；单播请求能送达，但服务端会把响应广播在它自己的网段或发往 yiaddr，经路由回不到本机。建议开启「设备抓包」。", p.Server))
			}
		}
	}
	if !v6 {
		noBcast, unicastWait := false, false
		for _, c := range p.Clients {
			for _, s := range c.Steps {
				if !s.Unicast && s.Packet.Flags&0x8000 == 0 {
					noBcast = true
				}
				if s.Unicast && s.Expect != "无响应" {
					unicastWait = true
				}
			}
		}
		if noBcast {
			out = append(out, "部分广播报文没有设置广播位：服务端会按 chaddr 把响应单播到 yiaddr，模拟的 MAC 不是本机网卡的 MAC，本机收不到。建议在「客户端」勾选广播位。")
		}
		if unicastWait {
			out = append(out, "RENEW、INFORM 等单播报文的响应发往 ciaddr（租约地址）。它不是本机地址时，本机收不到响应。")
		}
	}
	return out
}

func localNets(iface string, v6 bool) []*net.IPNet {
	var list []net.Interface
	if iface != "" {
		it, err := net.InterfaceByName(iface)
		if err != nil {
			return nil
		}
		list = []net.Interface{*it}
	} else {
		all, err := net.Interfaces()
		if err != nil {
			return nil
		}
		list = all
	}
	var out []*net.IPNet
	for _, it := range list {
		if it.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := it.Addrs()
		for _, a := range addrs {
			n, ok := a.(*net.IPNet)
			if !ok || (n.IP.To4() == nil) != v6 || n.IP.IsLinkLocalUnicast() {
				continue
			}
			out = append(out, n)
		}
	}
	return out
}

func timeoutHints(p *Plan, capture bool, exe string) []string {
	var out []string
	if runtime.GOOS == "windows" {
		port := "68"
		if p.V6() {
			port = "546"
		}
		prog := ""
		if exe != "" {
			prog = fmt.Sprintf(` program="%s"`, exe)
		}
		out = append(out, fmt.Sprintf(`Windows 防火墙默认拦截本程序的入站 UDP。可用管理员 PowerShell 放行后重试：netsh advfirewall firewall add rule name="coderTool DHCP" dir=in action=allow protocol=UDP localport=%s%s`, port, prog))
	}
	if !capture {
		out = append(out, "选择目标设备并开启「设备抓包」，可以区分请求没送到、服务端没回、还是响应回不到本机。")
	}
	return out
}
