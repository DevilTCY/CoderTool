package bridge

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
	"remote-log-collector/legacy"
)

func TestCanvasRender(t *testing.T) {
	e := readyEngine(t)
	raw, _ := json.Marshal(map[string]any{
		"method": "canvas.render",
		"params": map[string]any{
			"theme":  "light",
			"source": "import { H1 } from \"cursor/canvas\";\nexport default function Page(){ return <H1>本地画布</H1>; }\n",
		},
	})
	got := e.Call(string(raw))
	if !got.OK {
		t.Fatal(got.Error)
	}
	data, _ := json.Marshal(got.Data)
	if !strings.Contains(string(data), "本地画布") {
		t.Fatalf("render data: %s", data)
	}
}

func TestAPIVersion(t *testing.T) {
	if APIVersion() != 1 {
		t.Fatalf("abi = %d", APIVersion())
	}
}

func TestInvalidJSONAndUnimplemented(t *testing.T) {
	e := readyEngine(t)
	bad := e.Call("{")
	if bad.OK || bad.Error == nil || bad.Error.Code != "INVALID_REQUEST" {
		t.Fatalf("invalid json: %+v", bad)
	}
	missing := e.Call(`{"requestId":"r1","method":"no.such","params":{}}`)
	if missing.Error == nil || missing.Error.Code != "UNIMPLEMENTED" || missing.RequestID != "r1" {
		t.Fatalf("unimplemented: %+v", missing)
	}
	future := e.Call(`{"requestId":"r2","method":"sync.start","params":{}}`)
	if future.Error == nil || future.Error.Code != "UNIMPLEMENTED" {
		t.Fatalf("sync.start: %+v", future)
	}
}

func TestOversizedRequest(t *testing.T) {
	e := &Engine{}
	resp := e.Call(strings.Repeat("a", maxRequestBytes+1))
	if resp.Error == nil || resp.Error.Code != "INVALID_REQUEST" {
		t.Fatalf("oversized: %+v", resp)
	}
}

func TestNotReady(t *testing.T) {
	e := &Engine{}
	resp := e.Call(`{"requestId":"r","method":"config.load","params":{}}`)
	if resp.Error == nil || resp.Error.Code != "NOT_READY" {
		t.Fatalf("not ready: %+v", resp)
	}
}

func TestConfigLoadMatchesFile(t *testing.T) {
	e := readyEngine(t)
	resp := e.Call(`{"requestId":"load-1","method":"config.load","params":{"path":""}}`)
	if !resp.OK {
		t.Fatalf("load: %+v", resp.Error)
	}
	raw, _ := json.Marshal(resp.Data)
	var body struct {
		Path   string        `json:"path"`
		Config config.Config `json:"config"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(body.Path, "site.yaml") {
		t.Fatalf("path %s", body.Path)
	}
	if len(body.Config.Nodes) != 1 || body.Config.Nodes[0].Alias != "master" {
		t.Fatalf("config %+v", body.Config.Nodes)
	}
	again := e.Call(`{"requestId":"load-1","method":"config.load","params":{"path":"site.yaml"}}`)
	if again.RequestID != "load-1" || !again.OK {
		t.Fatalf("reload: %+v", again)
	}
}

func TestConfigImportCopiesYAML(t *testing.T) {
	e := readyEngine(t)
	srcDir := t.TempDir()
	src := filepath.Join(srcDir, "site-import.yaml")
	body := []byte("remote_log_dir: /usr/local/appdata/normal/log\nnodes:\n  - alias: slave72\n    host: 10.2.19.72\n    port: 22\n    user: root\n    timezone: Asia/Shanghai\n    remote_log_dir: /usr/local/appdata/normal/log\n")
	if err := os.WriteFile(src, body, 0600); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(map[string]any{
		"requestId": "imp",
		"method":    "config.import",
		"params":    map[string]string{"path": src},
	})
	if err != nil {
		t.Fatal(err)
	}
	resp := e.Call(string(raw))
	if !resp.OK {
		t.Fatalf("import: %+v", resp.Error)
	}
	copied := filepath.Join(e.execDir, "site-import.yaml")
	if _, err := os.Stat(copied); err != nil {
		t.Fatalf("copied file: %v", err)
	}
	viewRaw, _ := json.Marshal(resp.Data)
	var decoded struct {
		View legacy.ViewState `json:"view"`
	}
	if err := json.Unmarshal(viewRaw, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded.View.Name != "site-import.yaml" || len(decoded.View.Config.Nodes) != 1 || decoded.View.Config.Nodes[0].Alias != "slave72" {
		t.Fatalf("view %+v", decoded.View)
	}
}

func TestProfileImportCopiesBuildYAML(t *testing.T) {
	e := readyEngine(t)
	devices := []config.Device{{ID: "lab", Host: "192.0.2.10", Port: 22, User: "root"}}
	if err := config.WriteDevices(e.execDir, devices); err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(t.TempDir(), "site.build.yaml")
	cfg := config.BuildConfig{Builder: config.BuilderConfig{Device: "lab", ProjectPath: "/project", Branch: "main", Files: []config.BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}}, Server: config.ServerConfig{Files: []config.PublishFile{{Name: "app", Stage: "部署", Path: "/opt/app"}}}}
	if err := config.SaveBuild(filepath.Dir(src), "site.build.yaml", cfg, devices); err != nil {
		t.Fatal(err)
	}
	invoke := func(path string) Response {
		raw, _ := json.Marshal(map[string]any{"requestId": "pimp", "method": "profiles.import", "params": map[string]string{"path": path}})
		return e.Call(string(raw))
	}
	if r := invoke(src); !r.OK {
		t.Fatalf("import: %+v", r.Error)
	}
	if _, err := config.LoadBuild(filepath.Join(e.execDir, "site.build.yaml")); err != nil {
		t.Fatalf("imported profile unreadable: %v", err)
	}
	if r := invoke(src); r.OK || !strings.Contains(r.Error.Message, "已存在") {
		t.Fatalf("second import must not overwrite: %+v", r)
	}
	logFile := filepath.Join(t.TempDir(), "site.log.yaml")
	if err := os.WriteFile(logFile, []byte("nodes: []\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if r := invoke(logFile); r.OK || !strings.Contains(r.Error.Message, "不是编译发布配置") {
		t.Fatalf("logger file accepted as profile: %+v", r)
	}
}

func TestCapabilities(t *testing.T) {
	e := readyEngine(t)
	resp := e.Call(`{"requestId":"cap","method":"app.capabilities","params":{}}`)
	raw, _ := json.Marshal(resp.Data)
	var body struct {
		ABIVersion int             `json:"abiVersion"`
		Features   map[string]bool `json:"features"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	if body.ABIVersion != 1 || !body.Features["logCollection"] || !body.Features["configWrite"] || !body.Features["configProfiles"] {
		t.Fatalf("capabilities %+v", body)
	}
	if body.Features["remoteDirectoryBrowser"] || body.Features["fileSync"] || !body.Features["buildDeploy"] {
		t.Fatalf("capabilities %+v", body.Features)
	}
}

func TestQueueKeepsTerminal(t *testing.T) {
	e := &Engine{}
	for i := 0; i < 5000; i++ {
		e.mu.Lock()
		e.enqueueLocked(Event{Type: "log.progress", Payload: map[string]any{"kind": "info", "node": fmt.Sprintf("n-%d", i), "message": "m"}})
		e.mu.Unlock()
	}
	e.mu.Lock()
	e.enqueueLocked(Event{Type: "log.terminal", Payload: map[string]any{"status": "succeeded"}})
	e.mu.Unlock()
	seenTerminal := false
	seenWarning := false
	for {
		var page struct {
			Events  []Event `json:"events"`
			HasMore bool    `json:"hasMore"`
		}
		if err := json.Unmarshal([]byte(e.PollEvents(200)), &page); err != nil {
			t.Fatal(err)
		}
		if len(page.Events) > 200 {
			t.Fatalf("page %d", len(page.Events))
		}
		for _, ev := range page.Events {
			if ev.Type == "log.terminal" {
				seenTerminal = true
			}
			if ev.Type == "bridge.warning" {
				seenWarning = true
			}
		}
		if !page.HasMore {
			break
		}
	}
	if !seenTerminal {
		t.Fatal("terminal event was dropped")
	}
	if !seenWarning {
		t.Fatal("overflow produced no warning")
	}
}

func TestGuardHidesPanic(t *testing.T) {
	resp := guard(func() Response { panic("password=secret") })
	if resp.OK || resp.Error == nil || resp.Error.Code != "BACKEND_ERROR" {
		t.Fatalf("%+v", resp)
	}
	if strings.Contains(resp.Error.Message, "secret") || strings.Contains(resp.Error.Message, "password") {
		t.Fatalf("panic leaked: %s", resp.Error.Message)
	}
}

func TestCheckAliasesRejectsEmptyAndUnknown(t *testing.T) {
	e := readyEngine(t)
	empty := e.Call(`{"requestId":"c0","method":"ssh.check","params":{"aliases":[]}}`)
	if empty.OK || empty.Error == nil || !strings.Contains(empty.Error.Message, "请选择至少一个节点") {
		t.Fatalf("empty selection: %+v", empty)
	}
	missing := e.Call(`{"requestId":"c1","method":"ssh.check","params":{"aliases":["missing"]}}`)
	if missing.OK || missing.Error == nil || !strings.Contains(missing.Error.Message, "missing") {
		t.Fatalf("unknown node: %+v", missing)
	}
}

func TestCancelWhenIdleIsRejected(t *testing.T) {
	e := readyEngine(t)
	resp := e.Call(`{"requestId":"c","method":"logs.cancelDownload","params":{"taskId":"missing"}}`)
	raw, _ := json.Marshal(resp.Data)
	var body struct {
		Accepted bool `json:"accepted"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	if body.Accepted {
		t.Fatal("cancel of unknown task was accepted")
	}
}

func TestInitRequiresExecDir(t *testing.T) {
	e := &Engine{}
	resp := e.Init(`{"execDir":""}`)
	if resp.Error == nil || resp.Error.Code != "INVALID_REQUEST" {
		t.Fatalf("%+v", resp)
	}
}

func TestProgressCarriesPerNodeCounts(t *testing.T) {
	e := &Engine{
		activeTaskID: "task-1",
		nodeExpected: map[string]int{"a": 2, "b": 1},
	}
	e.onLegacyEvent("progress", legacy.Progress{Kind: "saved", Node: "a", File: "a.log", Message: "/tmp/a.log", Bytes: 10})
	e.onLegacyEvent("progress", legacy.Progress{Kind: "info", Node: "a", Message: "ipplus 在时间范围内没有日志，未生成本地文件"})
	e.onLegacyEvent("progress", legacy.Progress{Kind: "error", Node: "b", Message: "SSH 连接失败: denied"})
	var page struct {
		Events []Event `json:"events"`
	}
	if err := json.Unmarshal([]byte(e.PollEvents(20)), &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Events) != 3 {
		t.Fatalf("events = %d", len(page.Events))
	}
	saved := page.Events[0].Payload
	if saved["kind"] != "saved" || intOf(saved["nodeDone"]) != 1 || intOf(saved["nodeSaved"]) != 1 || intOf(saved["savedCount"]) != 1 || intOf(saved["nodeExpected"]) != 2 {
		t.Fatalf("saved payload %+v", saved)
	}
	empty := page.Events[1].Payload
	if intOf(empty["nodeDone"]) != 2 || intOf(empty["savedCount"]) != 1 || intOf(empty["failedCount"]) != 0 {
		t.Fatalf("empty payload %+v", empty)
	}
	failed := page.Events[2].Payload
	if failed["nodeBlocked"] != true || intOf(failed["nodeDone"]) != 1 || intOf(failed["nodeFailed"]) != 1 || intOf(failed["failedCount"]) != 1 || intOf(failed["savedCount"]) != 1 {
		t.Fatalf("ssh payload %+v", failed)
	}
}

func TestFormatEventTimeUsesLocalClockWithoutT(t *testing.T) {
	loc := time.FixedZone("CST", 8*3600)
	got := formatEventTime(time.Date(2026, 11, 3, 9, 17, 31, 579577800, loc))
	if got != "2026-11-03 09:17:31" {
		t.Fatalf("got %q", got)
	}
	if strings.Contains(got, "T") {
		t.Fatalf("got %q", got)
	}
}

func intOf(value any) int {
	switch number := value.(type) {
	case float64:
		return int(number)
	case int:
		return number
	default:
		return -1
	}
}

func readyEngine(t *testing.T) *Engine {
	t.Helper()
	dir := t.TempDir()
	sshDirOverride = t.TempDir()
	t.Cleanup(func() { sshDirOverride = "" })
	yaml := "remote_log_dir: /usr/local/appdata/normal/log\nnodes:\n  - alias: master\n    host: 192.0.2.10\n    port: 22\n    user: root\n    timezone: Asia/Shanghai\n    remote_log_dir: /usr/local/appdata/normal/log\n"
	if err := os.WriteFile(filepath.Join(dir, "site.yaml"), []byte(yaml), 0600); err != nil {
		t.Fatal(err)
	}
	manager, err := remote.NewManager(sshDirOverride)
	if err != nil {
		t.Fatal(err)
	}
	app := legacy.NewApp(dir, "site.yaml", manager)
	return &Engine{app: app, ready: true, execDir: dir, configName: "site.yaml", sshDataDir: sshDirOverride}
}

func TestConfigGroupsCreateRenameAndPreserveData(t *testing.T) {
	e := readyEngine(t)
	invoke := func(method string, params any) Response {
		t.Helper()
		raw, _ := json.Marshal(map[string]any{"method": method, "params": params})
		return e.Call(string(raw))
	}
	if err := config.WriteDefaultName(e.execDir, "site.yaml"); err != nil {
		t.Fatal(err)
	}
	original, err := os.ReadFile(filepath.Join(e.execDir, "site.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	renamed := invoke("config.rename", map[string]string{"name": "site.yaml", "prefix": "日志配置"})
	if !renamed.OK {
		t.Fatal(renamed.Error)
	}
	renamedPath := filepath.Join(e.execDir, "日志配置.log.yaml")
	content, err := os.ReadFile(renamedPath)
	if err != nil || string(content) != string(original) {
		t.Fatalf("rename changed YAML: %v", err)
	}
	if _, err := os.Stat(filepath.Join(e.execDir, "site.yaml")); !os.IsNotExist(err) {
		t.Fatal("old filename remains")
	}
	def, err := config.ReadDefaultName(e.execDir)
	if err != nil || def != "日志配置.log.yaml" {
		t.Fatalf("default %s %v", def, err)
	}
	view, err := e.app.Load()
	if err != nil || view.Name != def {
		t.Fatalf("active config %s %v", view.Name, err)
	}
	for _, item := range []struct{ role, suffix string }{{"logger", "log"}, {"sync", "sync"}, {"build", "build"}, {"dhcp", "dhcp"}} {
		r := invoke("config.create", map[string]string{"prefix": "draft", "role": item.role})
		if !r.OK {
			t.Fatal(r.Error)
		}
		name := "draft." + item.suffix + ".yaml"
		data, err := os.ReadFile(filepath.Join(e.execDir, name))
		if err != nil || len(data) == 0 {
			t.Fatalf("%s: %v", name, err)
		}
		if r := invoke("config.create", map[string]string{"prefix": "draft", "role": item.role}); r.OK {
			t.Fatal("duplicate creation allowed")
		}
		after, _ := os.ReadFile(filepath.Join(e.execDir, name))
		if string(after) != string(data) {
			t.Fatal("duplicate overwrote data")
		}
		if item.role != "logger" {
			if r := invoke("config.open", map[string]string{"name": name}); r.OK {
				t.Fatal("non-log configuration opened for collection")
			}
		}
	}
	if err := os.WriteFile(filepath.Join(e.execDir, "occupied.log.yaml"), []byte("do not overwrite"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, prefix := range []string{"occupied", "../escape", "bad.yaml", ""} {
		if r := invoke("config.rename", map[string]string{"name": "日志配置.log.yaml", "prefix": prefix}); r.OK {
			t.Fatalf("invalid rename accepted: %s", prefix)
		}
	}
	after, err := os.ReadFile(renamedPath)
	if err != nil || string(after) != string(original) {
		t.Fatal("failed rename damaged source")
	}
	occupied, _ := os.ReadFile(filepath.Join(e.execDir, "occupied.log.yaml"))
	if string(occupied) != "do not overwrite" {
		t.Fatal("rename overwrote target")
	}
	if r := invoke("config.rename", map[string]string{"name": "draft.sync.yaml", "prefix": "同步配置"}); !r.OK {
		t.Fatal(r.Error)
	}
	view, err = e.app.Load()
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, f := range view.Files {
		names[f.Name] = true
	}
	for _, name := range []string{"同步配置.sync.yaml", "draft.log.yaml", "draft.build.yaml", "draft.dhcp.yaml"} {
		if !names[name] {
			t.Fatalf("catalog missing %s", name)
		}
	}
	if r := invoke("config.delete", map[string]string{"name": "draft.dhcp.yaml"}); !r.OK {
		t.Fatal(r.Error)
	}
	if _, err := os.Stat(filepath.Join(e.execDir, "draft.dhcp.yaml")); !os.IsNotExist(err) {
		t.Fatal("placeholder deletion failed")
	}
	e.taskRunning = true
	if r := invoke("config.rename", map[string]string{"name": "draft.log.yaml", "prefix": "busy"}); r.OK || r.Error.Code != "CONFIG_BUSY" {
		t.Fatalf("busy rename: %+v", r)
	}
}

func TestDevicesSaveClearsOneFingerprintWithoutTouchingPrivateKey(t *testing.T) {
	e := readyEngine(t)
	if !strings.Contains(filepath.Clean(e.execDir), filepath.Clean(os.TempDir())) || !strings.Contains(filepath.Clean(e.sshDataDir), filepath.Clean(os.TempDir())) {
		t.Fatalf("save check must use temporary directories, exec=%s ssh=%s", e.execDir, e.sshDataDir)
	}
	keyPath := filepath.Join(e.sshDataDir, "id_ed25519")
	before, err := os.ReadFile(keyPath)
	if err != nil || len(before) == 0 {
		t.Fatalf("temporary private key: %v", err)
	}
	save := func(devices []map[string]any) Response {
		t.Helper()
		raw, err := json.Marshal(map[string]any{"method": "devices.save", "params": map[string]any{"devices": devices}})
		if err != nil {
			t.Fatal(err)
		}
		response := e.Call(string(raw))
		if !response.OK {
			t.Fatal(response.Error)
		}
		return response
	}
	save([]map[string]any{
		{"id": "lab", "host": "192.0.2.10", "port": 22, "user": "root", "fingerprint": "SHA256:kept"},
		{"id": "edge", "host": "192.0.2.11", "port": 22, "user": "root", "fingerprint": "SHA256:clear-me"},
	})
	save([]map[string]any{
		{"id": "lab", "host": "192.0.2.10", "port": 22, "user": "root", "fingerprint": "SHA256:kept"},
		{"id": "edge", "host": "192.0.2.11", "port": 22, "user": "root", "fingerprint": ""},
	})
	loaded, err := config.ReadDevices(e.execDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded) != 2 || loaded[0].ID != "lab" || loaded[0].Fingerprint != "SHA256:kept" || loaded[0].Host != "192.0.2.10" {
		t.Fatalf("kept device changed: %+v", loaded)
	}
	if loaded[1].ID != "edge" || loaded[1].Fingerprint != "" || loaded[1].Host != "192.0.2.11" || loaded[1].Port != 22 || loaded[1].User != "root" {
		t.Fatalf("cleared device: %+v", loaded[1])
	}
	catalog, err := os.ReadFile(filepath.Join(e.execDir, config.DeviceCatalogFile))
	if err != nil || strings.Contains(string(catalog), "SHA256:clear-me") || !strings.Contains(string(catalog), "SHA256:kept") {
		t.Fatalf("catalog %s", catalog)
	}
	after, err := os.ReadFile(keyPath)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("temporary private key changed")
	}
}

func TestProfileSaveNamedPreservesLegacySuffix(t *testing.T) {
	e := readyEngine(t)
	devices := []config.Device{{ID: "lab", Host: "192.0.2.10", User: "root", Port: 22}}
	if err := e.app.SaveDevices(devices); err != nil {
		t.Fatal(err)
	}
	profile := config.BuilderConfig{Device: "lab", ProjectPath: "/project", Branch: "main", Files: []config.BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}}
	if err := config.SaveBuilder(e.execDir, "old.builder.yaml", profile, devices); err != nil {
		t.Fatal(err)
	}
	profile.Branch = "develop"
	for _, name := range []string{"old.builder.yaml"} {
		raw, _ := json.Marshal(map[string]any{"method": "profiles.save", "params": map[string]any{"name": name, "profile": profile}})
		if r := e.Call(string(raw)); !r.OK {
			t.Fatal(r.Error)
		}
		got, err := config.LoadBuilder(filepath.Join(e.execDir, name))
		if err != nil || got.Branch != "develop" {
			t.Fatalf("%s %+v %v", name, got, err)
		}
	}
	if _, err := os.Stat(filepath.Join(e.execDir, "old.build.yaml")); !os.IsNotExist(err) {
		t.Fatal("legacy save created another file")
	}
}

func TestCombinedProfileCatalogAndSave(t *testing.T) {
	e := readyEngine(t)
	devices := []config.Device{{ID: "lab", Host: "192.0.2.10", Port: 22, User: "root"}}
	if err := e.app.SaveDevices(devices); err != nil {
		t.Fatal(err)
	}
	invoke := func(method string, params any) Response {
		t.Helper()
		raw, _ := json.Marshal(map[string]any{"method": method, "params": params})
		return e.Call(string(raw))
	}
	if r := invoke("config.create", map[string]string{"prefix": "combined", "role": "build"}); !r.OK {
		t.Fatal(r.Error)
	}
	cfg := config.BuildConfig{Builder: config.BuilderConfig{Device: "lab", ProjectPath: "/project", Branch: "main", Files: []config.BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}}, Server: config.ServerConfig{Nodes: []config.PublishNode{{Device: "lab", Files: []config.PublishFile{{Name: "app", Stage: "部署", Path: "/opt/app"}}}}}}
	if r := invoke("profiles.save", map[string]any{"name": "combined.build.yaml", "profile": cfg}); !r.OK {
		t.Fatal(r.Error)
	}
	for _, role := range []string{"builder", "server"} {
		names, err := e.app.ListProfiles(role)
		if err != nil || len(names) != 1 || names[0] != "combined.build.yaml" {
			t.Fatalf("%s: %v %v", role, names, err)
		}
	}
	r := invoke("profiles.read", map[string]string{"name": "combined.build.yaml"})
	if !r.OK {
		t.Fatal(r.Error)
	}
	raw, _ := json.Marshal(r.Data)
	var result struct {
		Role    string             `json:"role"`
		Profile config.BuildConfig `json:"profile"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.Role != "build" || result.Profile.Builder.Device != "lab" || len(result.Profile.Server.Nodes) != 1 {
		t.Fatalf("%+v", result)
	}
	cfg.Server.Nodes = []config.PublishNode{}
	if r := invoke("profiles.save", map[string]any{"name": "combined.build.yaml", "profile": cfg}); !r.OK {
		t.Fatal(r.Error)
	}
	if names, err := e.app.ListProfiles("server"); err != nil || len(names) != 0 {
		t.Fatalf("empty publish targets must not be listed: %v %v", names, err)
	}
	if r := invoke("profiles.delete", map[string]string{"name": "combined.build.yaml"}); !r.OK {
		t.Fatal(r.Error)
	}
}

func TestConfigurationTemplatesHaveNoSideEffects(t *testing.T) {
	e := readyEngine(t)
	before, err := os.ReadDir(e.execDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, role := range []string{"logger", "build", "sync", "dhcp"} {
		raw, _ := json.Marshal(map[string]any{"method": "config.template", "params": map[string]string{"role": role}})
		r := e.Call(string(raw))
		if !r.OK {
			t.Fatal(r.Error)
		}
		payload, _ := json.Marshal(r.Data)
		var result struct {
			Config  *config.Config  `json:"config"`
			Profile json.RawMessage `json:"profile"`
		}
		if err := json.Unmarshal(payload, &result); err != nil {
			t.Fatal(err)
		}
		if role == "logger" && (result.Config == nil || len(result.Config.Nodes) == 0 || len(result.Config.Nodes[0].Logs) == 0) {
			t.Fatal("log template missing prepared matching rules")
		}
		if role != "logger" && len(result.Profile) == 0 {
			t.Fatal("missing profile template", role)
		}
	}
	after, err := os.ReadDir(e.execDir)
	if err != nil || len(after) != len(before) {
		t.Fatal("template created files", err)
	}
	current, err := e.app.Load()
	if err != nil || current.Name != "site.yaml" {
		t.Fatal("template changed active file", current.Name, err)
	}
}

func TestEditedDraftCreatesOnlyAfterSuccessfulSave(t *testing.T) {
	e := readyEngine(t)
	invoke := func(params any) Response {
		t.Helper()
		raw, _ := json.Marshal(map[string]any{"method": "config.create", "params": params})
		return e.Call(string(raw))
	}
	cfg := config.Template()
	cfg.Nodes[0].Alias = "edited-node"
	cfg.RemoteLogDir = "/var/log/edited"
	cfg.Nodes[0].RemoteLogDir = "/var/log/edited"
	cfg.Nodes[0].Logs = []config.LogSource{{Type: "audit", Directory: "/var/log/edited", Patterns: []string{"audit-*.txt"}}}
	invalid := cfg
	invalid.Nodes = append([]config.Node(nil), cfg.Nodes...)
	invalid.Nodes[0].Host = ""
	if r := invoke(map[string]any{"prefix": "edited", "role": "logger", "config": invalid}); r.OK {
		t.Fatal("invalid draft accepted")
	}
	if _, err := os.Stat(filepath.Join(e.execDir, "edited.log.yaml")); !os.IsNotExist(err) {
		t.Fatal("failed save left a listed file")
	}
	r := invoke(map[string]any{"prefix": "edited", "role": "logger", "config": cfg})
	if !r.OK {
		t.Fatal(r.Error)
	}
	saved, err := config.Load(filepath.Join(e.execDir, "edited.log.yaml"))
	if err != nil || saved.Nodes[0].Alias != "edited-node" || len(saved.Nodes[0].Logs) != 1 || saved.Nodes[0].Logs[0].Patterns[0] != "audit-*.txt" {
		t.Fatalf("edited draft lost contents: %+v %v", saved, err)
	}
	original, _ := os.ReadFile(filepath.Join(e.execDir, "edited.log.yaml"))
	cfg.Nodes[0].Alias = "do-not-overwrite"
	if r := invoke(map[string]any{"prefix": "edited", "role": "logger", "config": cfg}); r.OK {
		t.Fatal("duplicate draft overwrote a file")
	}
	after, _ := os.ReadFile(filepath.Join(e.execDir, "edited.log.yaml"))
	if string(after) != string(original) {
		t.Fatal("existing YAML was overwritten")
	}
	for _, role := range []string{"sync", "dhcp"} {
		if r := invoke(map[string]any{"prefix": "empty", "role": role, "profile": map[string]any{}}); !r.OK {
			t.Fatal(r.Error)
		}
		body, err := os.ReadFile(filepath.Join(e.execDir, "empty."+role+".yaml"))
		if err != nil || string(body) != "{}\n" {
			t.Fatalf("placeholder %s %q %v", role, body, err)
		}
	}
	if r := invoke(map[string]any{"prefix": "unready", "role": "build", "profile": config.BuildTemplate()}); r.OK {
		t.Fatal("incomplete build draft was published")
	}
	if _, err := os.Stat(filepath.Join(e.execDir, "unready.build.yaml")); !os.IsNotExist(err) {
		t.Fatal("invalid build appeared in catalog")
	}
	devices := []config.Device{{ID: "lab", Host: "192.0.2.10", Port: 22, User: "root"}}
	if err := e.app.SaveDevices(devices); err != nil {
		t.Fatal(err)
	}
	build := config.BuildConfig{Builder: config.BuilderConfig{Device: "lab", ProjectPath: "/edited/project", Branch: "release", Files: []config.BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}}, Server: config.ServerConfig{Nodes: []config.PublishNode{{Device: "lab", Files: []config.PublishFile{{Name: "app", Stage: "部署", Path: "/opt/app", BackupPath: "/backup"}}}}}}
	if r := invoke(map[string]any{"prefix": "edited", "role": "build", "profile": build}); !r.OK {
		t.Fatal(r.Error)
	}
	persisted, err := config.LoadBuild(filepath.Join(e.execDir, "edited.build.yaml"))
	if err != nil || persisted.Builder.Branch != "release" || len(persisted.Server.Nodes) != 1 || persisted.Server.Nodes[0].Files[0].BackupPath != "/backup" {
		t.Fatal("merged draft not saved", err)
	}
	entries, err := os.ReadDir(e.execDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".config-draft-") {
			t.Fatal("staging resources leaked")
		}
	}
}

func TestVersionedConfigCreateAndRename(t *testing.T) {
	e := readyEngine(t)
	invoke := func(method string, params any) Response {
		t.Helper()
		raw, _ := json.Marshal(map[string]any{"method": method, "params": params})
		return e.Call(string(raw))
	}
	r := invoke("config.create", map[string]any{"prefix": "3.15.2.12P11", "role": "logger", "config": config.Template()})
	if !r.OK {
		t.Fatal(r.Error)
	}
	original, err := os.ReadFile(filepath.Join(e.execDir, "3.15.2.12P11.log.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	r = invoke("config.rename", map[string]string{"name": "3.15.2.12P11.log.yaml", "prefix": "3.15.2.12P12"})
	if !r.OK {
		t.Fatal(r.Error)
	}
	renamed, err := os.ReadFile(filepath.Join(e.execDir, "3.15.2.12P12.log.yaml"))
	if err != nil || string(renamed) != string(original) {
		t.Fatal("versioned rename failed or changed YAML", err)
	}
	view, err := e.app.Load()
	if err != nil || view.Name != "3.15.2.12P12.log.yaml" {
		t.Fatal("active versioned name not updated", err)
	}
}

func TestDevicesForgetRemovesOnlyTheMatchingKnownHost(t *testing.T) {
	e := readyEngine(t)
	keyPath := filepath.Join(e.sshDataDir, "id_ed25519")
	before, err := os.ReadFile(keyPath)
	if err != nil || len(before) == 0 {
		t.Fatal(err)
	}
	invoke := func(method string, params any) Response {
		t.Helper()
		raw, err := json.Marshal(map[string]any{"method": method, "params": params})
		if err != nil {
			t.Fatal(err)
		}
		return e.Call(string(raw))
	}
	save := invoke("devices.save", map[string]any{"devices": []map[string]any{
		{"id": "lab", "host": "192.0.2.10", "port": 22, "user": "root", "fingerprint": "SHA256:lab"},
		{"id": "edge", "host": "192.0.2.11", "port": 22, "user": "root", "fingerprint": "SHA256:edge"},
	}})
	if !save.OK {
		t.Fatal(save.Error)
	}
	knownPath := filepath.Join(e.sshDataDir, "known_hosts")
	body := testKnownLine(t, "192.0.2.10", 22) + testKnownLine(t, "192.0.2.11", 22) + testKnownLine(t, "192.0.2.1", 22)
	if err := os.WriteFile(knownPath, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	lookup := invoke("devices.lookupTrust", map[string]string{"id": "lab"})
	if !lookup.OK {
		t.Fatal(lookup.Error)
	}
	trust := lookup.Data.(legacy.DeviceTrust)
	if !strings.Contains(trust.Known.Line, "192.0.2.10") || !strings.HasPrefix(trust.Known.Fingerprint, "SHA256:") || trust.Recorded != "SHA256:lab" {
		t.Fatalf("lookup: %+v", trust)
	}
	recordOnly := invoke("devices.forget", map[string]string{"id": "lab", "mode": "record"})
	if recordOnly.OK || !strings.Contains(recordOnly.Error.Message, "不能只清设备清单") {
		t.Fatalf("record mode: %+v", recordOnly.Error)
	}
	kept, err := os.ReadFile(knownPath)
	if err != nil || string(kept) != body {
		t.Fatal("record mode changed known_hosts")
	}
	revoked := invoke("devices.forget", map[string]string{"id": "lab", "mode": "trust"})
	if !revoked.OK {
		t.Fatal(revoked.Error)
	}
	result := revoked.Data.(legacy.ForgetResult)
	if !result.RemovedLine || !result.ClearedRecord || result.Mode != "trust" {
		t.Fatalf("forget result: %+v", result)
	}
	left, err := os.ReadFile(knownPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(left)
	if strings.Contains(text, "192.0.2.10") || !strings.Contains(text, "192.0.2.11") || !strings.Contains(text, "192.0.2.1 ") {
		t.Fatalf("known_hosts:\n%s", text)
	}
	loaded, err := config.ReadDevices(e.execDir)
	if err != nil {
		t.Fatal(err)
	}
	if loaded[0].ID != "lab" || loaded[0].Fingerprint != "" || loaded[0].Host != "192.0.2.10" || loaded[1].Fingerprint != "SHA256:edge" {
		t.Fatalf("devices: %+v", loaded)
	}
	after, err := os.ReadFile(keyPath)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("private key changed")
	}
	again := invoke("devices.forget", map[string]string{"id": "lab", "mode": "trust"})
	if again.OK || !strings.Contains(again.Error.Message, "没有这台主机") {
		t.Fatalf("second trust forget: %+v", again.Error)
	}
	recorded := invoke("devices.save", map[string]any{"devices": []map[string]any{
		{"id": "lab", "host": "192.0.2.10", "port": 22, "user": "root", "fingerprint": "SHA256:again"},
		{"id": "edge", "host": "192.0.2.11", "port": 22, "user": "root", "fingerprint": "SHA256:edge"},
	}})
	if !recorded.OK {
		t.Fatal(recorded.Error)
	}
	onlyRecord := invoke("devices.forget", map[string]string{"id": "lab", "mode": "record"})
	if !onlyRecord.OK {
		t.Fatal(onlyRecord.Error)
	}
	recordResult := onlyRecord.Data.(legacy.ForgetResult)
	if recordResult.RemovedLine || !recordResult.ClearedRecord || recordResult.Mode != "record" {
		t.Fatalf("record result: %+v", recordResult)
	}
	afterRecord, err := os.ReadFile(knownPath)
	if err != nil || string(afterRecord) != text {
		t.Fatal("record mode changed known_hosts")
	}
	cleared, err := config.ReadDevices(e.execDir)
	if err != nil || cleared[0].Fingerprint != "" || cleared[1].Fingerprint != "SHA256:edge" {
		t.Fatalf("record clear: %+v", cleared)
	}
	e.taskRunning = true
	busy := invoke("devices.forget", map[string]string{"id": "edge", "mode": "trust"})
	if busy.OK || busy.Error.Code != "CONFIG_BUSY" {
		t.Fatalf("busy forget: %+v", busy.Error)
	}
	busyLeft, err := os.ReadFile(knownPath)
	if err != nil || string(busyLeft) != text {
		t.Fatal("busy forget changed known_hosts")
	}
	busyDevices, err := config.ReadDevices(e.execDir)
	if err != nil || busyDevices[1].Fingerprint != "SHA256:edge" {
		t.Fatalf("busy forget changed devices: %+v", busyDevices)
	}
}

func testKnownLine(t *testing.T, host string, port int) string {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	return knownhosts.Line([]string{knownhosts.Normalize(net.JoinHostPort(host, strconv.Itoa(port)))}, signer.PublicKey()) + "\n"
}
