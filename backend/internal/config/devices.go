package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

const deviceHeader = "# 全局设备。日志采集、编译服务器和发布服务器都引用这里的 id。不要写入密码。\n"

var deviceIDPattern = regexp.MustCompile(`^[\p{L}0-9][\p{L}0-9._:-]{0,63}$`)
var deviceHostPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,253}$`)

// Device is one SSH endpoint shared by logger, builder and publish configs.
// Fingerprint is the host key the operator already accepted. The private key stays in the SSH directory.
type Device struct {
	ID          string `yaml:"id" json:"id"`
	Host        string `yaml:"host" json:"host"`
	Port        int    `yaml:"port" json:"port"`
	User        string `yaml:"user" json:"user"`
	Fingerprint string `yaml:"fingerprint,omitempty" json:"fingerprint,omitempty"`
}

type deviceFile struct {
	Devices []Device `yaml:"devices" json:"devices"`
}

func ReadDevices(dir string) ([]Device, error) {
	data, err := os.ReadFile(filepath.Join(dir, DeviceCatalogFile))
	if errors.Is(err, os.ErrNotExist) {
		return []Device{}, nil
	}
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(string(data)) == "" {
		return []Device{}, nil
	}
	var file deviceFile
	decoder := yaml.NewDecoder(strings.NewReader(string(data)))
	decoder.KnownFields(true)
	if err := decoder.Decode(&file); err != nil {
		return nil, fmt.Errorf("解析设备配置: %w", err)
	}
	if file.Devices == nil {
		file.Devices = []Device{}
	}
	if err := ValidateDevices(file.Devices); err != nil {
		return nil, err
	}
	return file.Devices, nil
}

func WriteDevices(dir string, devices []Device) error {
	if devices == nil {
		devices = []Device{}
	}
	if err := ValidateDevices(devices); err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	data, err := yaml.Marshal(deviceFile{Devices: devices})
	if err != nil {
		return err
	}
	target := filepath.Join(dir, DeviceCatalogFile)
	tmp, err := os.CreateTemp(dir, ".tmp-devices-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	ok := false
	defer func() {
		if !ok {
			_ = os.Remove(tmpName)
		}
	}()
	if err := tmp.Chmod(0600); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(append([]byte(deviceHeader), data...)); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, target); err != nil {
		return err
	}
	ok = true
	return nil
}

func ValidateDevices(devices []Device) error {
	seen := map[string]bool{}
	for i := range devices {
		item := &devices[i]
		item.ID = strings.TrimSpace(item.ID)
		item.Host = strings.TrimSpace(item.Host)
		item.User = strings.TrimSpace(item.User)
		item.Fingerprint = strings.TrimSpace(item.Fingerprint)
		if !deviceIDPattern.MatchString(item.ID) || strings.Contains(item.ID, "..") {
			return fmt.Errorf("设备 %d: 设备名称无效", i+1)
		}
		if seen[item.ID] {
			return fmt.Errorf("设备名称 %s 重复", item.ID)
		}
		seen[item.ID] = true
		if !deviceHostPattern.MatchString(item.Host) || strings.Contains(item.Host, "..") {
			return fmt.Errorf("设备 %s: 主机地址无效", item.ID)
		}
		if item.Port == 0 {
			item.Port = 22
		}
		if item.Port < 1 || item.Port > 65535 {
			return fmt.Errorf("设备 %s: SSH 端口无效", item.ID)
		}
		if item.User == "" {
			item.User = "root"
		}
		if item.User != "root" {
			return fmt.Errorf("设备 %s: 目前仅支持 root 用户", item.ID)
		}
		if strings.ContainsAny(item.Fingerprint, "\r\n") {
			return fmt.Errorf("设备 %s: 指纹无效", item.ID)
		}
	}
	return nil
}

func FindDevice(devices []Device, id string) (Device, bool) {
	id = strings.TrimSpace(id)
	for _, item := range devices {
		if item.ID == id {
			return item, true
		}
	}
	return Device{}, false
}

// ApplyDevices copies host, port and user from the global catalog onto nodes that reference a device.
// Nodes without a device id keep the host stored in their own file.
func ApplyDevices(cfg *Config, devices []Device) error {
	if cfg == nil {
		return errors.New("配置为空")
	}
	for i := range cfg.Nodes {
		id := strings.TrimSpace(cfg.Nodes[i].Device)
		if id == "" {
			continue
		}
		item, ok := FindDevice(devices, id)
		if !ok {
			alias := firstNonEmpty(cfg.Nodes[i].Alias, fmt.Sprintf("%d", i+1))
			return fmt.Errorf("节点 %s 引用了不存在的设备 %s", alias, id)
		}
		cfg.Nodes[i].Device = item.ID
		cfg.Nodes[i].Host = item.Host
		cfg.Nodes[i].Port = item.Port
		cfg.Nodes[i].User = item.User
	}
	return nil
}

func (d Device) Node() Node {
	return Node{Alias: d.ID, Host: d.Host, Port: d.Port, User: d.User, Timezone: "Local"}
}
