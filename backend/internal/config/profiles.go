package config

import (
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

const (
	builderHeader = "# 编译服务器配置。主机引用全局设备，同一分支供全部编译文件使用。\n"
	serverHeader  = "# 发布服务器配置。files 为每个发布文件的阶段、发布路径、备份路径和发布后是否重启进程；发布节点在执行时选择。\n"
)

var (
	branchPattern       = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$`)
	fileNamePattern     = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$`)
	absPathPattern      = regexp.MustCompile(`^/[A-Za-z0-9._@+\-/]+$`)
	relPathPattern      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._@+\-/]*$`)
	commandBlankPattern = regexp.MustCompile(`\{\{([^{}]*)\}\}`)
)

// BuildOutput is one file produced by a compile command. Name is the publish key.
// Path is the project-relative file or module directory used to find the artifact.
type BuildOutput struct {
	Name string `yaml:"name" json:"name"`
	Path string `yaml:"path" json:"path"`
}

// BuildFile is one compile command. A single output keeps Name and Path so older
// profiles stay unchanged. Several outputs share Command and WorkDir.
// An empty command skips compilation. {{name}} is a blank that must be filled before saving.
type BuildFile struct {
	Name    string        `yaml:"name,omitempty" json:"name,omitempty"`
	Path    string        `yaml:"path,omitempty" json:"path,omitempty"`
	WorkDir string        `yaml:"work_dir,omitempty" json:"workDir,omitempty"`
	Command string        `yaml:"command,omitempty" json:"command,omitempty"`
	Outputs []BuildOutput `yaml:"outputs,omitempty" json:"outputs,omitempty"`
}

// Products lists the files this command produces. A legacy file is one product.
func (f BuildFile) Products() []BuildOutput {
	if len(f.Outputs) > 0 {
		return f.Outputs
	}
	if strings.TrimSpace(f.Name) == "" && strings.TrimSpace(f.Path) == "" {
		return nil
	}
	return []BuildOutput{{Name: f.Name, Path: f.Path}}
}

// BuildDir resolves the optional working directory without changing the output path.
func (f BuildFile) BuildDir(projectPath string) string {
	if path.IsAbs(f.WorkDir) {
		return f.WorkDir
	}
	return path.Join(projectPath, f.WorkDir)
}

// BuilderConfig describes one compile server and the files it can build.
type BuilderConfig struct {
	Device      string      `yaml:"device" json:"device"`
	ProjectPath string      `yaml:"project_path" json:"projectPath"`
	Branch      string      `yaml:"branch" json:"branch"`
	Files       []BuildFile `yaml:"files" json:"files"`
}

// PublishFile is the destination of one compiled file on one node.
// BackupPath empty means backups are stored in the publish directory.
// A missing Restart restarts the running process after publish; false leaves it running.
type PublishFile struct {
	Name       string `yaml:"name" json:"name"`
	Stage      string `yaml:"stage" json:"stage"`
	Path       string `yaml:"path" json:"path"`
	BackupPath string `yaml:"backup_path,omitempty" json:"backupPath,omitempty"`
	Restart    *bool  `yaml:"restart,omitempty" json:"restart,omitempty"`
}

// RestartEnabled reports whether this file should restart its process.
// Older profiles omit the field and keep the default, which is enabled.
func (f PublishFile) RestartEnabled() bool {
	return f.Restart == nil || *f.Restart
}

// NameOnly reports a node entry that takes every setting from ServerConfig.Files.
func (f PublishFile) NameOnly() bool {
	return f.Stage == "" && f.Path == "" && f.BackupPath == "" && f.Restart == nil
}

type plainPublishFile PublishFile

var publishFileKeys = map[string]bool{"name": true, "stage": true, "path": true, "backup_path": true, "restart": true}

// MarshalYAML writes a name-only node entry as a plain file name.
func (f PublishFile) MarshalYAML() (any, error) {
	if f.NameOnly() {
		return f.Name, nil
	}
	return plainPublishFile(f), nil
}

// UnmarshalYAML accepts a plain file name or a full mapping.
func (f *PublishFile) UnmarshalYAML(value *yaml.Node) error {
	if value.Kind == yaml.ScalarNode {
		*f = PublishFile{Name: value.Value}
		return nil
	}
	if value.Kind == yaml.MappingNode {
		for i := 0; i+1 < len(value.Content); i += 2 {
			if key := value.Content[i].Value; !publishFileKeys[key] {
				return fmt.Errorf("line %d: field %s not found in type config.PublishFile", value.Content[i].Line, key)
			}
		}
	}
	var plain plainPublishFile
	if err := value.Decode(&plain); err != nil {
		return err
	}
	*f = PublishFile(plain)
	return nil
}

// PublishNode is one remote server that can receive several files at once.
// A file with only a name uses the shared setting in ServerConfig.Files.
// A file with its own path keeps every setting on the node.
type PublishNode struct {
	Device string        `yaml:"device" json:"device"`
	Files  []PublishFile `yaml:"files" json:"files"`
}

// ServerConfig is a publish profile. Files holds the settings of every publish file;
// the nodes are picked for each run. Nodes is kept so older profiles still load.
type ServerConfig struct {
	Files []PublishFile `yaml:"files,omitempty" json:"files,omitempty"`
	Nodes []PublishNode `yaml:"nodes,omitempty" json:"nodes,omitempty"`
}

// Configured reports whether the profile has anything to publish.
func (c ServerConfig) Configured() bool {
	return len(c.Files) > 0 || len(c.Nodes) > 0
}

// Resolve returns the settings used to publish one node entry.
func (c ServerConfig) Resolve(file PublishFile) (PublishFile, bool) {
	if !file.NameOnly() {
		return file, true
	}
	for _, shared := range c.Files {
		if shared.Name == file.Name {
			return shared, true
		}
	}
	return PublishFile{}, false
}

// BuildConfig stores compilation and publishing together in one .build.yaml.
// The existing workflow still validates and executes the two sections.
type BuildConfig struct {
	Builder BuilderConfig `yaml:"builder" json:"builder"`
	Server  ServerConfig  `yaml:"server" json:"server"`
}

func BuildTemplate() BuildConfig {
	return BuildConfig{Builder: BuilderConfig{Branch: "main", Files: []BuildFile{}}, Server: ServerConfig{Files: []PublishFile{}}}
}

func LoadBuild(file string) (BuildConfig, error) {
	var cfg BuildConfig
	if err := decodeKnown(file, &cfg); err != nil {
		return BuildConfig{}, err
	}
	return cfg, nil
}

func SaveBuild(dir, name string, cfg BuildConfig, devices []Device) error {
	if !IsBuildName(name) {
		return errors.New("编译与发布配置后缀必须是 build")
	}
	if err := ValidateBuilder(&cfg.Builder, devices); err != nil {
		return err
	}
	if cfg.Server.Configured() {
		if err := ValidateServer(&cfg.Server, devices); err != nil {
			return err
		}
		known := make(map[string]bool)
		for _, file := range cfg.Builder.Files {
			for _, product := range file.Products() {
				known[product.Name] = true
			}
		}
		for _, file := range cfg.Server.Files {
			if !known[file.Name] {
				return fmt.Errorf("发布文件 %s 未在编译文件中定义", file.Name)
			}
		}
		for _, node := range cfg.Server.Nodes {
			for _, file := range node.Files {
				if !known[file.Name] {
					return fmt.Errorf("发布文件 %s 未在编译文件中定义", file.Name)
				}
			}
		}
	}
	return writeProfile(dir, name, "# 编译与发布配置。builder 为编译参数，server 为发布目标。\n", cfg)
}

func ValidateBuilder(cfg *BuilderConfig, devices []Device) error {
	if cfg == nil {
		return errors.New("编译配置为空")
	}
	cfg.Device = strings.TrimSpace(cfg.Device)
	cfg.ProjectPath = strings.TrimSpace(cfg.ProjectPath)
	cfg.Branch = strings.TrimSpace(cfg.Branch)
	if _, ok := FindDevice(devices, cfg.Device); !ok {
		return fmt.Errorf("请选择设备，找不到设备 %s", cfg.Device)
	}
	if err := cleanUnixAbs(&cfg.ProjectPath, "项目路径"); err != nil {
		return err
	}
	if err := cleanBranch(cfg.Branch); err != nil {
		return err
	}
	if len(cfg.Files) == 0 {
		return errors.New("请至少配置一个编译文件")
	}
	seen := map[string]bool{}
	for i := range cfg.Files {
		item := &cfg.Files[i]
		item.Name = strings.TrimSpace(item.Name)
		item.Path = strings.TrimSpace(item.Path)
		item.Command = strings.TrimSpace(item.Command)
		item.WorkDir = strings.TrimSpace(item.WorkDir)
		if len(item.Outputs) > 0 && (item.Name != "" || item.Path != "") {
			return fmt.Errorf("编译命令 %d: 产物列表和单独的文件名称不能同时填写", i+1)
		}
		products := item.Products()
		if len(products) == 0 {
			return fmt.Errorf("编译命令 %d: 请至少添加一份产物", i+1)
		}
		for j := range products {
			products[j].Name = strings.TrimSpace(products[j].Name)
			products[j].Path = strings.TrimSpace(products[j].Path)
			if !fileNamePattern.MatchString(products[j].Name) {
				return fmt.Errorf("编译命令 %d: 产物 %d 名称无效", i+1, j+1)
			}
			if seen[products[j].Name] {
				return fmt.Errorf("产物 %s 重复", products[j].Name)
			}
			seen[products[j].Name] = true
			if err := cleanRelative(&products[j].Path, products[j].Name); err != nil {
				return err
			}
		}
		if len(item.Outputs) > 0 {
			item.Outputs = products
		} else {
			item.Name = products[0].Name
			item.Path = products[0].Path
		}
		label := products[0].Name
		if item.WorkDir != "" && item.WorkDir != "." {
			var err error
			if path.IsAbs(item.WorkDir) {
				err = cleanUnixAbs(&item.WorkDir, "命令执行目录")
			} else {
				err = cleanRelative(&item.WorkDir, label)
			}
			if err != nil {
				return fmt.Errorf("编译命令 %s 的执行目录无效: %w", label, err)
			}
		}
		if strings.ContainsRune(item.Command, 0) {
			return fmt.Errorf("编译命令 %s: 编译命令无效", label)
		}
		blanks, blankErr := unresolvedCommandBlanks(item.Command)
		if blankErr != nil {
			return fmt.Errorf("编译命令 %s: %w", label, blankErr)
		}
		if len(blanks) > 0 {
			return fmt.Errorf("编译命令 %s: 编译命令仍有未填写的空位 %s", label, strings.Join(blanks, "、"))
		}
	}
	return nil
}

// CompileGroup is one command execution and the selected products it may publish.
type CompileGroup struct {
	Command string
	WorkDir string
	Outputs []BuildOutput
}

// CompileGroups keeps products that share a saved command together.
// Different commands stay separate even when their command text matches.
func CompileGroups(files []BuildFile, selected []string) ([]CompileGroup, error) {
	jobOf := map[string]int{}
	for i, file := range files {
		for _, product := range file.Products() {
			if _, ok := jobOf[product.Name]; ok {
				return nil, fmt.Errorf("产物 %s 重复", product.Name)
			}
			jobOf[product.Name] = i
		}
	}
	seen := map[string]bool{}
	chosen := map[int][]BuildOutput{}
	order := []int{}
	for _, name := range selected {
		name = strings.TrimSpace(name)
		if name == "" || seen[name] {
			return nil, errors.New("请选择编译文件")
		}
		seen[name] = true
		job, ok := jobOf[name]
		if !ok {
			return nil, fmt.Errorf("编译配置里没有文件 %s", name)
		}
		if _, ok := chosen[job]; !ok {
			order = append(order, job)
		}
		for _, product := range files[job].Products() {
			if product.Name == name {
				chosen[job] = append(chosen[job], product)
			}
		}
	}
	groups := make([]CompileGroup, 0, len(order))
	for _, job := range order {
		groups = append(groups, CompileGroup{Command: files[job].Command, WorkDir: files[job].WorkDir, Outputs: chosen[job]})
	}
	return groups, nil
}

func unresolvedCommandBlanks(command string) ([]string, error) {
	matches := commandBlankPattern.FindAllStringSubmatch(command, -1)
	names := make([]string, 0)
	seen := map[string]bool{}
	for _, match := range matches {
		name := strings.TrimSpace(match[1])
		if name == "" || strings.ContainsAny(name, "\r\n") || strings.ContainsRune(name, 0) {
			return nil, errors.New("编译命令包含无效空位")
		}
		if !seen[name] {
			seen[name] = true
			names = append(names, name)
		}
	}
	return names, nil
}

func ValidateServer(cfg *ServerConfig, devices []Device) error {
	if cfg == nil {
		return errors.New("发布配置为空")
	}
	if !cfg.Configured() {
		return errors.New("请至少配置一个发布文件")
	}
	seenShared := map[string]bool{}
	for i := range cfg.Files {
		file := &cfg.Files[i]
		if err := cleanPublishFile(file); err != nil {
			return fmt.Errorf("公共发布配置: %w", err)
		}
		if seenShared[file.Name] {
			return fmt.Errorf("公共发布配置: 文件 %s 重复", file.Name)
		}
		seenShared[file.Name] = true
	}
	seenDevice := map[string]bool{}
	for i := range cfg.Nodes {
		node := &cfg.Nodes[i]
		node.Device = strings.TrimSpace(node.Device)
		if _, ok := FindDevice(devices, node.Device); !ok {
			return fmt.Errorf("请选择设备，找不到设备 %s", node.Device)
		}
		if seenDevice[node.Device] {
			return fmt.Errorf("发布节点 %s 重复", node.Device)
		}
		seenDevice[node.Device] = true
		if len(node.Files) == 0 {
			return fmt.Errorf("发布节点 %s: 请至少配置一个文件", node.Device)
		}
		seenFile := map[string]bool{}
		for j := range node.Files {
			file := &node.Files[j]
			file.Name = strings.TrimSpace(file.Name)
			file.Stage = strings.TrimSpace(file.Stage)
			file.Path = strings.TrimSpace(file.Path)
			file.BackupPath = strings.TrimSpace(file.BackupPath)
			if !fileNamePattern.MatchString(file.Name) {
				return fmt.Errorf("发布节点 %s: 文件名称无效", node.Device)
			}
			if seenFile[file.Name] {
				return fmt.Errorf("发布节点 %s: 文件 %s 重复", node.Device, file.Name)
			}
			seenFile[file.Name] = true
			if file.NameOnly() {
				if !seenShared[file.Name] {
					return fmt.Errorf("发布节点 %s 文件 %s: 公共发布配置中没有这个文件", node.Device, file.Name)
				}
				continue
			}
			if err := cleanPublishFile(file); err != nil {
				return fmt.Errorf("发布节点 %s %w", node.Device, err)
			}
		}
	}
	return nil
}

func cleanPublishFile(file *PublishFile) error {
	file.Name = strings.TrimSpace(file.Name)
	file.Stage = strings.TrimSpace(file.Stage)
	file.Path = strings.TrimSpace(file.Path)
	file.BackupPath = strings.TrimSpace(file.BackupPath)
	if !fileNamePattern.MatchString(file.Name) {
		return errors.New("文件名称无效")
	}
	if file.Stage == "" || strings.ContainsAny(file.Stage, "\r\n") {
		return fmt.Errorf("文件 %s: 请填写发布阶段", file.Name)
	}
	if err := cleanUnixAbs(&file.Path, "发布路径"); err != nil {
		return fmt.Errorf("文件 %s: %w", file.Name, err)
	}
	if file.BackupPath != "" {
		if err := cleanUnixAbs(&file.BackupPath, "备份路径"); err != nil {
			return fmt.Errorf("文件 %s: %w", file.Name, err)
		}
	}
	return nil
}

func LoadBuilder(file string) (BuilderConfig, error) {
	if IsBuildName(filepath.Base(file)) {
		cfg, err := LoadBuild(file)
		return cfg.Builder, err
	}
	var cfg BuilderConfig
	if err := decodeKnown(file, &cfg); err != nil {
		return BuilderConfig{}, err
	}
	return cfg, nil
}

func LoadServer(file string) (ServerConfig, error) {
	if IsBuildName(filepath.Base(file)) {
		cfg, err := LoadBuild(file)
		return cfg.Server, err
	}
	var cfg ServerConfig
	if err := decodeKnown(file, &cfg); err != nil {
		return ServerConfig{}, err
	}
	return cfg, nil
}

func SaveBuilder(dir, name string, cfg BuilderConfig, devices []Device) error {
	if !roleSuffix(name, RoleBuilder) {
		return errors.New("编译配置文件名后缀必须是 builder")
	}
	if err := ValidateBuilder(&cfg, devices); err != nil {
		return err
	}
	return writeProfile(dir, name, builderHeader, cfg)
}

func SaveServer(dir, name string, cfg ServerConfig, devices []Device) error {
	if !roleSuffix(name, RoleServer) {
		return errors.New("发布配置文件名后缀必须是 server")
	}
	if err := ValidateServer(&cfg, devices); err != nil {
		return err
	}
	return writeProfile(dir, name, serverHeader, cfg)
}

func BackupDir(file PublishFile) string {
	if strings.TrimSpace(file.BackupPath) != "" {
		return path.Clean(file.BackupPath)
	}
	return path.Dir(path.Clean(file.Path))
}

func decodeKnown(file string, dest any) error {
	data, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	decoder := yaml.NewDecoder(strings.NewReader(string(data)))
	decoder.KnownFields(true)
	if err := decoder.Decode(dest); err != nil {
		return fmt.Errorf("解析 YAML: %w", err)
	}
	return nil
}

func writeProfile(dir, name, header string, value any) error {
	if err := ValidateConfigName(name); err != nil {
		return err
	}
	data, err := yaml.Marshal(value)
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
	if _, err := tmp.Write(append([]byte(header), data...)); err != nil {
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

func cleanBranch(branch string) error {
	if branch == "" {
		return errors.New("请填写代码分支")
	}
	if !branchPattern.MatchString(branch) || strings.Contains(branch, "..") || strings.HasPrefix(branch, "-") {
		return errors.New("代码分支无效")
	}
	return nil
}

func cleanUnixAbs(value *string, label string) error {
	cleaned := path.Clean(strings.TrimSpace(*value))
	if !absPathPattern.MatchString(cleaned) || strings.Contains(cleaned, "..") || cleaned == "/" {
		return fmt.Errorf("%s无效", label)
	}
	*value = cleaned
	return nil
}

func cleanRelative(value *string, label string) error {
	cleaned := path.Clean(strings.TrimSpace(*value))
	if cleaned == "." || strings.HasPrefix(cleaned, "/") || strings.HasPrefix(cleaned, "../") || cleaned == ".." || strings.Contains(cleaned, "..") {
		return fmt.Errorf("编译文件 %s: 路径必须是项目内的相对路径", label)
	}
	if !relPathPattern.MatchString(cleaned) {
		return fmt.Errorf("编译文件 %s: 路径无效", label)
	}
	*value = cleaned
	return nil
}
