package bridge

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"remote-log-collector/internal/canvas"
	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
	"remote-log-collector/legacy"
)

const (
	ABIVersion      = 1
	maxRequestBytes = 8 << 20
	maxQueue        = 4096
	maxPollEvents   = 200
	backendVersion  = "migrated-existing"
)

// Engine is the process-wide JSON bridge over the existing collector.
// File sync stays unimplemented. Build, deploy and DHCP capture reuse the SSH client.
type Engine struct {
	mu             sync.Mutex
	app            *legacy.App
	ready          bool
	execDir        string
	configName     string
	sshDataDir     string
	events         []Event
	nextEventID    int64
	overflowWarned bool
	taskRunning    bool
	activeTaskID   string
	savedCount     int
	failedCount    int
	nodeProgress   map[string]nodeCollectProgress
	nodeExpected   map[string]int
	terminalSent   bool
	dhcp           *dhcpRun
}

type nodeCollectProgress struct {
	saved   int
	failed  int
	done    int
	blocked bool
}

type Request struct {
	RequestID string          `json:"requestId"`
	Method    string          `json:"method"`
	Params    json.RawMessage `json:"params"`
}

type Response struct {
	RequestID string    `json:"requestId"`
	OK        bool      `json:"ok"`
	Data      any       `json:"data"`
	Error     *APIError `json:"error"`
}

type APIError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

type Event struct {
	EventID   int64          `json:"eventId"`
	TaskID    string         `json:"taskId"`
	Type      string         `json:"type"`
	Timestamp string         `json:"timestamp"`
	Payload   map[string]any `json:"payload"`
}

var (
	process        = &Engine{}
	sshDirOverride string
)

func APIVersion() int { return ABIVersion }

func Init(requestJSON string) string {
	return marshal(process.Init(requestJSON))
}

func Call(requestJSON string) string {
	return marshal(guard(func() Response { return process.Call(requestJSON) }))
}

func PollEvents(maxEvents int) string {
	return process.PollEvents(maxEvents)
}

func (e *Engine) Init(requestJSON string) Response {
	if len(requestJSON) > maxRequestBytes {
		return fail("", "INVALID_REQUEST", "请求超过 8 MiB 上限")
	}
	var body struct {
		RequestID  string `json:"requestId"`
		ExecDir    string `json:"execDir"`
		ConfigName string `json:"configName"`
	}
	if strings.TrimSpace(requestJSON) == "" {
		requestJSON = "{}"
	}
	if err := json.Unmarshal([]byte(requestJSON), &body); err != nil {
		return fail("", "INVALID_REQUEST", "初始化参数不是合法 JSON")
	}
	if body.RequestID == "" {
		body.RequestID = newID()
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.taskRunning {
		return fail(body.RequestID, "CONFIG_BUSY", "采集进行中，不能重新初始化")
	}
	execDir := strings.TrimSpace(body.ExecDir)
	if execDir == "" {
		return fail(body.RequestID, "INVALID_REQUEST", "execDir 不能为空")
	}
	if e.ready && e.execDir == execDir && e.app != nil {
		view, _ := e.app.Load()
		return ok(body.RequestID, e.readyData(view))
	}
	sshDir := sshDirOverride
	if sshDir == "" {
		defaultPath, err := config.DefaultPath()
		if err != nil {
			return fail(body.RequestID, "BACKEND_ERROR", "无法定位 SSH 数据目录")
		}
		sshDir = filepath.Dir(defaultPath)
	}
	manager, err := remote.NewManager(sshDir)
	if err != nil {
		return fail(body.RequestID, "BACKEND_ERROR", "初始化 SSH 身份失败")
	}
	name := strings.TrimSpace(body.ConfigName)
	if name == "" {
		resolved, err := config.ResolveStartupFile(execDir, "")
		if err != nil {
			return fail(body.RequestID, "CONFIG_INVALID", err.Error())
		}
		name = resolved
	}
	app := legacy.NewApp(execDir, name, manager)
	e.app = app
	e.execDir = execDir
	e.configName = name
	e.sshDataDir = sshDir
	e.ready = true
	e.events = nil
	e.overflowWarned = false
	app.SetEmitter(func(kind string, payload any) {
		e.onLegacyEvent(kind, payload)
	})
	view, _ := app.Load()
	return ok(body.RequestID, e.readyData(view))
}

func (e *Engine) Call(requestJSON string) Response {
	if len(requestJSON) > maxRequestBytes || !utf8.ValidString(requestJSON) {
		return fail("", "INVALID_REQUEST", "请求无效或超过 8 MiB 上限")
	}
	var req Request
	if err := json.Unmarshal([]byte(requestJSON), &req); err != nil {
		return fail("", "INVALID_REQUEST", "请求不是合法 JSON")
	}
	if req.RequestID == "" {
		req.RequestID = newID()
	}
	if len(req.Params) == 0 {
		req.Params = []byte("{}")
	}
	e.mu.Lock()
	ready := e.ready && e.app != nil
	e.mu.Unlock()
	if !ready {
		return fail(req.RequestID, "NOT_READY", "Go 后端尚未初始化")
	}
	switch req.Method {
	case "app.capabilities":
		e.mu.Lock()
		data := e.capabilities()
		e.mu.Unlock()
		return ok(req.RequestID, data)
	case "config.load":
		return e.configLoad(req)
	case "config.open":
		return e.configOpen(req)
	case "config.rename":
		return e.configRename(req)
	case "config.template":
		return e.configTemplate(req)
	case "config.create":
		return e.configCreate(req)
	case "config.save":
		return e.configSave(req)
	case "config.delete":
		return e.configNamed(req, func(name string) (legacy.ViewState, error) { return e.app.Delete(name) })
	case "config.setDefault":
		return e.configNamed(req, func(name string) (legacy.ViewState, error) { return e.app.SetDefault(name) })
	case "config.import":
		return e.configImport(req)
	case "ssh.checkAll":
		statuses := e.app.CheckAll()
		return ok(req.RequestID, statuses)
	case "ssh.check":
		var body struct {
			Aliases []string `json:"aliases"`
		}
		if err := json.Unmarshal(req.Params, &body); err != nil {
			return fail(req.RequestID, "INVALID_REQUEST", "check 参数无效")
		}
		statuses, err := e.app.CheckAliases(body.Aliases)
		if err != nil {
			return failErr(req.RequestID, err)
		}
		return ok(req.RequestID, statuses)
	case "ssh.trustHost":
		var body struct {
			Alias       string `json:"alias"`
			Fingerprint string `json:"fingerprint"`
		}
		if err := json.Unmarshal(req.Params, &body); err != nil {
			return fail(req.RequestID, "INVALID_REQUEST", "trustHost 参数无效")
		}
		status, err := e.app.TrustHost(body.Alias, body.Fingerprint)
		if err != nil {
			return failErr(req.RequestID, err)
		}
		return ok(req.RequestID, status)
	case "ssh.installKey":
		var body struct {
			Alias    string `json:"alias"`
			Password string `json:"password"`
		}
		if err := json.Unmarshal(req.Params, &body); err != nil {
			return fail(req.RequestID, "INVALID_REQUEST", "installKey 参数无效")
		}
		status, err := e.app.InstallKey(body.Alias, body.Password)
		if err != nil {
			return failErr(req.RequestID, err)
		}
		return ok(req.RequestID, status)
	case "logs.startDownload":
		return e.startDownload(req)
	case "logs.cancelDownload", "build.cancel":
		return e.cancelDownload(req)
	case "devices.list":
		return e.devicesList(req)
	case "devices.save":
		return e.devicesSave(req)
	case "devices.check":
		return e.devicesCheck(req)
	case "devices.trust":
		return e.devicesTrust(req)
	case "devices.installKey":
		return e.devicesInstallKey(req)
	case "devices.lookupTrust":
		return e.devicesLookupTrust(req)
	case "devices.forget":
		return e.devicesForget(req)
	case "profiles.list":
		return e.profilesList(req)
	case "profiles.read":
		return e.profilesRead(req)
	case "profiles.import":
		return e.profilesImport(req)
	case "profiles.save":
		return e.profilesSave(req)
	case "profiles.delete":
		return e.profilesDelete(req)
	case "build.start":
		return e.startBuild(req)
	case "canvas.render":
		return e.canvasRender(req)
	case "dhcp.interfaces":
		return e.dhcpInterfaces(req)
	case "dhcp.start":
		return e.dhcpStart(req)
	case "dhcp.status":
		return e.dhcpStatus(req)
	case "dhcp.cancel":
		return e.dhcpCancel(req)
	case "sync.start", "deploy.start", "deploy.rollback":
		return fail(req.RequestID, "UNIMPLEMENTED", "该功能将在后续版本接入 Go 后端")
	default:
		return fail(req.RequestID, "UNIMPLEMENTED", "当前后端没有该接口")
	}
}

func (e *Engine) PollEvents(maxEvents int) string {
	if maxEvents < 1 {
		maxEvents = 1
	}
	if maxEvents > maxPollEvents {
		maxEvents = maxPollEvents
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	n := maxEvents
	if n > len(e.events) {
		n = len(e.events)
	}
	batch := append([]Event(nil), e.events[:n]...)
	e.events = e.events[n:]
	if len(e.events) == 0 {
		e.overflowWarned = false
	}
	raw, err := json.Marshal(map[string]any{
		"events":  batch,
		"hasMore": len(e.events) > 0,
	})
	if err != nil {
		return `{"events":[],"hasMore":false}`
	}
	return string(raw)
}

func (e *Engine) configLoad(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "config.load 参数无效")
	}
	view, err := e.app.Reload(strings.TrimSpace(body.Path))
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"path": view.Path, "config": view.Config, "view": view})
}

func (e *Engine) configOpen(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "config.open 参数无效")
	}
	view, err := e.app.Open(body.Name)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"path": view.Path, "config": view.Config, "view": view})
}

func (e *Engine) configRename(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Name   string `json:"name"`
		Prefix string `json:"prefix"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置文件名参数无效")
	}
	view, name, err := e.app.RenameConfig(body.Name, body.Prefix)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"name": name, "view": view})
}

func (e *Engine) configNamed(req Request, fn func(string) (legacy.ViewState, error)) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置文件名参数无效")
	}
	view, err := fn(body.Name)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"path": view.Path, "config": view.Config, "view": view})
}

func (e *Engine) configSave(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Config config.Config `json:"config"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "config.save 参数无效")
	}
	view, err := e.app.Save(body.Config)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"path": view.Path, "config": view.Config, "view": view})
}

func (e *Engine) configImport(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "config.import 参数无效")
	}
	view, err := e.app.ImportFile(body.Path)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"path": view.Path, "config": view.Config, "view": view})
}

// configTemplate supplies defaults without creating files or changing selection.
func (e *Engine) configTemplate(req Request) Response {
	var body struct {
		Role string `json:"role"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置类型参数无效")
	}
	switch body.Role {
	case config.RoleLogger:
		cfg := config.Template()
		if err := cfg.Prepare(); err != nil {
			return failErr(req.RequestID, err)
		}
		return ok(req.RequestID, map[string]any{"config": cfg})
	case config.RoleBuild:
		return ok(req.RequestID, map[string]any{"profile": config.BuildTemplate()})
	case config.RoleSync, config.RoleDHCP:
		return ok(req.RequestID, map[string]any{"profile": map[string]any{}})
	default:
		return fail(req.RequestID, "INVALID_REQUEST", "配置类型无效")
	}
}

func (e *Engine) configCreate(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Name    string          `json:"name"`
		Prefix  string          `json:"prefix"`
		Role    string          `json:"role"`
		Config  *config.Config  `json:"config"`
		Profile json.RawMessage `json:"profile"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置文件名参数无效")
	}
	if body.Config != nil || len(body.Profile) > 0 {
		role := strings.TrimSpace(body.Role)
		if role == "" {
			role = config.RoleLogger
		}
		raw := body.Profile
		if role == config.RoleLogger {
			if body.Config == nil {
				return fail(req.RequestID, "INVALID_REQUEST", "缺少日志配置内容")
			}
			raw, _ = json.Marshal(body.Config)
		}
		name, err := e.app.CreateConfigured(body.Prefix, role, raw)
		if err != nil {
			return failErr(req.RequestID, err)
		}
		var view legacy.ViewState
		if role == config.RoleLogger {
			view, err = e.app.Open(name)
		} else {
			view, err = e.app.Load()
		}
		if err != nil {
			return failErr(req.RequestID, err)
		}
		return ok(req.RequestID, map[string]any{"name": name, "view": view})
	}
	name := strings.TrimSpace(body.Name)
	if strings.TrimSpace(body.Prefix) != "" || strings.TrimSpace(body.Role) != "" {
		role := strings.TrimSpace(body.Role)
		if role == "" {
			role = config.RoleLogger
		}
		if role != config.RoleLogger {
			name, err := e.app.CreateEntry(body.Prefix, role)
			if err != nil {
				return failErr(req.RequestID, err)
			}
			view, err := e.app.Load()
			if err != nil {
				return failErr(req.RequestID, err)
			}
			return ok(req.RequestID, map[string]any{"name": name, "view": view})
		}
		composed, err := config.ComposeConfigName(body.Prefix, role)
		if err != nil {
			return failErr(req.RequestID, err)
		}
		name = composed
	}
	view, err := e.app.Create(name)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"name": name, "path": view.Path, "config": view.Config, "view": view})
}

func (e *Engine) devicesList(req Request) Response {
	devices, err := e.app.ListDevices()
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"devices": devices})
}

func (e *Engine) devicesSave(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Devices []config.Device `json:"devices"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "设备参数无效")
	}
	if err := e.app.SaveDevices(body.Devices); err != nil {
		return failErr(req.RequestID, err)
	}
	devices, err := e.app.ListDevices()
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"devices": devices})
}

func (e *Engine) devicesCheck(req Request) Response {
	var body struct {
		IDs  []string `json:"ids"`
		Wait *bool    `json:"wait"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "设备参数无效")
	}
	if body.Wait != nil && !*body.Wait {
		// Startup checks run in the background; each result arrives as an ssh.status event.
		if err := e.app.ValidateDeviceIDs(body.IDs); err != nil {
			return failErr(req.RequestID, err)
		}
		go func() { _, _ = e.app.CheckDevices(body.IDs) }()
		return ok(req.RequestID, []remote.Status{})
	}
	statuses, err := e.app.CheckDevices(body.IDs)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, statuses)
}

func (e *Engine) devicesTrust(req Request) Response {
	var body struct {
		ID          string `json:"id"`
		Fingerprint string `json:"fingerprint"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "授信参数无效")
	}
	status, err := e.app.TrustDevice(body.ID, body.Fingerprint)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, status)
}

func (e *Engine) devicesLookupTrust(req Request) Response {
	var body struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "设备参数无效")
	}
	trust, err := e.app.LookupDeviceTrust(body.ID)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, trust)
}

func (e *Engine) devicesForget(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		ID   string `json:"id"`
		Mode string `json:"mode"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "清除指纹参数无效")
	}
	result, err := e.app.ForgetDevice(body.ID, body.Mode)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, result)
}

func (e *Engine) devicesInstallKey(req Request) Response {
	var body struct {
		ID       string `json:"id"`
		Password string `json:"password"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "安装公钥参数无效")
	}
	status, err := e.app.InstallDeviceKey(body.ID, body.Password)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, status)
}

func (e *Engine) profilesList(req Request) Response {
	var body struct {
		Role string `json:"role"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置类型无效")
	}
	names, err := e.app.ListProfiles(body.Role)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"names": names})
}

func (e *Engine) profilesRead(req Request) Response {
	var body struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置文件名参数无效")
	}
	profile, err := e.app.ReadProfile(body.Name)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{
		"name":    body.Name,
		"prefix":  config.ConfigPrefix(body.Name),
		"role":    config.ConfigRole(body.Name),
		"profile": profile,
	})
}

func (e *Engine) profilesImport(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Path string `json:"path"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "profiles.import 参数无效")
	}
	name, err := e.app.ImportProfile(body.Path)
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"name": name, "prefix": config.ConfigPrefix(name), "role": config.ConfigRole(name)})
}

func (e *Engine) profilesSave(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Name    string          `json:"name"`
		Prefix  string          `json:"prefix"`
		Role    string          `json:"role"`
		Profile json.RawMessage `json:"profile"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置内容无效")
	}
	var name string
	var err error
	if body.Name != "" {
		name, err = e.app.SaveProfileNamed(body.Name, body.Profile)
	} else {
		name, err = e.app.SaveProfile(body.Prefix, body.Role, body.Profile)
	}
	if err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"name": name, "prefix": config.ConfigPrefix(name), "role": config.ConfigRole(name)})
}

func (e *Engine) profilesDelete(req Request) Response {
	if busy := e.busyConfig(req.RequestID); busy != nil {
		return *busy
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "配置文件名参数无效")
	}
	if err := e.app.DeleteProfile(body.Name); err != nil {
		return failErr(req.RequestID, err)
	}
	return ok(req.RequestID, map[string]any{"name": body.Name})
}

func (e *Engine) startBuild(req Request) Response {
	var build legacy.BuildRequest
	if err := json.Unmarshal(req.Params, &build); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "编译参数无效")
	}
	e.mu.Lock()
	if e.taskRunning {
		e.mu.Unlock()
		return fail(req.RequestID, "TASK_BUSY", "已有任务在运行")
	}
	taskID := newID()
	e.taskRunning = true
	e.activeTaskID = taskID
	e.savedCount = 0
	e.failedCount = 0
	e.nodeProgress = map[string]nodeCollectProgress{}
	e.nodeExpected = map[string]int{}
	e.terminalSent = false
	e.mu.Unlock()
	go e.runBuild(taskID, build)
	return ok(req.RequestID, map[string]any{"taskId": taskID})
}

func (e *Engine) runBuild(taskID string, build legacy.BuildRequest) {
	defer func() {
		if rec := recover(); rec != nil {
			e.finishTask(taskID, "failed", "后端内部错误", 0, 0)
		}
	}()
	err := e.app.Build(build)
	status := "succeeded"
	message := legacy.ResultText(build, false)
	if errors.Is(err, context.Canceled) || (err != nil && strings.Contains(err.Error(), "context canceled")) {
		status = "cancelled"
		message = legacy.ResultText(build, true)
	} else if err != nil {
		status = "failed"
		message = sanitize(err.Error())
	}
	e.mu.Lock()
	saved := e.savedCount
	failed := e.failedCount
	e.mu.Unlock()
	e.finishTask(taskID, status, message, saved, failed)
}

func (e *Engine) startDownload(req Request) Response {
	var download legacy.DownloadRequest
	if err := json.Unmarshal(req.Params, &download); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "下载参数无效")
	}
	e.mu.Lock()
	if e.taskRunning {
		e.mu.Unlock()
		return fail(req.RequestID, "TASK_BUSY", "已有日志采集任务在运行")
	}
	taskID := newID()
	e.taskRunning = true
	e.activeTaskID = taskID
	e.savedCount = 0
	e.failedCount = 0
	e.nodeProgress = map[string]nodeCollectProgress{}
	e.nodeExpected = map[string]int{}
	for _, pick := range download.Picks {
		if len(pick.Types) > 0 {
			e.nodeExpected[pick.Alias] = len(pick.Types)
		}
	}
	e.terminalSent = false
	e.mu.Unlock()
	go e.runDownload(taskID, download)
	return ok(req.RequestID, map[string]any{"taskId": taskID})
}

func (e *Engine) runDownload(taskID string, download legacy.DownloadRequest) {
	defer func() {
		if rec := recover(); rec != nil {
			e.finishTask(taskID, "failed", "后端内部错误", 0, 0)
		}
	}()
	err := e.app.Download(download)
	status := "succeeded"
	message := "任务完成"
	if errors.Is(err, context.Canceled) || (err != nil && strings.Contains(err.Error(), "context canceled")) {
		status = "cancelled"
		message = "下载已取消，未完成的文件不会保留"
	} else if err != nil {
		status = "failed"
		message = sanitize(err.Error())
	}
	e.mu.Lock()
	saved := e.savedCount
	failed := e.failedCount
	e.mu.Unlock()
	e.finishTask(taskID, status, message, saved, failed)
}

func (e *Engine) finishTask(taskID, status, message string, saved, failed int) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.terminalSent || e.activeTaskID != taskID {
		e.taskRunning = false
		return
	}
	e.terminalSent = true
	e.taskRunning = false
	e.enqueueLocked(Event{
		TaskID: taskID,
		Type:   "log.terminal",
		Payload: map[string]any{
			"taskId":      taskID,
			"status":      status,
			"savedCount":  saved,
			"failedCount": failed,
			"message":     message,
		},
	})
	e.activeTaskID = ""
}

func (e *Engine) cancelDownload(req Request) Response {
	var body struct {
		TaskID string `json:"taskId"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "取消参数无效")
	}
	e.mu.Lock()
	running := e.taskRunning && e.activeTaskID == body.TaskID
	e.mu.Unlock()
	if !running {
		return ok(req.RequestID, map[string]any{"accepted": false})
	}
	accepted := e.app.CancelDownload()
	return ok(req.RequestID, map[string]any{"accepted": accepted})
}

func (e *Engine) onLegacyEvent(kind string, payload any) {
	e.mu.Lock()
	defer e.mu.Unlock()
	taskID := e.activeTaskID
	switch kind {
	case "progress":
		raw, err := json.Marshal(payload)
		if err != nil {
			return
		}
		var body map[string]any
		if err := json.Unmarshal(raw, &body); err != nil {
			return
		}
		e.noteProgress(body)
		e.enqueueLocked(Event{TaskID: taskID, Type: "log.progress", Payload: body})
	case "ssh":
		raw, err := json.Marshal(payload)
		if err != nil {
			return
		}
		var body map[string]any
		if err := json.Unmarshal(raw, &body); err != nil {
			return
		}
		e.enqueueLocked(Event{TaskID: taskID, Type: "ssh.status", Payload: body})
	default:
		e.enqueueLocked(Event{TaskID: taskID, Type: "bridge.warning", Payload: map[string]any{"message": "收到未识别事件"}})
	}
}

func (e *Engine) noteProgress(body map[string]any) {
	if e.nodeProgress == nil {
		e.nodeProgress = map[string]nodeCollectProgress{}
	}
	if e.nodeExpected == nil {
		e.nodeExpected = map[string]int{}
	}
	alias, _ := body["node"].(string)
	kind, _ := body["kind"].(string)
	message, _ := body["message"].(string)
	if alias != "" {
		progress := e.nodeProgress[alias]
		switch kind {
		case "saved":
			e.savedCount++
			progress.saved++
			progress.done++
		case "error":
			if strings.Contains(message, "SSH 连接失败") {
				expected := e.nodeExpected[alias]
				if expected < 1 {
					expected = 1
				}
				e.savedCount -= progress.saved
				e.failedCount -= progress.failed
				if e.savedCount < 0 {
					e.savedCount = 0
				}
				if e.failedCount < 0 {
					e.failedCount = 0
				}
				progress.saved = 0
				progress.failed = expected
				progress.done = expected
				progress.blocked = true
				e.failedCount += expected
			} else {
				progress.failed++
				progress.done++
				e.failedCount++
			}
		case "info":
			if strings.Contains(message, "没有日志") {
				progress.done++
			}
		}
		e.nodeProgress[alias] = progress
		body["nodeSaved"] = progress.saved
		body["nodeFailed"] = progress.failed
		body["nodeDone"] = progress.done
		body["nodeExpected"] = e.nodeExpected[alias]
		body["nodeBlocked"] = progress.blocked
	}
	body["savedCount"] = e.savedCount
	body["failedCount"] = e.failedCount
}

// formatEventTime is the clock shown in the execution log: local time, no ISO T.
func formatEventTime(now time.Time) string {
	return now.Format("2006-01-02 15:04:05")
}

func (e *Engine) enqueueLocked(ev Event) {
	ev.EventID = e.nextEventID + 1
	e.nextEventID = ev.EventID
	ev.Timestamp = formatEventTime(time.Now())
	if ev.Payload == nil {
		ev.Payload = map[string]any{}
	}
	if !isCritical(ev) && !streamEvent(ev) && len(e.events) > 0 {
		last := e.events[len(e.events)-1]
		if !isCritical(last) && !streamEvent(last) && last.Type == ev.Type && last.TaskID == ev.TaskID && sameNode(last, ev) {
			ev.EventID = last.EventID
			e.nextEventID = last.EventID
			e.events[len(e.events)-1] = ev
			return
		}
	}
	e.events = append(e.events, ev)
	for len(e.events) > maxQueue {
		if !e.dropOldestNonCritical() {
			e.events = e.events[1:]
		}
		e.warnOverflowLocked()
	}
}

func (e *Engine) dropOldestNonCritical() bool {
	for i, ev := range e.events {
		if !isCritical(ev) {
			e.events = append(e.events[:i], e.events[i+1:]...)
			return true
		}
	}
	return false
}

func (e *Engine) warnOverflowLocked() {
	if e.overflowWarned {
		return
	}
	e.overflowWarned = true
	warning := Event{
		EventID:   e.nextEventID + 1,
		TaskID:    e.activeTaskID,
		Type:      "bridge.warning",
		Timestamp: formatEventTime(time.Now()),
		Payload:   map[string]any{"message": "事件队列已满，已丢弃部分普通进度，终态和错误仍保留"},
	}
	e.nextEventID = warning.EventID
	e.events = append(e.events, warning)
	if len(e.events) > maxQueue {
		_ = e.dropOldestNonCritical()
	}
}

func isCritical(ev Event) bool {
	switch ev.Type {
	case "log.terminal", "ssh.status", "bridge.warning":
		return true
	case "log.progress":
		kind, _ := ev.Payload["kind"].(string)
		switch kind {
		case "error", "cancelled", "done", "saved":
			return true
		}
	}
	return false
}

func sameNode(a, b Event) bool {
	return fmt.Sprint(a.Payload["node"]) == fmt.Sprint(b.Payload["node"]) && fmt.Sprint(a.Payload["file"]) == fmt.Sprint(b.Payload["file"])
}

func streamEvent(ev Event) bool {
	stream, _ := ev.Payload["stream"].(bool)
	return stream
}

func (e *Engine) readyData(view legacy.ViewState) map[string]any {
	return map[string]any{
		"execDir":      e.execDir,
		"configName":   e.configName,
		"sshDataDir":   e.sshDataDir,
		"view":         view,
		"capabilities": e.capabilities(),
	}
}

func (e *Engine) canvasRender(req Request) Response {
	var body struct {
		Source string `json:"source"`
		Theme  string `json:"theme"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "canvas 参数无效")
	}
	result, err := canvas.Render(body.Source, body.Theme)
	if err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", err.Error())
	}
	return ok(req.RequestID, result)
}

func (e *Engine) capabilities() map[string]any {
	return map[string]any{
		"abiVersion":     ABIVersion,
		"backendVersion": backendVersion,
		"execDir":        e.execDir,
		"sshDataDir":     e.sshDataDir,
		"features": map[string]bool{
			"logCollection":          true,
			"sshBootstrap":           true,
			"configWrite":            true,
			"configProfiles":         true,
			"remoteDirectoryBrowser": false,
			"fileSync":               false,
			"buildDeploy":            true,
			"canvasRender":           true,
			"dhcpSimulation":         true,
		},
	}
}

func (e *Engine) busyConfig(id string) *Response {
	e.mu.Lock()
	running := e.taskRunning
	e.mu.Unlock()
	if !running {
		return nil
	}
	resp := fail(id, "CONFIG_BUSY", "采集进行中，不能修改配置")
	return &resp
}

func classify(err error) (string, string) {
	if err == nil {
		return "BACKEND_ERROR", "未知错误"
	}
	if errors.Is(err, context.Canceled) {
		return "TASK_CANCELLED", "下载已取消"
	}
	msg := sanitize(err.Error())
	switch {
	case strings.Contains(msg, "下载过程中不能修改配置"):
		return "CONFIG_BUSY", msg
	case strings.Contains(msg, "已有下载任务在运行"), strings.Contains(msg, "已有任务在运行"):
		return "TASK_BUSY", msg
	case strings.Contains(msg, "UNTRUSTED_HOST") || strings.Contains(msg, "请核对服务器指纹") || strings.Contains(msg, "没有匹配的待确认主机指纹"):
		return "SSH_UNTRUSTED", msg
	case strings.Contains(msg, "主机密钥"):
		return "SSH_HOST_KEY_CHANGED", msg
	case strings.Contains(msg, "请输入 root 密码") || strings.Contains(msg, "密钥尚未安装") || strings.Contains(msg, "unable to authenticate"):
		return "SSH_AUTH_REQUIRED", msg
	case strings.Contains(msg, "解析 YAML") || strings.Contains(msg, "至少需要一个节点") || strings.Contains(msg, "配置文件"):
		return "CONFIG_INVALID", msg
	case strings.Contains(msg, "时间格式") || strings.Contains(msg, "请选择") || strings.Contains(msg, "请填写") || strings.Contains(msg, "不能为空") || strings.Contains(msg, "开始时间不能晚于结束时间"):
		return "INVALID_REQUEST", msg
	default:
		return "BACKEND_ERROR", msg
	}
}

func sanitize(msg string) string {
	msg = strings.ReplaceAll(msg, "\n", " ")
	if len(msg) > 500 {
		msg = msg[:500]
	}
	return msg
}

func ok(id string, data any) Response {
	return Response{RequestID: id, OK: true, Data: data, Error: nil}
}

func failErr(id string, err error) Response {
	code, message := classify(err)
	return fail(id, code, message)
}

func fail(id, code, message string) Response {
	if id == "" {
		id = newID()
	}
	return Response{RequestID: id, OK: false, Data: nil, Error: &APIError{Code: code, Message: message}}
}

func guard(fn func() Response) (resp Response) {
	defer func() {
		if rec := recover(); rec != nil {
			resp = fail("", "BACKEND_ERROR", "后端内部错误")
		}
	}()
	return fn()
}

func marshal(resp Response) string {
	raw, err := json.Marshal(resp)
	if err != nil {
		raw, _ = json.Marshal(fail(resp.RequestID, "BACKEND_ERROR", "响应编码失败"))
	}
	return string(raw)
}

func newID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("id-%d", time.Now().UnixNano())
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}
