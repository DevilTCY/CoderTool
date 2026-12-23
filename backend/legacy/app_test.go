package legacy

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
)

func TestCollectionFileAndRotationWindow(t *testing.T) {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 10, 28, 10, 40, 0, 0, loc)
	end := time.Date(2026, 10, 28, 11, 9, 0, 0, loc)
	name := collectionFileName("master", "ipplus", loc, &start, &end)
	if name != "master+ipplus+2026-10-28_10-40-00_2026-10-28_11-09-00.log" {
		t.Fatal(name)
	}
	if collectionFileName("master", "ipplus", loc, nil, nil) != "master+ipplus+不限_不限.log" {
		t.Fatal(collectionFileName("master", "ipplus", loc, nil, nil))
	}
	files := []remote.RemoteFile{
		{Path: "/log/ipplus.log"},
		{Path: "/log/ipplus-2026-10-28T02-36-03.974.log"},
		{Path: "/log/ipplus-2026-10-28T02-43-17.089.log"},
		{Path: "/log/ipplus-2026-10-28T02-52-05.759.log"},
		{Path: "/log/ipplus-2026-10-28T03-01-44.548.log"},
		{Path: "/log/ipplus_dhcp.log"},
	}
	got := logsToRead("ipplus", files, &start, &end)
	want := []string{
		"/log/ipplus-2026-10-28T02-43-17.089.log",
		"/log/ipplus-2026-10-28T02-52-05.759.log",
		"/log/ipplus-2026-10-28T03-01-44.548.log",
		"/log/ipplus.log",
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("%v", got)
	}
}

func TestTaskLogAppendsInExecDir(t *testing.T) {
	dir := t.TempDir()
	app := &App{execDir: dir}
	app.appendLog(Progress{Kind: "error", Node: "master", Message: "扫描远端目录 /tmp/ipplus_dhcp 失败: 目录不存在: /tmp/ipplus_dhcp"})
	app.appendLog(Progress{Kind: "info", Message: "排查日志: " + app.taskLogPath()})
	body, err := os.ReadFile(app.taskLogPath())
	if err != nil {
		t.Fatal(err)
	}
	text := string(body)
	if !strings.Contains(text, "error master 扫描远端目录 /tmp/ipplus_dhcp 失败: 目录不存在") || !strings.Contains(text, "info - 排查日志:") {
		t.Fatalf("%s", text)
	}
	info, err := os.Stat(app.taskLogPath())
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("mode %v %v", info, err)
	}
}

func TestOutputNeverOverwrites(t *testing.T) {
	dir := t.TempDir()
	f, first, err := reserveOutput(dir, "node__service.log")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f.WriteString("first")
	_ = f.Close()
	f, second, err := reserveOutput(dir, "node__service.log")
	if err != nil {
		t.Fatal(err)
	}
	_ = f.Close()
	if filepath.Base(second) != "node__service__2.log" {
		t.Fatalf("unexpected collision path %s", second)
	}
	b, err := os.ReadFile(first)
	if err != nil || string(b) != "first" {
		t.Fatalf("previous content changed: %q %v", b, err)
	}
}

func TestSelectNodesAllOrPart(t *testing.T) {
	nodes := []config.Node{{Alias: "a"}, {Alias: "b"}, {Alias: "c"}}
	all, err := selectNodes(nodes, []string{"c", "a", "b"})
	if err != nil || len(all) != 3 || all[0].Alias != "a" || all[1].Alias != "b" || all[2].Alias != "c" {
		t.Fatalf("%+v %v", all, err)
	}
	part, err := selectNodes(nodes, []string{"c", "a"})
	if err != nil || len(part) != 2 || part[0].Alias != "a" || part[1].Alias != "c" {
		t.Fatalf("%+v %v", part, err)
	}
	if _, err := selectNodes(nodes, nil); err == nil {
		t.Fatal("expected empty selection error")
	}
	if _, err := selectNodes(nodes, []string{"missing"}); err == nil {
		t.Fatal("expected unknown node error")
	}
}

func TestPlanDownloadsAcceptsConfiguredCustomType(t *testing.T) {
	nodes := []config.Node{{Alias: "a", Logs: []config.LogSource{{Type: "audit", Directory: "/var/log/audit", Patterns: []string{"*.log"}}}}}
	planned, err := planDownloads(nodes, []LogPick{{Alias: "a", Types: []string{"audit"}}})
	if err != nil || len(planned) != 1 || planned[0].Logs[0].Type != "audit" {
		t.Fatalf("%+v %v", planned, err)
	}
}

func TestDownloadCustomTypeSavesWholeFiles(t *testing.T) {
	signer := testHostSigner(t)
	auditDir := "/var/log/audit"
	bundleDir := "/var/log/bundle"
	emptyDir := "/var/log/empty"
	files := map[string][]string{
		auditDir:  {auditDir + "/audit.log", auditDir + "/notes.log"},
		bundleDir: {bundleDir + "/bundle-a.gz", bundleDir + "/bundle-b.gz", bundleDir + "/bundle.log", bundleDir + "/other.gz"},
		emptyDir:  {emptyDir + "/readme.txt"},
	}
	bodies := map[string]string{
		auditDir + "/audit.log":    "audit-line\n",
		auditDir + "/notes.log":    "nope\n",
		bundleDir + "/bundle-a.gz": "gz-a",
		bundleDir + "/bundle-b.gz": "gz-b",
		bundleDir + "/bundle.log":  "bundle-log",
		bundleDir + "/other.gz":    "nope",
		emptyDir + "/readme.txt":   "readme",
	}
	host := fakeLogHost{files: files, bodies: bodies}
	keyDir := t.TempDir()
	mgr, err := remote.NewManager(keyDir)
	if err != nil {
		t.Fatal(err)
	}
	hostAddr, port := listenLogHost(t, signer, host)
	trustTestHost(t, keyDir, net.JoinHostPort(hostAddr, strconv.Itoa(port)), signer.PublicKey())
	node := config.Node{
		Alias: "node-a", Host: hostAddr, Port: port, User: "root", Timezone: "Asia/Shanghai",
		Logs: []config.LogSource{
			{Type: "audit", Directory: auditDir, Patterns: []string{"*.log"}},
			{Type: "bundle", Directory: bundleDir, Patterns: []string{"*.gz"}, LocalName: "same.dat"},
			{Type: "empty", Directory: emptyDir, Patterns: []string{"*.log"}},
		},
	}
	output := t.TempDir()
	app := NewApp(t.TempDir(), "", mgr)
	app.confPath = filepath.Join(app.execDir, "config.yaml")
	app.conf = config.Config{Nodes: []config.Node{node}}
	var messages []string
	var messageMu sync.Mutex
	app.SetEmitter(func(name string, payload any) {
		progress, ok := payload.(Progress)
		if !ok {
			return
		}
		messageMu.Lock()
		messages = append(messages, progress.Message)
		messageMu.Unlock()
	})
	err = app.Download(DownloadRequest{
		Picks:     []LogPick{{Alias: "node-a", Types: []string{"audit", "bundle", "empty"}}},
		Start:     "2000-01-01T00:00:00Z",
		End:       "2000-01-01T00:00:01Z",
		OutputDir: output,
	})
	if err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(filepath.Join(output, "node-a+audit.log"))
	if err != nil || string(body) != "audit-line\n" {
		t.Fatalf("%q %v", body, err)
	}
	got := map[string]bool{}
	for _, name := range []string{"same.dat", "same__2.dat", "same__3.dat"} {
		body, err := os.ReadFile(filepath.Join(output, name))
		if err != nil {
			t.Fatal(err)
		}
		got[string(body)] = true
	}
	if !got["gz-a"] || !got["gz-b"] || !got["bundle-log"] {
		t.Fatalf("%v", got)
	}
	for _, name := range []string{"readme.txt", "notes.log", "node-a+notes.log", "audit.log", "other.gz"} {
		if _, err := os.Stat(filepath.Join(output, name)); !os.IsNotExist(err) {
			t.Fatal(name)
		}
	}
	joined := strings.Join(messages, "\n")
	if !strings.Contains(joined, "没有匹配的文件，未生成本地文件") {
		t.Fatal(joined)
	}
}

func TestPlanDownloadsUsesEachNodesOwnTypes(t *testing.T) {
	nodes := []config.Node{
		{Alias: "a", Logs: []config.LogSource{{Type: "ipplus", Directory: "/a/ipplus"}, {Type: "ipplus_dhcp", Directory: "/a/dhcp"}}},
		{Alias: "b", Logs: []config.LogSource{{Type: "ipplus_dhcp_worker", Directory: "/b/worker"}}},
	}
	planned, err := planDownloads(nodes, []LogPick{{Alias: "a", Types: []string{"ipplus"}}, {Alias: "b", Types: []string{"ipplus_dhcp_worker"}}})
	if err != nil || len(planned) != 2 || len(planned[0].Logs) != 1 || planned[0].Logs[0].Directory != "/a/ipplus" || planned[1].Logs[0].Type != "ipplus_dhcp_worker" {
		t.Fatalf("%+v %v", planned, err)
	}
	if _, err := planDownloads(nodes, []LogPick{{Alias: "b", Types: []string{"ipplus"}}}); err == nil {
		t.Fatal("expected missing type on node")
	}
}

func TestCreateSaveRejectsMissingDownloadOutput(t *testing.T) {
	dir := t.TempDir()
	mgr, err := remote.NewManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	app := NewApp(dir, "", mgr)
	view, err := app.Create("site.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if view.Name != "site.yaml" {
		t.Fatalf("%+v", view)
	}
	var cfg config.Config
	err = json.Unmarshal([]byte(`{"remoteLogDir":"/usr/local/appdata/normal/log","nodes":[{"alias":"master","host":"192.0.2.10","port":22,"user":"root","timezone":"Asia/Shanghai","remoteLogDir":"/usr/local/appdata/normal/log","logs":[{"type":"ipplus","directory":"/usr/local/appdata/normal/log","patterns":["*.log"]}]},{"alias":"dhcp","host":"192.0.2.11","port":22,"user":"root","timezone":"Asia/Shanghai","remoteLogDir":"/usr/local/appdata/normal/log","logs":[{"type":"ipplus_dhcp","directory":"/usr/local/appdata/normal/log","patterns":["*.log"]}]}]}`), &cfg)
	if err != nil {
		t.Fatal(err)
	}
	view, err = app.Save(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Config.Nodes) != 2 || view.Config.Nodes[0].Alias != "master" || len(view.Config.Nodes[1].Logs) != 1 {
		t.Fatalf("%+v", view.Config)
	}
	events := make(chan string, 4)
	app.SetEmitter(func(name string, payload any) {
		events <- name
	})
	if err := app.Download(DownloadRequest{Picks: []LogPick{{Alias: "master", Types: []string{"ipplus"}}}, OutputDir: " "}); err == nil {
		t.Fatal("expected missing output dir")
	}
	select {
	case got := <-events:
		t.Fatalf("failed download published %s", got)
	default:
	}
}

type sessionOverlap struct {
	mu  sync.Mutex
	cur int
	max int
}

func (o *sessionOverlap) enter(hold time.Duration) {
	o.mu.Lock()
	o.cur++
	if o.cur > o.max {
		o.max = o.cur
	}
	o.mu.Unlock()
	if hold > 0 {
		time.Sleep(hold)
	}
	o.mu.Lock()
	o.cur--
	o.mu.Unlock()
}

func (o *sessionOverlap) peak() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.max
}

type execRequest struct {
	Command string
}

type exitStatusRequest struct {
	Status uint32
}

type fakeLogHost struct {
	exec   func(string, ssh.Channel) uint32
	files  map[string][]string
	bodies map[string]string
	hold   time.Duration
	seen   *sessionOverlap
}

func (h fakeLogHost) handle(cmd string, ch ssh.Channel) uint32 {
	if h.exec != nil {
		return h.exec(cmd, ch)
	}
	if h.seen != nil {
		h.seen.enter(h.hold)
	}
	const prefix = "cat -- "
	if strings.HasPrefix(cmd, prefix) {
		for file, body := range h.bodies {
			if strings.Contains(cmd, file) {
				_, _ = ch.Write([]byte(body))
				return 0
			}
		}
		_, _ = ch.Stderr().Write([]byte("No such file\n"))
		return 1
	}
	if strings.Contains(cmd, "find ") {
		for dir, paths := range h.files {
			if !strings.Contains(cmd, dir) {
				continue
			}
			var body []byte
			stamp := strconv.FormatInt(time.Now().Unix(), 10)
			for _, file := range paths {
				body = append(body, stamp...)
				body = append(body, ' ')
				body = append(body, file...)
				body = append(body, 0)
			}
			_, _ = ch.Write(body)
			return 0
		}
		_, _ = ch.Stderr().Write([]byte("目录不存在: " + cmd + "\n"))
		return 2
	}
	_, _ = ch.Stderr().Write([]byte("unsupported command\n"))
	return 1
}

func serveLogSSH(ln net.Listener, signer ssh.Signer, host fakeLogHost) {
	cfg := &ssh.ServerConfig{PublicKeyCallback: func(ssh.ConnMetadata, ssh.PublicKey) (*ssh.Permissions, error) {
		return nil, nil
	}}
	cfg.AddHostKey(signer)
	for {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		go func() {
			serverConn, chans, reqs, err := ssh.NewServerConn(conn, cfg)
			if err != nil {
				_ = conn.Close()
				return
			}
			defer serverConn.Close()
			go ssh.DiscardRequests(reqs)
			for incoming := range chans {
				if incoming.ChannelType() != "session" {
					_ = incoming.Reject(ssh.UnknownChannelType, "only session")
					continue
				}
				channel, requests, err := incoming.Accept()
				if err != nil {
					continue
				}
				go func() {
					defer channel.Close()
					for req := range requests {
						if req.Type != "exec" {
							if req.WantReply {
								_ = req.Reply(false, nil)
							}
							continue
						}
						var exec execRequest
						if err := ssh.Unmarshal(req.Payload, &exec); err != nil {
							_ = req.Reply(false, nil)
							return
						}
						_ = req.Reply(true, nil)
						status := host.handle(exec.Command, channel)
						_, _ = channel.SendRequest("exit-status", false, ssh.Marshal(exitStatusRequest{Status: status}))
						return
					}
				}()
			}
		}()
	}
}

func trustTestHost(t *testing.T, dir, addr string, key ssh.PublicKey) {
	t.Helper()
	line := knownhosts.Line([]string{addr}, key) + "\n"
	path := filepath.Join(dir, "known_hosts")
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(line); err != nil {
		_ = f.Close()
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
}

func listenLogHost(t *testing.T, signer ssh.Signer, host fakeLogHost) (string, int) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go serveLogSSH(ln, signer, host)
	tcp := ln.Addr().(*net.TCPAddr)
	return tcp.IP.String(), tcp.Port
}

func testHostSigner(t *testing.T) ssh.Signer {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	return signer
}

func logSource(typ, dir, body string, files map[string][]string, bodies map[string]string) config.LogSource {
	file := dir + "/" + typ + ".log"
	files[dir] = []string{file}
	bodies[file] = body
	return config.LogSource{Type: typ, Directory: dir}
}

func TestCheckDevicesRequiresExplicitTrustAndKeepsChangedKey(t *testing.T) {
	signer := testHostSigner(t)
	keyDir := t.TempDir()
	mgr, err := remote.NewManager(keyDir)
	if err != nil {
		t.Fatal(err)
	}
	host, port := listenLogHost(t, signer, fakeLogHost{})
	app := NewApp(t.TempDir(), "", mgr)
	device := config.Device{ID: "lab", Host: host, Port: port, User: "root"}
	if err := config.WriteDevices(app.execDir, []config.Device{device}); err != nil {
		t.Fatal(err)
	}
	statuses, err := app.CheckDevices([]string{"lab"})
	if err != nil {
		t.Fatal(err)
	}
	if len(statuses) != 1 || statuses[0].State != "untrusted" || statuses[0].Fingerprint == "" {
		t.Fatalf("new device must require explicit trust: %+v", statuses)
	}
	knownPath := filepath.Join(keyDir, "known_hosts")
	initialKnown, err := os.ReadFile(knownPath)
	if err != nil || len(initialKnown) != 0 {
		t.Fatalf("checking an unknown host must not change known_hosts: %q %v", initialKnown, err)
	}
	if _, err := app.InstallDeviceKey("lab", "secret"); err == nil || !strings.Contains(err.Error(), "指纹") {
		t.Fatalf("install before trust should be rejected: %v", err)
	}
	status, err := app.TrustDevice("lab", statuses[0].Fingerprint)
	if err != nil || status.State != "ready" {
		t.Fatalf("trust failed: %+v %v", status, err)
	}
	statuses, err = app.CheckDevices([]string{"lab"})
	if err != nil || len(statuses) != 1 || statuses[0].State != "ready" {
		t.Fatalf("%+v %v", statuses, err)
	}
	known, err := os.ReadFile(knownPath)
	if err != nil || !strings.Contains(string(known), strconv.Itoa(port)) {
		t.Fatalf("known_hosts %q err %v", known, err)
	}
	saved, err := config.ReadDevices(app.execDir)
	if err != nil || len(saved) != 1 || !strings.HasPrefix(saved[0].Fingerprint, "SHA256:") {
		t.Fatalf("%v %+v", err, saved)
	}

	other := testHostSigner(t)
	host2, port2 := listenLogHost(t, other, fakeLogHost{})
	trustTestHost(t, keyDir, net.JoinHostPort(host2, strconv.Itoa(port2)), signer.PublicKey())
	seed, err := os.ReadFile(knownPath)
	if err != nil {
		t.Fatal(err)
	}
	device2 := config.Device{ID: "other", Host: host2, Port: port2, User: "root"}
	if err := config.WriteDevices(app.execDir, []config.Device{device, device2}); err != nil {
		t.Fatal(err)
	}
	statuses, err = app.CheckDevices([]string{"other"})
	if err != nil {
		t.Fatal(err)
	}
	if len(statuses) != 1 || statuses[0].State != "error" || !strings.Contains(statuses[0].Message, "主机密钥验证失败") {
		t.Fatalf("%+v", statuses)
	}
	after, err := os.ReadFile(knownPath)
	if err != nil || string(after) != string(seed) {
		t.Fatalf("known_hosts changed\n%s\n%s\n%v", seed, after, err)
	}

	freshHost, freshPort := listenLogHost(t, other, fakeLogHost{})
	fresh := config.Device{ID: "fresh", Host: freshHost, Port: freshPort, User: "root"}
	if err := config.WriteDevices(app.execDir, []config.Device{fresh}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.InstallDeviceKey("fresh", "secret"); err == nil {
		t.Fatal("password login should fail on the public-key test server")
	}
	recorded, err := os.ReadFile(knownPath)
	if err != nil || strings.Contains(string(recorded), strconv.Itoa(freshPort)) {
		t.Fatalf("install without explicit trust changed known_hosts %q err %v", recorded, err)
	}
}

func TestDownloadRunsNodesAndLogTypesConcurrently(t *testing.T) {
	signer := testHostSigner(t)
	files := map[string][]string{}
	bodies := map[string]string{}
	nodeALogs := []config.LogSource{
		logSource("ipplus", "/logs/a/ipplus", "alpha-ipplus\n", files, bodies),
		logSource("ipplus_dhcp", "/logs/a/dhcp", "alpha-dhcp\n", files, bodies),
	}
	nodeBLogs := []config.LogSource{
		logSource("ipplus", "/logs/b/ipplus", "beta-ipplus\n", files, bodies),
		logSource("ipplus_dhcp_worker", "/logs/b/worker", "beta-worker\n", files, bodies),
	}
	overlap := &sessionOverlap{}
	host := fakeLogHost{files: files, bodies: bodies, hold: 200 * time.Millisecond, seen: overlap}
	keyDir := t.TempDir()
	mgr, err := remote.NewManager(keyDir)
	if err != nil {
		t.Fatal(err)
	}
	hostA, portA := listenLogHost(t, signer, host)
	hostB, portB := listenLogHost(t, signer, host)
	trustTestHost(t, keyDir, net.JoinHostPort(hostA, strconv.Itoa(portA)), signer.PublicKey())
	trustTestHost(t, keyDir, net.JoinHostPort(hostB, strconv.Itoa(portB)), signer.PublicKey())
	nodeA := config.Node{Alias: "node-a", Host: hostA, Port: portA, User: "root", Timezone: "Asia/Shanghai", Logs: nodeALogs}
	nodeB := config.Node{Alias: "node-b", Host: hostB, Port: portB, User: "root", Timezone: "Asia/Shanghai", Logs: nodeBLogs}
	output := t.TempDir()
	app := NewApp(t.TempDir(), "", mgr)
	app.confPath = filepath.Join(app.execDir, "config.yaml")
	app.conf = config.Config{Nodes: []config.Node{nodeA, nodeB}}
	started := time.Now()
	err = app.Download(DownloadRequest{
		Picks: []LogPick{
			{Alias: "node-a", Types: []string{"ipplus", "ipplus_dhcp"}},
			{Alias: "node-b", Types: []string{"ipplus", "ipplus_dhcp_worker"}},
		},
		OutputDir: output,
	})
	elapsed := time.Since(started)
	if err != nil {
		t.Fatal(err)
	}
	if overlap.peak() < 4 {
		t.Fatalf("expected the two nodes and their log types to overlap, peak=%d", overlap.peak())
	}
	if elapsed >= 1200*time.Millisecond {
		t.Fatalf("concurrent download took %s, peak=%d", elapsed, overlap.peak())
	}
	for _, name := range []string{"node-a+ipplus+不限_不限.log", "node-a+ipplus_dhcp+不限_不限.log", "node-b+ipplus+不限_不限.log", "node-b+ipplus_dhcp_worker+不限_不限.log"} {
		if _, err := os.Stat(filepath.Join(output, name)); err != nil {
			t.Fatal(err)
		}
	}
	body, err := os.ReadFile(filepath.Join(output, "node-b+ipplus_dhcp_worker+不限_不限.log"))
	if err != nil || string(body) != "beta-worker\n" {
		t.Fatalf("%q %v", body, err)
	}
}

func TestDownloadContinuesAfterOneLogTypeFails(t *testing.T) {
	signer := testHostSigner(t)
	files := map[string][]string{}
	bodies := map[string]string{}
	nodeALogs := []config.LogSource{
		logSource("ipplus", "/logs/a/ipplus", "alpha-ipplus\n", files, bodies),
		{Type: "ipplus_dhcp", Directory: "/logs/a/missing"},
	}
	nodeBLogs := []config.LogSource{
		logSource("ipplus_dhcp_worker", "/logs/b/worker", "beta-worker\n", files, bodies),
	}
	host := fakeLogHost{files: files, bodies: bodies}
	keyDir := t.TempDir()
	mgr, err := remote.NewManager(keyDir)
	if err != nil {
		t.Fatal(err)
	}
	hostA, portA := listenLogHost(t, signer, host)
	hostB, portB := listenLogHost(t, signer, host)
	trustTestHost(t, keyDir, net.JoinHostPort(hostA, strconv.Itoa(portA)), signer.PublicKey())
	trustTestHost(t, keyDir, net.JoinHostPort(hostB, strconv.Itoa(portB)), signer.PublicKey())
	nodeA := config.Node{Alias: "node-a", Host: hostA, Port: portA, User: "root", Timezone: "Asia/Shanghai", Logs: nodeALogs}
	nodeB := config.Node{Alias: "node-b", Host: hostB, Port: portB, User: "root", Timezone: "Asia/Shanghai", Logs: nodeBLogs}
	output := t.TempDir()
	app := NewApp(t.TempDir(), "", mgr)
	app.confPath = filepath.Join(app.execDir, "config.yaml")
	app.conf = config.Config{Nodes: []config.Node{nodeA, nodeB}}
	err = app.Download(DownloadRequest{
		Picks: []LogPick{
			{Alias: "node-a", Types: []string{"ipplus", "ipplus_dhcp"}},
			{Alias: "node-b", Types: []string{"ipplus_dhcp_worker"}},
		},
		OutputDir: output,
	})
	if err == nil || !strings.Contains(err.Error(), "目录不存在") {
		t.Fatal(err)
	}
	if _, statErr := os.Stat(filepath.Join(output, "node-a+ipplus+不限_不限.log")); statErr != nil {
		t.Fatal(statErr)
	}
	if _, statErr := os.Stat(filepath.Join(output, "node-b+ipplus_dhcp_worker+不限_不限.log")); statErr != nil {
		t.Fatal(statErr)
	}
	if _, statErr := os.Stat(filepath.Join(output, "node-a+ipplus_dhcp+不限_不限.log")); !os.IsNotExist(statErr) {
		t.Fatalf("failed type left a file: %v", statErr)
	}
}

func TestDownloadRequiresManualOutputDir(t *testing.T) {
	mgr, err := remote.NewManager(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	app := NewApp(t.TempDir(), "", mgr)
	app.confPath = filepath.Join(app.execDir, "config.yaml")
	app.conf = config.Config{Nodes: []config.Node{{Alias: "n", Host: "192.0.2.10", User: "root", Port: 22}}}
	err = app.Download(DownloadRequest{Picks: []LogPick{{Alias: "n", Types: []string{"ipplus"}}}, OutputDir: "  "})
	if err == nil || !strings.Contains(err.Error(), "本地保存路径") {
		t.Fatal(err)
	}
}
