package legacy

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
	"remote-log-collector/internal/config"
	"remote-log-collector/internal/logfilter"
	"remote-log-collector/internal/remote"
)

const taskLogName = "logcollector.log"

type App struct {
	mu       sync.Mutex
	logMu    sync.Mutex
	execDir  string
	confPath string
	conf     config.Config
	ssh      *remote.Manager
	cancel   context.CancelFunc
	emitter  func(string, any)
}

type FileEntry struct {
	Name      string `json:"name"`
	IsDefault bool   `json:"isDefault"`
	Active    bool   `json:"active"`
}

type ViewState struct {
	Path        string        `json:"path"`
	Name        string        `json:"name"`
	ExecDir     string        `json:"execDir"`
	DefaultName string        `json:"defaultName"`
	Files       []FileEntry   `json:"files"`
	Config      config.Config `json:"config"`
	OutputPaths []string      `json:"outputPaths"`
	Error       string        `json:"error,omitempty"`
}
type LogPick struct {
	Alias string   `json:"alias"`
	Types []string `json:"types"`
}
type DownloadRequest struct {
	Picks     []LogPick `json:"picks"`
	Start     string    `json:"start"`
	End       string    `json:"end"`
	OutputDir string    `json:"outputDir"`
}
type plannedDownload struct {
	Node config.Node
	Logs []config.LogSource
}
type Progress struct {
	Kind    string `json:"kind"`
	Node    string `json:"node,omitempty"`
	File    string `json:"file,omitempty"`
	Message string `json:"message"`
	Bytes   int64  `json:"bytes,omitempty"`
	Stream  bool   `json:"stream,omitempty"`
	Phase   string `json:"phase,omitempty"`
}

func NewApp(execDir, name string, ssh *remote.Manager) *App {
	app := &App{execDir: execDir, ssh: ssh}
	if name != "" {
		app.confPath = filepath.Join(execDir, name)
		if cfg, err := config.Load(app.confPath); err == nil {
			app.conf = cfg
		}
	}
	return app
}

func (a *App) SetEmitter(fn func(string, any)) {
	a.mu.Lock()
	a.emitter = fn
	a.mu.Unlock()
}

func (a *App) publish(name string, payload any) {
	a.mu.Lock()
	fn := a.emitter
	a.mu.Unlock()
	if fn != nil {
		fn(name, payload)
	}
}

func (a *App) snapshot() (string, config.Config) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.confPath, a.conf
}

func (a *App) ensureIdle() error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cancel != nil {
		return errors.New("下载过程中不能修改配置")
	}
	return nil
}

func (a *App) namedPath(name string) (string, error) {
	if err := config.ValidateConfigName(name); err != nil {
		return "", err
	}
	return filepath.Join(a.execDir, name), nil
}

func (a *App) view(cfg config.Config, warn string) (ViewState, error) {
	names, err := config.ListConfigFiles(a.execDir)
	if err != nil {
		return ViewState{}, err
	}
	def, err := config.ReadDefaultName(a.execDir)
	if err != nil {
		return ViewState{}, err
	}
	path, _ := a.snapshot()
	current := ""
	if path != "" {
		current = filepath.Base(path)
	}
	files := make([]FileEntry, 0, len(names))
	for _, name := range names {
		files = append(files, FileEntry{Name: name, IsDefault: name == def, Active: name == current})
	}
	if cfg.RemoteLogDir == "" {
		cfg.RemoteLogDir = config.DefaultRemoteLogDir
	}
	if cfg.Nodes == nil {
		cfg.Nodes = []config.Node{}
	}
	paths, err := config.ReadOutputPaths(a.execDir)
	if err != nil {
		paths = []string{}
	}
	return ViewState{Path: path, Name: current, ExecDir: a.execDir, DefaultName: def, Files: files, Config: cfg, OutputPaths: paths, Error: warn}, nil
}

func (a *App) loadPrepared(file string) (ViewState, error) {
	cfg, err := config.Load(file)
	if err != nil {
		return ViewState{}, err
	}
	warn := ""
	if err := a.applyDevices(&cfg); err != nil {
		warn = err.Error()
	}
	a.mu.Lock()
	a.confPath = file
	a.conf = cfg
	a.mu.Unlock()
	return a.view(cfg, warn)
}

func (a *App) Load() (ViewState, error) {
	path, _ := a.snapshot()
	if path == "" {
		return a.view(config.Config{RemoteLogDir: config.DefaultRemoteLogDir}, "")
	}
	cfg, err := config.DecodeFile(path)
	if err != nil {
		a.mu.Lock()
		a.conf = config.Config{}
		a.mu.Unlock()
		return a.view(config.Config{RemoteLogDir: config.DefaultRemoteLogDir}, err.Error())
	}
	if err := cfg.Prepare(); err != nil {
		a.mu.Lock()
		a.conf = config.Config{}
		a.mu.Unlock()
		return a.view(cfg, err.Error())
	}
	warn := ""
	if err := a.applyDevices(&cfg); err != nil {
		warn = err.Error()
	}
	a.mu.Lock()
	a.conf = cfg
	a.mu.Unlock()
	return a.view(cfg, warn)
}

func (a *App) Open(name string) (ViewState, error) {
	if err := a.ensureIdle(); err != nil {
		return ViewState{}, err
	}
	if !config.IsLoggerName(name) {
		return ViewState{}, fmt.Errorf("%s 不是日志采集配置", name)
	}
	file, err := a.namedPath(name)
	if err != nil {
		return ViewState{}, err
	}
	if _, err := os.Stat(file); err != nil {
		return ViewState{}, fmt.Errorf("配置文件不存在: %s", name)
	}
	a.mu.Lock()
	a.confPath = file
	a.conf = config.Config{}
	a.mu.Unlock()
	return a.Load()
}

func (a *App) Reload(name string) (ViewState, error) {
	if strings.TrimSpace(name) == "" {
		return a.Load()
	}
	if filepath.IsAbs(name) {
		name = filepath.Base(name)
	}
	return a.Open(name)
}

func (a *App) Save(cfg config.Config) (ViewState, error) {
	if err := a.ensureIdle(); err != nil {
		return ViewState{}, err
	}
	path, _ := a.snapshot()
	if path == "" {
		return ViewState{}, errors.New("请先新建或选择一个配置文件")
	}
	name := filepath.Base(path)
	if !config.IsLoggerName(name) {
		return ViewState{}, fmt.Errorf("%s 不是日志采集配置", name)
	}
	if err := a.applyDevices(&cfg); err != nil {
		return ViewState{}, err
	}
	if err := config.Save(a.execDir, name, cfg); err != nil {
		return ViewState{}, err
	}
	return a.loadPrepared(filepath.Join(a.execDir, name))
}

func (a *App) Create(name string) (ViewState, error) {
	if err := a.ensureIdle(); err != nil {
		return ViewState{}, err
	}
	file, err := a.namedPath(name)
	if err != nil {
		return ViewState{}, err
	}
	if _, err := os.Stat(file); err == nil {
		return ViewState{}, fmt.Errorf("同名配置已存在: %s", name)
	}
	if err := config.Save(a.execDir, name, config.Template()); err != nil {
		return ViewState{}, err
	}
	return a.loadPrepared(file)
}

func (a *App) Delete(name string) (ViewState, error) {
	if err := a.ensureIdle(); err != nil {
		return ViewState{}, err
	}
	file, err := a.namedPath(name)
	if err != nil {
		return ViewState{}, err
	}
	if err := os.Remove(file); err != nil {
		return ViewState{}, err
	}
	def, err := config.ReadDefaultName(a.execDir)
	if err != nil {
		return ViewState{}, err
	}
	if def == name {
		if err := config.ClearDefaultName(a.execDir); err != nil {
			return ViewState{}, err
		}
	}
	current, _ := a.snapshot()
	if current != "" && filepath.Base(current) == name {
		next, err := config.ResolveStartupFile(a.execDir, "")
		if err != nil {
			return ViewState{}, err
		}
		if next == "" {
			a.mu.Lock()
			a.confPath = ""
			a.conf = config.Config{}
			a.mu.Unlock()
			return a.view(config.Config{RemoteLogDir: config.DefaultRemoteLogDir}, "")
		}
		return a.loadPrepared(filepath.Join(a.execDir, next))
	}
	return a.Load()
}

func (a *App) SetDefault(name string) (ViewState, error) {
	if err := a.ensureIdle(); err != nil {
		return ViewState{}, err
	}
	file, err := a.namedPath(name)
	if err != nil {
		return ViewState{}, err
	}
	if _, err := os.Stat(file); err != nil {
		return ViewState{}, fmt.Errorf("配置文件不存在: %s", name)
	}
	if err := config.WriteDefaultName(a.execDir, name); err != nil {
		return ViewState{}, err
	}
	return a.Load()
}

func (a *App) ImportFile(picked string) (ViewState, error) {
	if err := a.ensureIdle(); err != nil {
		return ViewState{}, err
	}
	picked = strings.TrimSpace(picked)
	if picked == "" {
		return ViewState{}, errors.New("请选择要导入的 YAML 文件")
	}
	name := filepath.Base(picked)
	if err := config.ValidateConfigName(name); err != nil {
		return ViewState{}, err
	}
	if !config.IsLoggerName(name) {
		return ViewState{}, fmt.Errorf("%s 不是日志采集配置", name)
	}
	dest := filepath.Join(a.execDir, name)
	if filepath.Clean(picked) != filepath.Clean(dest) {
		if _, statErr := os.Stat(dest); statErr == nil {
			return ViewState{}, fmt.Errorf("执行目录已存在 %s", name)
		}
		data, readErr := os.ReadFile(picked)
		if readErr != nil {
			return ViewState{}, readErr
		}
		if writeErr := os.WriteFile(dest, data, 0600); writeErr != nil {
			return ViewState{}, writeErr
		}
		if _, loadErr := config.Load(dest); loadErr != nil {
			_ = os.Remove(dest)
			return ViewState{}, loadErr
		}
	}
	return a.loadPrepared(dest)
}

func (a *App) getNode(alias string) (config.Node, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, n := range a.conf.Nodes {
		if n.Alias == alias {
			return n, nil
		}
	}
	return config.Node{}, fmt.Errorf("未知节点: %s", alias)
}

func (a *App) CheckAll() []remote.Status {
	a.mu.Lock()
	nodes := append([]config.Node(nil), a.conf.Nodes...)
	a.mu.Unlock()
	return a.probeNodes(nodes)
}

func (a *App) CheckAliases(aliases []string) ([]remote.Status, error) {
	a.mu.Lock()
	nodes := append([]config.Node(nil), a.conf.Nodes...)
	a.mu.Unlock()
	selected, err := selectNodes(nodes, aliases)
	if err != nil {
		return nil, err
	}
	return a.probeNodes(selected), nil
}

func (a *App) probeNodes(nodes []config.Node) []remote.Status {
	statuses := make([]remote.Status, len(nodes))
	var wg sync.WaitGroup
	for i, n := range nodes {
		wg.Add(1)
		go func(i int, n config.Node) {
			defer wg.Done()
			status := a.ssh.Probe(n)
			statuses[i] = status
			a.publish("ssh", status)
		}(i, n)
	}
	wg.Wait()
	return statuses
}

func (a *App) TrustHost(alias, fingerprint string) (remote.Status, error) {
	n, err := a.getNode(alias)
	if err != nil {
		return remote.Status{}, err
	}
	if err := a.ssh.TrustHost(n, fingerprint); err != nil {
		return remote.Status{}, err
	}
	status := a.ssh.Probe(n)
	return status, nil
}

func (a *App) InstallKey(alias, password string) (remote.Status, error) {
	n, err := a.getNode(alias)
	if err != nil {
		return remote.Status{}, err
	}
	if err := a.ssh.InstallKey(n, password); err != nil {
		return remote.Status{}, err
	}
	status := a.ssh.Probe(n)
	return status, nil
}

func (a *App) taskLogPath() string {
	return filepath.Join(a.execDir, taskLogName)
}

func (a *App) appendLog(p Progress) {
	if strings.TrimSpace(a.execDir) == "" {
		return
	}
	message := strings.ReplaceAll(strings.TrimSpace(p.Message), "\n", " / ")
	node := p.Node
	if node == "" {
		node = "-"
	}
	file := ""
	if p.File != "" {
		file = " " + p.File
	}
	line := fmt.Sprintf("%s %s %s%s %s\n", time.Now().Format("2006-01-02 15:04:05"), p.Kind, node, file, message)
	a.logMu.Lock()
	defer a.logMu.Unlock()
	f, err := os.OpenFile(a.taskLogPath(), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return
	}
	_, _ = f.WriteString(line)
	_ = f.Close()
}

func (a *App) emit(p Progress) {
	a.appendLog(p)
	a.publish("progress", p)
}

func timeBound(value string) (*time.Time, error) {
	if strings.TrimSpace(value) == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return nil, fmt.Errorf("时间格式必须为 ISO8601/RFC3339: %w", err)
	}
	return &t, nil
}

func (a *App) CancelDownload() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cancel == nil {
		return false
	}
	a.cancel()
	return true
}

func selectNodes(nodes []config.Node, aliases []string) ([]config.Node, error) {
	if len(aliases) == 0 {
		return nil, errors.New("请选择至少一个节点")
	}
	want := make(map[string]struct{}, len(aliases))
	for _, alias := range aliases {
		alias = strings.TrimSpace(alias)
		if alias == "" {
			return nil, errors.New("节点别名不能为空")
		}
		if _, ok := want[alias]; ok {
			return nil, fmt.Errorf("节点 %s 重复选择", alias)
		}
		want[alias] = struct{}{}
	}
	selected := make([]config.Node, 0, len(want))
	for _, n := range nodes {
		if _, ok := want[n.Alias]; ok {
			selected = append(selected, n)
			delete(want, n.Alias)
		}
	}
	if len(want) > 0 {
		missing := make([]string, 0, len(want))
		for alias := range want {
			missing = append(missing, alias)
		}
		sort.Strings(missing)
		return nil, fmt.Errorf("这些节点不在当前配置中: %s", strings.Join(missing, ", "))
	}
	return selected, nil
}

func planDownloads(nodes []config.Node, picks []LogPick) ([]plannedDownload, error) {
	if len(picks) == 0 {
		return nil, errors.New("请选择至少一个节点的日志类型")
	}
	byAlias := make(map[string]config.Node, len(nodes))
	for _, n := range nodes {
		byAlias[n.Alias] = n
	}
	seen := make(map[string]struct{}, len(picks))
	planned := make([]plannedDownload, 0, len(picks))
	for _, pick := range picks {
		alias := strings.TrimSpace(pick.Alias)
		if alias == "" {
			return nil, errors.New("节点别名不能为空")
		}
		if _, ok := seen[alias]; ok {
			return nil, fmt.Errorf("节点 %s 重复选择", alias)
		}
		seen[alias] = struct{}{}
		node, ok := byAlias[alias]
		if !ok {
			return nil, fmt.Errorf("节点 %s 不在当前配置中", alias)
		}
		if len(pick.Types) == 0 {
			return nil, fmt.Errorf("节点 %s 未选择日志类型", alias)
		}
		want := make(map[string]struct{}, len(pick.Types))
		for _, typ := range pick.Types {
			typ = strings.TrimSpace(typ)
			if typ == "" {
				return nil, fmt.Errorf("节点 %s 的日志类型无效", alias)
			}
			if _, ok := want[typ]; ok {
				return nil, fmt.Errorf("节点 %s 的日志类型 %s 重复选择", alias, typ)
			}
			want[typ] = struct{}{}
		}
		logs := make([]config.LogSource, 0, len(want))
		for _, source := range node.Logs {
			if _, ok := want[source.Type]; ok {
				logs = append(logs, source)
				delete(want, source.Type)
			}
		}
		if len(want) > 0 {
			missing := make([]string, 0, len(want))
			for typ := range want {
				missing = append(missing, typ)
			}
			sort.Strings(missing)
			return nil, fmt.Errorf("节点 %s 未配置日志类型: %s", alias, strings.Join(missing, ", "))
		}
		planned = append(planned, plannedDownload{Node: node, Logs: logs})
	}
	return planned, nil
}

func (a *App) Download(req DownloadRequest) error {
	start, err := timeBound(req.Start)
	if err != nil {
		return err
	}
	end, err := timeBound(req.End)
	if err != nil {
		return err
	}
	if start != nil && end != nil && start.After(*end) {
		return errors.New("开始时间不能晚于结束时间")
	}
	output := strings.TrimSpace(req.OutputDir)
	if output == "" {
		return errors.New("请填写本地保存路径")
	}
	a.mu.Lock()
	if a.cancel != nil {
		a.mu.Unlock()
		return errors.New("已有下载任务在运行")
	}
	if a.confPath == "" {
		a.mu.Unlock()
		return errors.New("请先选择一个配置文件")
	}
	jobs, err := planDownloads(a.conf.Nodes, req.Picks)
	if err != nil {
		a.mu.Unlock()
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.cancel = cancel
	a.mu.Unlock()
	defer func() { cancel(); a.mu.Lock(); a.cancel = nil; a.mu.Unlock() }()
	if err := os.MkdirAll(output, 0700); err != nil {
		return fmt.Errorf("创建输出目录: %w", err)
	}
	a.emit(Progress{Kind: "info", Message: "排查日志: " + a.taskLogPath()})
	// 各节点并发。一个节点内每种日志类型再并发，各自写独立的本地文件。
	// 同一类型的轮转文件按时间顺序读进这一个本地文件。
	results := make(chan nodeDownloadResult, len(jobs))
	var nodes sync.WaitGroup
	for _, job := range jobs {
		job := job
		nodes.Add(1)
		go func() {
			defer nodes.Done()
			saved, err := a.downloadNode(ctx, job, output, start, end)
			results <- nodeDownloadResult{saved: saved, err: err}
		}()
	}
	nodes.Wait()
	close(results)
	saved := 0
	var errs []error
	for result := range results {
		saved += result.saved
		if result.err == nil || errors.Is(result.err, context.Canceled) {
			continue
		}
		errs = append(errs, result.err)
	}
	if err := ctx.Err(); err != nil {
		a.emit(Progress{Kind: "cancelled", Message: "下载已取消，未完成的文件不会保留"})
		return err
	}
	if err := combineErrs(errs); err != nil {
		return err
	}
	if saved == 0 {
		a.emit(Progress{Kind: "error", Message: "没有采集到日志内容，未生成本地文件"})
		return errors.New("没有采集到日志内容")
	}
	if _, err := config.RememberOutputPath(a.execDir, output); err != nil {
		a.emit(Progress{Kind: "error", Message: "保存路径历史失败: " + err.Error()})
	}
	a.emit(Progress{Kind: "done", Message: fmt.Sprintf("任务完成，已生成 %d 个文件", saved)})
	return nil
}

type nodeDownloadResult struct {
	saved int
	err   error
}

func combineErrs(errs []error) error {
	switch len(errs) {
	case 0:
		return nil
	case 1:
		return errs[0]
	default:
		return errors.Join(errs...)
	}
}

func (a *App) downloadNode(ctx context.Context, job plannedDownload, output string, start, end *time.Time) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	n := job.Node
	client, err := a.ssh.Connect(n)
	if err != nil {
		if ctx.Err() != nil {
			return 0, ctx.Err()
		}
		a.emit(Progress{Kind: "error", Node: n.Alias, Message: "SSH 连接失败: " + err.Error()})
		return 0, fmt.Errorf("节点 %s SSH 连接失败: %w", n.Alias, err)
	}
	defer client.Close()
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	results := make(chan nodeDownloadResult, len(job.Logs))
	var types sync.WaitGroup
	for _, source := range job.Logs {
		source := source
		types.Add(1)
		go func() {
			defer types.Done()
			saved, err := a.downloadSource(ctx, client, n, source, output, start, end)
			results <- nodeDownloadResult{saved: saved, err: err}
		}()
	}
	types.Wait()
	close(results)
	saved := 0
	var errs []error
	for result := range results {
		saved += result.saved
		if result.err == nil || errors.Is(result.err, context.Canceled) {
			continue
		}
		errs = append(errs, result.err)
	}
	if err := ctx.Err(); err != nil {
		return saved, err
	}
	return saved, combineErrs(errs)
}

func (a *App) downloadSource(ctx context.Context, client *ssh.Client, n config.Node, source config.LogSource, output string, start, end *time.Time) (int, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	a.emit(Progress{Kind: "info", Node: n.Alias, Message: "开始扫描 " + source.Directory})
	files, warn, err := remote.ListFiles(ctx, client, source)
	if err != nil {
		if ctx.Err() != nil {
			return 0, ctx.Err()
		}
		a.emit(Progress{Kind: "error", Node: n.Alias, Message: err.Error()})
		return 0, err
	}
	if warn != "" {
		a.emit(Progress{Kind: "info", Node: n.Alias, Message: "扫描告警: " + warn})
	}
	if !config.IsBuiltinLogType(source.Type) {
		return a.downloadCustomFiles(ctx, client, n, source, output, files)
	}
	finalPath, written, err := a.collectNodeLog(ctx, client, n, source, output, files, start, end)
	if err != nil {
		if ctx.Err() != nil {
			return 0, ctx.Err()
		}
		a.emit(Progress{Kind: "error", Node: n.Alias, Message: err.Error()})
		return 0, err
	}
	if written == 0 {
		a.emit(Progress{Kind: "info", Node: n.Alias, Message: source.Type + " 在时间范围内没有日志，未生成本地文件"})
		return 0, nil
	}
	a.emit(Progress{Kind: "saved", Node: n.Alias, File: filepath.Base(finalPath), Bytes: written, Message: finalPath})
	return 1, nil
}

func (a *App) collectNodeLog(ctx context.Context, client *ssh.Client, n config.Node, source config.LogSource, output string, files []remote.RemoteFile, start, end *time.Time) (string, int64, error) {
	loc := nodeLocation(n.Timezone)
	ranged := start != nil || end != nil
	selected := logsToRead(source.Type, files, start, end)
	if len(selected) == 0 {
		if !ranged {
			return "", 0, fmt.Errorf("节点 %s 的 %s 没有当前日志 %s.log", n.Alias, source.Type, source.Type)
		}
		return "", 0, nil
	}
	name := collectionFileName(n.Alias, source.Type, loc, start, end)
	file, err := os.CreateTemp(output, ".logcollector-")
	if err != nil {
		return "", 0, fmt.Errorf("创建临时文件: %w", err)
	}
	tempPath := file.Name()
	success := false
	defer func() {
		if file != nil {
			_ = file.Close()
		}
		if !success && tempPath != "" {
			_ = os.Remove(tempPath)
		}
	}()
	if ranged {
		a.emit(Progress{Kind: "info", Node: n.Alias, Message: fmt.Sprintf("%s 按时间范围读取 %d 个文件", source.Type, len(selected))})
	}
	var total int64
	for _, remoteFile := range selected {
		if err := ctx.Err(); err != nil {
			return "", 0, err
		}
		a.emit(Progress{Kind: "start", Node: n.Alias, File: path.Base(remoteFile), Message: "读取日志"})
		copied, err := appendRemoteLog(ctx, client, n, source, remoteFile, file, start, end)
		if err != nil {
			return "", 0, err
		}
		total += copied
	}
	if total == 0 {
		return "", 0, nil
	}
	if err := file.Sync(); err != nil {
		return "", 0, err
	}
	if err := file.Close(); err != nil {
		return "", 0, err
	}
	file = nil
	finalPath, err := commitOverwrite(output, tempPath, name)
	if err != nil {
		return "", 0, err
	}
	tempPath = ""
	success = true
	return finalPath, total, nil
}

func (a *App) downloadCustomFiles(ctx context.Context, client *ssh.Client, n config.Node, source config.LogSource, output string, files []remote.RemoteFile) (int, error) {
	if len(files) == 0 {
		a.emit(Progress{Kind: "info", Node: n.Alias, Message: source.Type + " 没有匹配的文件，未生成本地文件"})
		return 0, nil
	}
	a.emit(Progress{Kind: "info", Node: n.Alias, Message: fmt.Sprintf("%s 按匹配规则下载 %d 个文件", source.Type, len(files))})
	saved := 0
	for _, file := range files {
		if err := ctx.Err(); err != nil {
			return saved, err
		}
		base := path.Base(file.Path)
		name, err := config.RenderLocalName(n.Alias, source.Type, source.LocalName, base)
		if err != nil {
			a.emit(Progress{Kind: "error", Node: n.Alias, File: base, Message: err.Error()})
			return saved, fmt.Errorf("节点 %s 的 %s: %w", n.Alias, source.Type, err)
		}
		finalPath, written, err := copyWholeRemoteFile(ctx, client, output, name, file.Path)
		if err != nil {
			if ctx.Err() != nil {
				return saved, ctx.Err()
			}
			a.emit(Progress{Kind: "error", Node: n.Alias, File: base, Message: err.Error()})
			return saved, err
		}
		a.emit(Progress{Kind: "saved", Node: n.Alias, File: filepath.Base(finalPath), Bytes: written, Message: finalPath})
		saved++
	}
	return saved, nil
}

func copyWholeRemoteFile(ctx context.Context, client *ssh.Client, output, name, remoteFile string) (string, int64, error) {
	dst, finalPath, err := reserveOutput(output, name)
	if err != nil {
		return "", 0, err
	}
	ok := false
	closed := false
	defer func() {
		if !closed {
			_ = dst.Close()
		}
		if !ok {
			_ = os.Remove(finalPath)
		}
	}()
	written, err := remote.StreamFile(ctx, client, remoteFile, func(reader io.Reader) (int64, error) {
		return io.Copy(dst, reader)
	})
	if err != nil {
		return "", 0, err
	}
	if err := dst.Sync(); err != nil {
		return "", 0, err
	}
	if err := dst.Close(); err != nil {
		return "", 0, err
	}
	closed = true
	ok = true
	return finalPath, written, nil
}

func nodeLocation(zone string) *time.Location {
	if zone == "" || zone == "Local" {
		return time.Local
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return time.Local
	}
	return loc
}

func collectionFileName(alias, typ string, loc *time.Location, start, end *time.Time) string {
	label := func(value *time.Time) string {
		if value == nil {
			return "不限"
		}
		return value.In(loc).Format("2006-01-02_15-04-05")
	}
	name := alias + "+" + typ + "+" + label(start) + "_" + label(end) + ".log"
	return invalidLocal.ReplaceAllString(name, "_")
}

func commitOverwrite(dir, tempPath, name string) (string, error) {
	finalPath := filepath.Join(dir, name)
	if err := os.Rename(tempPath, finalPath); err != nil {
		return "", err
	}
	return finalPath, nil
}

func appendRemoteLog(ctx context.Context, client *ssh.Client, n config.Node, source config.LogSource, remoteFile string, dst *os.File, start, end *time.Time) (int64, error) {
	filtered := start != nil || end != nil
	var extractor *logfilter.FrameExtractor
	if filtered {
		var err error
		extractor, err = logfilter.NewExtractor(n.Timezone, source.TimestampRegex, source.TimestampLayout)
		if err != nil {
			return 0, err
		}
	}
	return remote.StreamFile(ctx, client, remoteFile, func(reader io.Reader) (int64, error) {
		if !filtered {
			return io.Copy(dst, reader)
		}
		if strings.HasSuffix(remoteFile, ".gz") {
			unzipped, err := gzip.NewReader(reader)
			if err != nil {
				return 0, err
			}
			defer unzipped.Close()
			reader = unzipped
		}
		n, _, err := logfilter.FilterRange(dst, reader, extractor, start, end)
		if errors.Is(err, logfilter.ErrRangeDone) {
			return n, remote.ErrStop
		}
		return n, err
	})
}

var invalidLocal = regexp.MustCompile(`[\x00-\x1f/\\]+`)

func reserveOutput(dir, name string) (*os.File, string, error) {
	name = invalidLocal.ReplaceAllString(name, "_")
	if name == "" || name == "." || name == ".." {
		return nil, "", errors.New("日志文件名无效")
	}
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	for i := 1; i <= 100000; i++ {
		candidate := name
		if i > 1 {
			candidate = fmt.Sprintf("%s__%d%s", stem, i, ext)
		}
		p := filepath.Join(dir, candidate)
		f, err := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err == nil {
			return f, p, nil
		}
		if !errors.Is(err, os.ErrExist) {
			return nil, "", err
		}
	}
	return nil, "", errors.New("同名文件过多")
}
