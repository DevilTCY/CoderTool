package legacy

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/crypto/ssh"
	"gopkg.in/yaml.v3"
	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
)

func (a *App) applyDevices(cfg *config.Config) error {
	devices, err := config.ReadDevices(a.execDir)
	if err != nil {
		return err
	}
	return config.ApplyDevices(cfg, devices)
}

func (a *App) ListDevices() ([]config.Device, error) {
	return config.ReadDevices(a.execDir)
}

func (a *App) SaveDevices(devices []config.Device) error {
	if err := a.ensureIdle(); err != nil {
		return err
	}
	return config.WriteDevices(a.execDir, devices)
}

func (a *App) deviceNode(id string) (config.Node, config.Device, error) {
	devices, err := config.ReadDevices(a.execDir)
	if err != nil {
		return config.Node{}, config.Device{}, err
	}
	item, ok := config.FindDevice(devices, id)
	if !ok {
		return config.Node{}, config.Device{}, fmt.Errorf("找不到设备 %s", id)
	}
	return item.Node(), item, nil
}

// ConnectDevice opens an SSH client to a registered device with the existing trust rules.
func (a *App) ConnectDevice(id string) (*ssh.Client, error) {
	node, _, err := a.deviceNode(id)
	if err != nil {
		return nil, err
	}
	return a.ssh.Connect(node)
}

// ValidateDeviceIDs reports whether every id names one known device, without probing it.
func (a *App) ValidateDeviceIDs(ids []string) error {
	if len(ids) == 0 {
		return errors.New("请选择设备")
	}
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			return errors.New("请选择设备")
		}
		seen[id] = true
		if _, _, err := a.deviceNode(id); err != nil {
			return err
		}
	}
	return nil
}

func (a *App) CheckDevices(ids []string) ([]remote.Status, error) {
	if err := a.ValidateDeviceIDs(ids); err != nil {
		return nil, err
	}
	statuses := make([]remote.Status, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		node, _, err := a.deviceNode(id)
		if err != nil {
			return nil, err
		}
		status := a.ssh.Probe(node)
		statuses = append(statuses, status)
		a.publish("ssh", status)
	}
	return statuses, nil
}

func (a *App) TrustDevice(id, fingerprint string) (remote.Status, error) {
	node, _, err := a.deviceNode(id)
	if err != nil {
		return remote.Status{}, err
	}
	if err := a.ssh.TrustHost(node, fingerprint); err != nil {
		return remote.Status{}, err
	}
	_ = a.rememberFingerprint(node.Alias, fingerprint)
	status := a.ssh.Probe(node)
	a.publish("ssh", status)
	return status, nil
}

func (a *App) InstallDeviceKey(id, password string) (remote.Status, error) {
	node, _, err := a.deviceNode(id)
	if err != nil {
		return remote.Status{}, err
	}
	status := a.ssh.Probe(node)
	if status.State == "untrusted" {
		return status, errors.New("请先核对并信任该设备的 SSH 主机指纹")
	}
	if status.State == "error" {
		return status, errors.New(status.Message)
	}
	if err := a.ssh.InstallKey(node, password); err != nil {
		return remote.Status{}, err
	}
	status = a.ssh.Probe(node)
	a.publish("ssh", status)
	return status, nil
}

// DeviceTrust is the operator's recorded fingerprint plus the known_hosts line for one device.
type DeviceTrust struct {
	ID       string           `json:"id"`
	Host     string           `json:"host"`
	Port     int              `json:"port"`
	User     string           `json:"user"`
	Recorded string           `json:"recorded"`
	Known    remote.HostTrust `json:"known"`
}

// ForgetResult reports what a clear actually changed. Hashed known_hosts entries are never removed.
type ForgetResult struct {
	ID            string `json:"id"`
	Mode          string `json:"mode"`
	RemovedLine   bool   `json:"removedLine"`
	ClearedRecord bool   `json:"clearedRecord"`
	HashedEntries int    `json:"hashedEntries"`
	Path          string `json:"path"`
}

func (a *App) LookupDeviceTrust(id string) (DeviceTrust, error) {
	node, device, err := a.deviceNode(strings.TrimSpace(id))
	if err != nil {
		return DeviceTrust{}, err
	}
	known, err := a.ssh.LookupKnownHost(node)
	if err != nil {
		return DeviceTrust{}, err
	}
	return DeviceTrust{ID: device.ID, Host: device.Host, Port: device.Port, User: device.User, Recorded: device.Fingerprint, Known: known}, nil
}

func (a *App) ForgetDevice(id, mode string) (ForgetResult, error) {
	if err := a.ensureIdle(); err != nil {
		return ForgetResult{}, err
	}
	node, device, err := a.deviceNode(strings.TrimSpace(id))
	if err != nil {
		return ForgetResult{}, err
	}
	before, err := a.ssh.LookupKnownHost(node)
	if err != nil {
		return ForgetResult{}, err
	}
	result := ForgetResult{ID: device.ID, Mode: mode, Path: before.Path, HashedEntries: before.HashedEntries}
	switch mode {
	case "trust":
		if before.Line == "" {
			if before.HashedEntries > 0 {
				return result, errors.New("known_hosts 里只有哈希记录，无法确认是不是这台主机，没有删除任何内容。")
			}
			return result, errors.New("known_hosts 里没有这台主机，没有删除任何内容。")
		}
		removed, err := a.ssh.ForgetKnownHost(node)
		if err != nil {
			return result, err
		}
		if !removed {
			return result, errors.New("known_hosts 里没有删掉这台主机，设备清单未改动。")
		}
		result.RemovedLine = true
		cleared, err := a.clearRecordedFingerprint(device.ID)
		if err != nil {
			return result, fmt.Errorf("known_hosts 里的主机行已删除，但设备清单没有写成功：%w", err)
		}
		result.ClearedRecord = cleared
	case "record":
		if before.Line != "" {
			return result, errors.New("known_hosts 仍有这条主机，不能只清设备清单。")
		}
		if strings.TrimSpace(device.Fingerprint) == "" {
			return result, errors.New("设备清单里没有已记录的指纹。")
		}
		cleared, err := a.clearRecordedFingerprint(device.ID)
		if err != nil {
			return result, err
		}
		result.ClearedRecord = cleared
	default:
		return result, errors.New("清除方式无效")
	}
	return result, nil
}

func (a *App) clearRecordedFingerprint(id string) (bool, error) {
	devices, err := config.ReadDevices(a.execDir)
	if err != nil {
		return false, err
	}
	found := false
	cleared := false
	for i := range devices {
		if devices[i].ID != id {
			continue
		}
		found = true
		if strings.TrimSpace(devices[i].Fingerprint) != "" {
			devices[i].Fingerprint = ""
			cleared = true
		}
	}
	if !found {
		return false, fmt.Errorf("找不到设备 %s", id)
	}
	if !cleared {
		return false, nil
	}
	if err := config.WriteDevices(a.execDir, devices); err != nil {
		return false, err
	}
	return true, nil
}

func (a *App) rememberFingerprint(id, fingerprint string) error {
	fingerprint = strings.TrimSpace(fingerprint)
	if fingerprint == "" {
		return nil
	}
	devices, err := config.ReadDevices(a.execDir)
	if err != nil {
		return err
	}
	found := false
	for i := range devices {
		if devices[i].ID == id {
			devices[i].Fingerprint = fingerprint
			found = true
		}
	}
	if !found {
		return nil
	}
	return config.WriteDevices(a.execDir, devices)
}

func (a *App) ListProfiles(role string) ([]string, error) {
	names, err := config.ListConfigFiles(a.execDir)
	if err != nil {
		return nil, err
	}
	kept := make([]string, 0)
	for _, name := range names {
		switch role {
		case config.RoleBuilder:
			if config.IsBuilderName(name) {
				kept = append(kept, name)
			}
		case config.RoleServer:
			if config.IsServerName(name) {
				if config.IsBuildName(name) {
					cfg, err := config.LoadBuild(filepath.Join(a.execDir, name))
					if err != nil {
						return nil, err
					}
					if !cfg.Server.Configured() {
						continue
					}
				}
				kept = append(kept, name)
			}
		default:
			return nil, errors.New("配置类型无效")
		}
	}
	return kept, nil
}

// ImportProfile copies a compile or publish YAML into the execution directory after validating it.
// An existing file with the same name is kept and reported.
func (a *App) ImportProfile(picked string) (string, error) {
	if err := a.ensureIdle(); err != nil {
		return "", err
	}
	picked = strings.TrimSpace(picked)
	if picked == "" {
		return "", errors.New("请选择要导入的 YAML 文件")
	}
	name := filepath.Base(picked)
	if err := config.ValidateConfigName(name); err != nil {
		return "", err
	}
	role := config.ConfigRole(name)
	if role != config.RoleBuild && role != config.RoleBuilder && role != config.RoleServer {
		return "", fmt.Errorf("%s 不是编译发布配置，文件名须以 .build.yaml、.builder.yaml 或 .server.yaml 结尾", name)
	}
	devices, err := config.ReadDevices(a.execDir)
	if err != nil {
		return "", err
	}
	validate := func(file string) error {
		switch role {
		case config.RoleBuild:
			cfg, err := config.LoadBuild(file)
			if err != nil {
				return err
			}
			if err := config.ValidateBuilder(&cfg.Builder, devices); err != nil {
				return err
			}
			if cfg.Server.Configured() {
				return config.ValidateServer(&cfg.Server, devices)
			}
			return nil
		case config.RoleBuilder:
			cfg, err := config.LoadBuilder(file)
			if err != nil {
				return err
			}
			return config.ValidateBuilder(&cfg, devices)
		default:
			cfg, err := config.LoadServer(file)
			if err != nil {
				return err
			}
			return config.ValidateServer(&cfg, devices)
		}
	}
	dest := filepath.Join(a.execDir, name)
	if filepath.Clean(picked) == filepath.Clean(dest) {
		return name, validate(dest)
	}
	if _, err := os.Stat(dest); err == nil {
		return "", fmt.Errorf("执行目录已存在 %s", name)
	}
	if err := validate(picked); err != nil {
		return "", err
	}
	data, err := os.ReadFile(picked)
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(dest, data, 0600); err != nil {
		return "", err
	}
	return name, nil
}

func (a *App) ReadProfile(name string) (any, error) {
	file, err := a.namedPath(name)
	if err != nil {
		return nil, err
	}
	switch config.ConfigRole(name) {
	case config.RoleBuild:
		return config.LoadBuild(file)
	case config.RoleBuilder:
		cfg, err := config.LoadBuilder(file)
		if err != nil {
			return nil, err
		}
		return cfg, nil
	case config.RoleServer:
		cfg, err := config.LoadServer(file)
		if err != nil {
			return nil, err
		}
		return cfg, nil
	default:
		return nil, fmt.Errorf("%s 不是编译或发布配置", name)
	}
}

func (a *App) SaveProfile(prefix, role string, raw json.RawMessage) (string, error) {
	if err := a.ensureIdle(); err != nil {
		return "", err
	}
	name, err := config.ComposeConfigName(prefix, role)
	if err != nil {
		return "", err
	}
	return a.SaveProfileNamed(name, raw)
}

// SaveProfileNamed preserves the existing filename, including legacy suffixes.
func (a *App) SaveProfileNamed(name string, raw json.RawMessage) (string, error) {
	if err := a.ensureIdle(); err != nil {
		return "", err
	}
	if _, err := a.namedPath(name); err != nil {
		return "", err
	}
	role := config.ConfigRole(name)
	devices, err := config.ReadDevices(a.execDir)
	if err != nil {
		return "", err
	}
	switch role {
	case config.RoleBuild:
		var cfg config.BuildConfig
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return "", errors.New("编译与发布配置无效")
		}
		if err := config.SaveBuild(a.execDir, name, cfg, devices); err != nil {
			return "", err
		}
	case config.RoleBuilder:
		var cfg config.BuilderConfig
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return "", errors.New("编译配置无效")
		}
		if err := config.SaveBuilder(a.execDir, name, cfg, devices); err != nil {
			return "", err
		}
	case config.RoleServer:
		var cfg config.ServerConfig
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return "", errors.New("发布配置无效")
		}
		if err := config.SaveServer(a.execDir, name, cfg, devices); err != nil {
			return "", err
		}
	default:
		return "", errors.New("配置类型无效")
	}
	return name, nil
}

func (a *App) DeleteProfile(name string) error {
	if err := a.ensureIdle(); err != nil {
		return err
	}
	role := config.ConfigRole(name)
	if role != config.RoleBuild && role != config.RoleBuilder && role != config.RoleServer {
		return errors.New("只能删除编译或发布配置")
	}
	file, err := a.namedPath(name)
	if err != nil {
		return err
	}
	if err := os.Remove(file); err != nil {
		return err
	}
	current, _ := a.snapshot()
	if current != "" && filepath.Base(current) == name {
		a.mu.Lock()
		a.confPath = ""
		a.conf = config.Config{}
		a.mu.Unlock()
	}
	return nil
}

// CreateEntry creates a local configuration draft without running a workflow.
// Log creation continues to use Create and its existing template/validation.
func (a *App) CreateEntry(prefix, role string) (string, error) {
	if err := a.ensureIdle(); err != nil {
		return "", err
	}
	name, err := config.ComposeConfigName(prefix, role)
	if err != nil {
		return "", err
	}
	var value any
	switch role {
	case config.RoleBuild:
		value = config.BuildTemplate()
	case config.RoleSync, config.RoleDHCP:
		value = map[string]any{}
	default:
		return "", errors.New("配置类型无效")
	}
	data, err := yaml.Marshal(value)
	if err != nil {
		return "", err
	}
	file, err := os.OpenFile(filepath.Join(a.execDir, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return "", err
	}
	_, writeErr := file.Write(data)
	closeErr := file.Close()
	if writeErr != nil || closeErr != nil {
		_ = os.Remove(filepath.Join(a.execDir, name))
		if writeErr != nil {
			return "", writeErr
		}
		return "", closeErr
	}
	return name, nil
}

// CreateConfigured validates an edited draft before publishing a new file.
// A same-directory staging file lets the existing writers/validators run while
// the final link atomically refuses to replace an existing configuration.
func (a *App) CreateConfigured(prefix, role string, raw json.RawMessage) (string, error) {
	if err := a.ensureIdle(); err != nil {
		return "", err
	}
	name, err := config.ComposeConfigName(prefix, role)
	if err != nil {
		return "", err
	}
	stage, err := os.MkdirTemp(a.execDir, ".config-draft-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(stage)
	switch role {
	case config.RoleLogger:
		var cfg config.Config
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return "", errors.New("日志配置无效")
		}
		if err := a.applyDevices(&cfg); err != nil {
			return "", err
		}
		if err := config.Save(stage, name, cfg); err != nil {
			return "", err
		}
	case config.RoleBuild:
		var cfg config.BuildConfig
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return "", errors.New("编译与发布配置无效")
		}
		devices, err := config.ReadDevices(a.execDir)
		if err != nil {
			return "", err
		}
		if err := config.SaveBuild(stage, name, cfg, devices); err != nil {
			return "", err
		}
	case config.RoleSync, config.RoleDHCP:
		var empty map[string]any
		if err := json.Unmarshal(raw, &empty); err != nil || empty == nil || len(empty) != 0 {
			return "", errors.New("该类型的配置格式暂未定义")
		}
		if err := os.WriteFile(filepath.Join(stage, name), []byte("{}\n"), 0600); err != nil {
			return "", err
		}
	default:
		return "", errors.New("配置类型无效")
	}
	if err := os.Link(filepath.Join(stage, name), filepath.Join(a.execDir, name)); err != nil {
		return "", fmt.Errorf("保存新配置失败（请检查同名文件）: %w", err)
	}
	return name, nil
}

// RenameConfig moves only the filename; YAML bytes and active/default references
// are preserved. Linking first refuses an existing destination on every platform.
func (a *App) RenameConfig(name, prefix string) (ViewState, string, error) {
	if err := a.ensureIdle(); err != nil {
		return ViewState{}, "", err
	}
	source, err := a.namedPath(name)
	if err != nil {
		return ViewState{}, "", err
	}
	role := config.ConfigRole(name)
	if role == config.RoleLegacy {
		role = config.RoleLogger
	}
	next, err := config.ComposeConfigName(prefix, role)
	if err != nil {
		return ViewState{}, "", err
	}
	if next == name {
		view, err := a.Load()
		return view, name, err
	}
	info, err := os.Lstat(source)
	if err != nil {
		return ViewState{}, "", err
	}
	if !info.Mode().IsRegular() {
		return ViewState{}, "", errors.New("只能重命名普通配置文件")
	}
	def, err := config.ReadDefaultName(a.execDir)
	if err != nil {
		return ViewState{}, "", err
	}
	target := filepath.Join(a.execDir, next)
	if err := os.Link(source, target); err != nil {
		return ViewState{}, "", fmt.Errorf("重命名失败（请检查同名文件）: %w", err)
	}
	if def == name {
		if err := config.WriteDefaultName(a.execDir, next); err != nil {
			_ = os.Remove(target)
			return ViewState{}, "", err
		}
	}
	if err := os.Remove(source); err != nil {
		if def == name {
			_ = config.WriteDefaultName(a.execDir, name)
		}
		_ = os.Remove(target)
		return ViewState{}, "", err
	}
	a.mu.Lock()
	if a.confPath == source {
		a.confPath = target
	}
	a.mu.Unlock()
	view, err := a.Load()
	return view, next, err
}
