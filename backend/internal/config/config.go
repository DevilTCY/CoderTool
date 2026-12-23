package config

import (
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

const (
	DefaultRemoteLogDir = "/usr/local/appdata/normal/log"
	DefaultSettingFile  = "logcollector.default"
	OutputPathFile      = "logcollector.paths"
	maxOutputPaths      = 8
	fileHeader          = "# 远端日志采集配置。不要写入明文密码；bootstrap_password_env 只能填写环境变量名。\n"
)

var SupportedLogTypes = []string{"ipplus", "ipplus_dhcp", "ipplus_dhcp_worker"}

var DefaultPatterns = []string{"*.log", "*.log.[0-9]", "*.log.*.gz"}

type Config struct {
	OutputDir    string `yaml:"output_dir,omitempty" json:"outputDir,omitempty"`
	RemoteLogDir string `yaml:"remote_log_dir,omitempty" json:"remoteLogDir"`
	Nodes        []Node `yaml:"nodes" json:"nodes"`
}

type Node struct {
	Alias                string      `yaml:"alias" json:"alias"`
	Host                 string      `yaml:"host" json:"host"`
	Port                 int         `yaml:"port" json:"port"`
	User                 string      `yaml:"user" json:"user"`
	Timezone             string      `yaml:"timezone" json:"timezone"`
	BootstrapPasswordEnv string      `yaml:"bootstrap_password_env,omitempty" json:"bootstrapPasswordEnv,omitempty"`
	RemoteLogDir         string      `yaml:"remote_log_dir,omitempty" json:"remoteLogDir,omitempty"`
	Device               string      `yaml:"device,omitempty" json:"device,omitempty"`
	Logs                 []LogSource `yaml:"logs,omitempty" json:"logs"`
}

type LogSource struct {
	Type            string   `yaml:"type" json:"type"`
	Directory       string   `yaml:"directory" json:"directory"`
	Patterns        []string `yaml:"patterns" json:"patterns"`
	TimestampRegex  string   `yaml:"timestamp_regex" json:"timestampRegex"`
	TimestampLayout string   `yaml:"timestamp_layout" json:"timestampLayout"`
	LocalName       string   `yaml:"local_name,omitempty" json:"localName,omitempty"`
}

var invalidLocalName = regexp.MustCompile(`[\x00-\x1f/\\]+`)

func DefaultPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "RemoteLogCollector", "config.yaml"), nil
}

func Load(file string) (Config, error) {
	cfg, err := DecodeFile(file)
	if err != nil {
		return cfg, err
	}
	if err := cfg.Prepare(); err != nil {
		return cfg, err
	}
	return cfg, nil
}

func DecodeFile(file string) (Config, error) {
	var cfg Config
	data, err := os.ReadFile(file)
	if err != nil {
		return cfg, err
	}
	decoder := yaml.NewDecoder(strings.NewReader(string(data)))
	decoder.KnownFields(true)
	if err := decoder.Decode(&cfg); err != nil {
		return Config{}, fmt.Errorf("解析 YAML: %w", err)
	}
	return cfg, nil
}

func (c *Config) Prepare() error {
	base, err := cleanAbsDir(firstNonEmpty(c.RemoteLogDir, DefaultRemoteLogDir))
	if err != nil {
		return fmt.Errorf("远端日志路径: %w", err)
	}
	c.RemoteLogDir = base
	for i := range c.Nodes {
		n := &c.Nodes[i]
		dir := base
		if strings.TrimSpace(n.RemoteLogDir) != "" {
			dir, err = cleanAbsDir(n.RemoteLogDir)
			if err != nil {
				return fmt.Errorf("节点 %s: %w", firstNonEmpty(n.Alias, fmt.Sprintf("%d", i+1)), err)
			}
		}
		previous := append([]LogSource(nil), n.Logs...)
		n.RemoteLogDir = dir
		logs, err := buildLogs(dir, previous)
		if err != nil {
			return fmt.Errorf("节点 %s: %w", firstNonEmpty(n.Alias, fmt.Sprintf("%d", i+1)), err)
		}
		n.Logs = logs
	}
	return c.Validate()
}

func buildLogs(dir string, previous []LogSource) ([]LogSource, error) {
	if len(previous) == 0 {
		logs := make([]LogSource, 0, len(SupportedLogTypes))
		for _, typ := range SupportedLogTypes {
			logs = append(logs, defaultLog(dir, typ))
		}
		return logs, nil
	}
	builtins := make(map[string]LogSource, len(SupportedLogTypes))
	customs := make([]LogSource, 0)
	seenCustom := make(map[string]bool)
	for _, item := range previous {
		typ := strings.TrimSpace(item.Type)
		if typ == "" {
			return nil, errors.New("日志类型名不能为空")
		}
		if IsBuiltinLogType(typ) {
			if _, ok := builtins[typ]; ok {
				return nil, fmt.Errorf("日志类型 %s 重复", typ)
			}
			source, err := normalizeBuiltin(dir, typ, item)
			if err != nil {
				return nil, err
			}
			builtins[typ] = source
			continue
		}
		if err := validateCustomTypeName(typ); err != nil {
			return nil, err
		}
		if seenCustom[typ] {
			return nil, fmt.Errorf("日志类型 %s 重复", typ)
		}
		seenCustom[typ] = true
		source, err := normalizeCustom(typ, item)
		if err != nil {
			return nil, err
		}
		customs = append(customs, source)
	}
	logs := make([]LogSource, 0, len(builtins)+len(customs))
	for _, typ := range SupportedLogTypes {
		if source, ok := builtins[typ]; ok {
			logs = append(logs, source)
		}
	}
	return append(logs, customs...), nil
}

func normalizeBuiltin(dir, typ string, item LogSource) (LogSource, error) {
	directory := strings.TrimSpace(item.Directory)
	if directory == "" || path.Clean(directory) == path.Join(dir, typ) {
		directory = dir
	}
	cleaned, err := cleanAbsDir(directory)
	if err != nil {
		return LogSource{}, fmt.Errorf("%s: %w", typ, err)
	}
	patterns := item.Patterns
	if len(patterns) == 0 {
		patterns = append([]string(nil), DefaultPatterns...)
	} else {
		patterns = append([]string(nil), patterns...)
	}
	return LogSource{
		Type:            typ,
		Directory:       cleaned,
		Patterns:        patterns,
		TimestampRegex:  item.TimestampRegex,
		TimestampLayout: item.TimestampLayout,
	}, nil
}

func normalizeCustom(typ string, item LogSource) (LogSource, error) {
	cleaned, err := cleanAbsDir(item.Directory)
	if err != nil {
		return LogSource{}, fmt.Errorf("%s: %w", typ, err)
	}
	patterns, err := cleanCustomPatterns(item.Patterns)
	if err != nil {
		return LogSource{}, fmt.Errorf("%s: %w", typ, err)
	}
	localName := strings.TrimSpace(item.LocalName)
	if err := ValidateLocalNameTemplate(localName); err != nil {
		return LogSource{}, fmt.Errorf("%s: %w", typ, err)
	}
	return LogSource{
		Type:            typ,
		Directory:       cleaned,
		Patterns:        patterns,
		TimestampRegex:  item.TimestampRegex,
		TimestampLayout: item.TimestampLayout,
		LocalName:       localName,
	}, nil
}

func cleanCustomPatterns(patterns []string) ([]string, error) {
	if len(patterns) == 0 {
		return nil, errors.New("至少需要一条匹配规则")
	}
	cleaned := make([]string, 0, len(patterns))
	for _, pattern := range patterns {
		pattern = strings.TrimSpace(pattern)
		if pattern == "" || strings.Contains(pattern, "/") || strings.Contains(pattern, ",") {
			return nil, fmt.Errorf("匹配规则无效: %s", pattern)
		}
		if _, err := filepath.Match(pattern, "example.log"); err != nil {
			return nil, fmt.Errorf("glob 无效: %w", err)
		}
		cleaned = append(cleaned, pattern)
	}
	return cleaned, nil
}

func validateCustomTypeName(typ string) error {
	if typ == "" || typ == "." || typ == ".." || strings.ContainsAny(typ, "/\\") {
		return fmt.Errorf("日志类型名无效: %s", typ)
	}
	for _, r := range typ {
		if r < 0x20 {
			return fmt.Errorf("日志类型名无效: %s", typ)
		}
	}
	return nil
}

func IsBuiltinLogType(typ string) bool {
	return IsSupportedLogType(typ)
}

func MatchPatterns(patterns []string, name string) bool {
	for _, pattern := range patterns {
		ok, err := filepath.Match(pattern, name)
		if err == nil && ok {
			return true
		}
	}
	return false
}

func ValidateLocalNameTemplate(template string) error {
	template = strings.TrimSpace(template)
	if template == "" {
		return nil
	}
	if strings.ContainsAny(template, "/\\") || strings.ContainsRune(template, '\x00') {
		return errors.New("本地文件名不能包含路径分隔符")
	}
	for i := 0; i < len(template); {
		if template[i] != '{' {
			if template[i] < 0x20 {
				return errors.New("本地文件名包含非法字符")
			}
			i++
			continue
		}
		end := strings.IndexByte(template[i:], '}')
		if end < 0 {
			return errors.New("本地文件名模板未闭合")
		}
		switch template[i+1 : i+end] {
		case "alias", "type", "name":
		default:
			return fmt.Errorf("本地文件名模板包含未知占位符 {%s}", template[i+1:i+end])
		}
		i += end + 1
	}
	return nil
}

func RenderLocalName(alias, typ, template, remoteName string) (string, error) {
	template = strings.TrimSpace(template)
	if template == "" {
		// 留空时按「节点别名+原文件名」落盘，避免不同节点的同名文件混在一起。
		template = "{alias}+{name}"
	}
	if err := ValidateLocalNameTemplate(template); err != nil {
		return "", err
	}
	var b strings.Builder
	for i := 0; i < len(template); {
		if template[i] != '{' {
			b.WriteByte(template[i])
			i++
			continue
		}
		end := strings.IndexByte(template[i:], '}')
		switch template[i+1 : i+end] {
		case "alias":
			b.WriteString(alias)
		case "type":
			b.WriteString(typ)
		case "name":
			b.WriteString(remoteName)
		}
		i += end + 1
	}
	name := invalidLocalName.ReplaceAllString(b.String(), "_")
	if name == "" || name == "." || name == ".." {
		return "", errors.New("本地文件名无效")
	}
	return name, nil
}

func defaultLog(dir, typ string) LogSource {
	patterns := make([]string, len(DefaultPatterns))
	copy(patterns, DefaultPatterns)
	return LogSource{Type: typ, Directory: dir, Patterns: patterns}
}

// MatchLogFile reports whether a file belongs to a builtin log type. Names start
// with the type and the next character is "." or "-", so ipplus does not include
// ipplus_dhcp or ipplus_dhcp_worker.
func MatchLogFile(typ, name string) bool {
	if !IsSupportedLogType(typ) {
		return false
	}
	return matchTypePrefix(typ, name, false)
}

// MatchCustomLogFile uses the same prefix rule for a custom type. A following
// digit is also accepted, so benchmark-results-ipv matches both ipv4 and ipv6 files.
func MatchCustomLogFile(typ, name string) bool {
	if IsBuiltinLogType(typ) {
		return false
	}
	return matchTypePrefix(typ, name, true)
}

func matchTypePrefix(typ, name string, allowDigit bool) bool {
	if typ == "" || name == "" || strings.Contains(name, "/") || strings.Contains(name, `\`) {
		return false
	}
	if !strings.HasPrefix(name, typ) {
		return false
	}
	if len(name) == len(typ) {
		return true
	}
	switch name[len(typ)] {
	case '.', '-':
		return true
	default:
		return allowDigit && name[len(typ)] >= '0' && name[len(typ)] <= '9'
	}
}

func IsSupportedLogType(typ string) bool {
	for _, item := range SupportedLogTypes {
		if item == typ {
			return true
		}
	}
	return false
}

func cleanAbsDir(dir string) (string, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return "", errors.New("远端日志路径不能为空")
	}
	if strings.ContainsRune(dir, '\x00') || strings.ContainsRune(dir, '\n') {
		return "", errors.New("远端日志路径包含非法字符")
	}
	cleaned := path.Clean(dir)
	if !strings.HasPrefix(cleaned, "/") {
		return "", fmt.Errorf("远端日志路径必须是绝对路径: %s", dir)
	}
	return cleaned, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func Template() Config {
	return Config{
		RemoteLogDir: DefaultRemoteLogDir,
		Nodes: []Node{{
			Alias:        "node-1",
			Host:         "192.0.2.10",
			Port:         22,
			User:         "root",
			Timezone:     "Asia/Shanghai",
			RemoteLogDir: DefaultRemoteLogDir,
		}},
	}
}

func ValidateConfigName(name string) error {
	name = strings.TrimSpace(name)
	if name == "" || name != filepath.Base(name) || strings.Contains(name, "..") {
		return errors.New("配置文件名无效")
	}
	if strings.HasPrefix(name, ".") {
		return errors.New("配置文件名不能以点开头")
	}
	switch strings.ToLower(filepath.Ext(name)) {
	case ".yaml", ".yml":
		return nil
	default:
		return errors.New("配置文件必须是 .yaml 或 .yml")
	}
}

func ListConfigFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	names := make([]string, 0)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		switch strings.ToLower(filepath.Ext(name)) {
		case ".yaml", ".yml":
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return names, nil
}

func Save(dir, name string, cfg Config) error {
	if err := ValidateConfigName(name); err != nil {
		return err
	}
	if err := cfg.Prepare(); err != nil {
		return err
	}
	data, err := yaml.Marshal(&cfg)
	if err != nil {
		return err
	}
	target := filepath.Join(dir, name)
	tmp, err := os.CreateTemp(dir, ".tmp-"+name+"-*")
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
	if _, err := tmp.Write(append([]byte(fileHeader), data...)); err != nil {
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

func ReadDefaultName(dir string) (string, error) {
	data, err := os.ReadFile(filepath.Join(dir, DefaultSettingFile))
	if errors.Is(err, os.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	name := strings.TrimSpace(string(data))
	if name == "" {
		return "", nil
	}
	if err := ValidateConfigName(name); err != nil {
		return "", fmt.Errorf("默认配置文件无效: %w", err)
	}
	return name, nil
}

func WriteDefaultName(dir, name string) error {
	if err := ValidateConfigName(name); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, DefaultSettingFile), []byte(name+"\n"), 0600)
}

func ReadOutputPaths(dir string) ([]string, error) {
	data, err := os.ReadFile(filepath.Join(dir, OutputPathFile))
	if errors.Is(err, os.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		paths = append(paths, line)
		if len(paths) == maxOutputPaths {
			break
		}
	}
	if paths == nil {
		paths = []string{}
	}
	return paths, nil
}

func RememberOutputPath(dir, saved string) ([]string, error) {
	saved = filepath.Clean(strings.TrimSpace(saved))
	if saved == "" || saved == "." || strings.ContainsAny(saved, "\r\n") {
		return nil, errors.New("本地保存路径无效")
	}
	existing, err := ReadOutputPaths(dir)
	if err != nil {
		return nil, err
	}
	paths := []string{saved}
	for _, item := range existing {
		if item == saved {
			continue
		}
		paths = append(paths, item)
		if len(paths) == maxOutputPaths {
			break
		}
	}
	if err := os.WriteFile(filepath.Join(dir, OutputPathFile), []byte(strings.Join(paths, "\n")+"\n"), 0600); err != nil {
		return nil, err
	}
	return paths, nil
}

func ClearDefaultName(dir string) error {
	err := os.Remove(filepath.Join(dir, DefaultSettingFile))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func ResolveStartupFile(dir, flagName string) (string, error) {
	flagName = strings.TrimSpace(flagName)
	if flagName != "" {
		name, err := configNameInDir(dir, flagName)
		if err != nil {
			return "", err
		}
		if !IsLoggerName(name) {
			return "", fmt.Errorf("%s 不是日志采集配置", name)
		}
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			return "", fmt.Errorf("执行目录中没有配置文件 %s", name)
		}
		return name, nil
	}
	name, err := ReadDefaultName(dir)
	if err != nil {
		return "", err
	}
	if name != "" && IsLoggerName(name) {
		if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
			return name, nil
		}
	}
	files, err := ListConfigFiles(dir)
	if err != nil {
		return "", err
	}
	files = LoggerNames(files)
	for _, file := range files {
		if file == "config.yaml" {
			return file, nil
		}
	}
	if len(files) > 0 {
		return files[0], nil
	}
	return "", nil
}

func configNameInDir(dir, flagName string) (string, error) {
	if filepath.IsAbs(flagName) {
		absDir, err := filepath.Abs(dir)
		if err != nil {
			return "", err
		}
		absFile, err := filepath.Abs(flagName)
		if err != nil {
			return "", err
		}
		rel, err := filepath.Rel(absDir, absFile)
		if err != nil || rel == "." || strings.HasPrefix(rel, "..") || strings.Contains(rel, string(filepath.Separator)) {
			return "", errors.New("配置文件必须位于执行目录")
		}
		flagName = rel
	}
	if err := ValidateConfigName(flagName); err != nil {
		return "", err
	}
	return flagName, nil
}

func (c *Config) Validate() error {
	if len(c.Nodes) == 0 {
		return errors.New("YAML 至少需要一个节点")
	}
	seen := make(map[string]bool)
	for ni := range c.Nodes {
		n := &c.Nodes[ni]
		n.Alias = strings.TrimSpace(n.Alias)
		if n.Alias == "" || n.Host == "" {
			return fmt.Errorf("节点 %d: alias 和 host 不能为空", ni+1)
		}
		if strings.ContainsAny(n.Alias, "/\\") || strings.ContainsRune(n.Alias, '\x00') || n.Alias == "." || n.Alias == ".." {
			return fmt.Errorf("节点 %s: 别名不能包含路径分隔符", n.Alias)
		}
		if seen[n.Alias] {
			return fmt.Errorf("节点别名 %s 重复", n.Alias)
		}
		seen[n.Alias] = true
		if n.Port == 0 {
			n.Port = 22
		}
		if n.Port < 1 || n.Port > 65535 {
			return fmt.Errorf("节点 %s: SSH 端口无效", n.Alias)
		}
		if n.User == "" {
			n.User = "root"
		}
		if n.User != "root" {
			return fmt.Errorf("节点 %s: 目前仅支持 root 用户", n.Alias)
		}
		if n.Timezone == "" {
			n.Timezone = "Local"
		}
		if _, err := timeLocation(n.Timezone); err != nil {
			return fmt.Errorf("节点 %s: 时区无效: %w", n.Alias, err)
		}
		if len(n.Logs) == 0 {
			return fmt.Errorf("节点 %s: 未配置任何日志类型", n.Alias)
		}
		for _, l := range n.Logs {
			if l.Type == "" || !strings.HasPrefix(l.Directory, "/") || len(l.Patterns) == 0 {
				return fmt.Errorf("节点 %s: 日志 type、绝对目录及 patterns 均为必填", n.Alias)
			}
			if strings.ContainsRune(l.Directory, '\x00') || strings.ContainsRune(l.Directory, '\n') {
				return fmt.Errorf("节点 %s: 路径包含非法字符", n.Alias)
			}
			if !IsBuiltinLogType(l.Type) {
				if err := validateCustomTypeName(l.Type); err != nil {
					return fmt.Errorf("节点 %s: %w", n.Alias, err)
				}
				if _, err := cleanCustomPatterns(l.Patterns); err != nil {
					return fmt.Errorf("节点 %s/%s: %w", n.Alias, l.Type, err)
				}
				if err := ValidateLocalNameTemplate(l.LocalName); err != nil {
					return fmt.Errorf("节点 %s/%s: %w", n.Alias, l.Type, err)
				}
			}
			if l.TimestampRegex != "" && l.TimestampLayout == "" {
				return fmt.Errorf("节点 %s/%s: 自定义时间正则必须配合布局", n.Alias, l.Type)
			}
			for _, p := range l.Patterns {
				if _, err := filepath.Match(p, "example.log"); err != nil {
					return fmt.Errorf("节点 %s/%s: glob 无效: %w", n.Alias, l.Type, err)
				}
			}
		}
	}
	return nil
}

func timeLocation(name string) (*time.Location, error) {
	if name == "Local" {
		return time.Local, nil
	}
	return time.LoadLocation(name)
}
