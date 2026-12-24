package legacy

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
)

const backupKeep = 10

// BuildRequest compiles the selected files on one builder, then publishes them.
// Mode is compile, publish, or both. An empty mode keeps the previous behavior:
// servers present means compile and publish, otherwise compile only.
// Restore force-discards local tracked changes on the builder, then pulls its branch once.
// Publish-only ignores restore and uses artifacts already on the builder.
// Files run concurrently and do not share a git checkout of their own.
// Restart is the task switch. Restarts is the per-file choice for this run; an empty list uses each file's saved setting.
// Devices are the publish nodes picked for this run. Each receives every selected file that
// a chosen publish profile configures. Without devices the nodes saved in older profiles are used.
type BuildRequest struct {
	Builder  string             `json:"builder"`
	Files    []string           `json:"files"`
	Mode     string             `json:"mode"`
	Restore  bool               `json:"restore"`
	Servers  []string           `json:"servers"`
	Devices  []string           `json:"devices"`
	Backup   bool               `json:"backup"`
	Restart  bool               `json:"restart"`
	Restarts []RestartSelection `json:"restarts"`
}

// RestartSelection is one publish file's restart switch for a single run.
type RestartSelection struct {
	Server string `json:"server"`
	Device string `json:"device"`
	Name   string `json:"name"`
	Enable bool   `json:"enable"`
}

type buildPlan struct {
	builder     config.BuilderConfig
	device      config.Device
	groups      []config.CompileGroup
	targets     []publishTarget
	restore     bool
	backup      bool
	restart     bool
	skipCompile bool
	selections  []RestartSelection
}

type publishTarget struct {
	config string
	device config.Device
	files  map[string]config.PublishFile
}

type compileResult struct {
	outputs []config.BuildOutput
	err     error
}

func (a *App) Build(req BuildRequest) error {
	plan, err := a.prepareBuild(req)
	if err != nil {
		return err
	}
	a.mu.Lock()
	if a.cancel != nil {
		a.mu.Unlock()
		return errors.New("已有任务在运行")
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.cancel = cancel
	a.mu.Unlock()
	defer func() {
		cancel()
		a.mu.Lock()
		a.cancel = nil
		a.mu.Unlock()
	}()
	return a.runBuild(ctx, plan)
}

func canonicalBuildMode(mode string) (string, error) {
	switch strings.TrimSpace(mode) {
	case "", "compile", "publish", "both":
		return strings.TrimSpace(mode), nil
	default:
		return "", errors.New("动作必须是仅编译、仅发布或编译与发布")
	}
}

func hasPublishTarget(names []string) bool {
	for _, name := range names {
		if strings.TrimSpace(name) != "" {
			return true
		}
	}
	return false
}

// ResultText is the task status shown after a build action finishes or is cancelled.
func ResultText(req BuildRequest, cancelled bool) string {
	kind := "编译发布"
	switch strings.TrimSpace(req.Mode) {
	case "compile":
		kind = "编译"
	case "publish":
		kind = "发布"
	case "both":
		kind = "编译发布"
	default:
		if !hasPublishTarget(req.Servers) {
			kind = "编译"
		}
	}
	if cancelled {
		return kind + "已取消"
	}
	return kind + "完成"
}

func (a *App) prepareBuild(req BuildRequest) (buildPlan, error) {
	mode, err := canonicalBuildMode(req.Mode)
	if err != nil {
		return buildPlan{}, err
	}
	skipCompile := false
	switch mode {
	case "compile":
		if hasPublishTarget(req.Servers) {
			return buildPlan{}, errors.New("仅编译不接受发布配置")
		}
		req.Servers = nil
	case "publish":
		if !hasPublishTarget(req.Servers) {
			return buildPlan{}, errors.New("仅发布需要选择发布配置")
		}
		skipCompile = true
		req.Restore = false
	case "both":
		if !hasPublishTarget(req.Servers) {
			return buildPlan{}, errors.New("编译与发布需要选择发布配置")
		}
	}
	if !config.IsBuilderName(req.Builder) {
		return buildPlan{}, errors.New("请选择编译服务器配置")
	}
	file, err := a.namedPath(req.Builder)
	if err != nil {
		return buildPlan{}, err
	}
	builder, err := config.LoadBuilder(file)
	if err != nil {
		return buildPlan{}, err
	}
	devices, err := config.ReadDevices(a.execDir)
	if err != nil {
		return buildPlan{}, err
	}
	if err := config.ValidateBuilder(&builder, devices); err != nil {
		return buildPlan{}, err
	}
	device, _ := config.FindDevice(devices, builder.Device)
	if len(req.Files) == 0 {
		return buildPlan{}, errors.New("请选择编译文件")
	}
	groups, err := config.CompileGroups(builder.Files, req.Files)
	if err != nil {
		return buildPlan{}, err
	}
	picked := make([]config.Device, 0, len(req.Devices))
	seenDevice := map[string]bool{}
	for _, id := range req.Devices {
		id = strings.TrimSpace(id)
		if id == "" || seenDevice[id] {
			return buildPlan{}, errors.New("发布节点重复或为空")
		}
		seenDevice[id] = true
		item, ok := config.FindDevice(devices, id)
		if !ok {
			return buildPlan{}, fmt.Errorf("找不到发布节点 %s", id)
		}
		picked = append(picked, item)
	}
	targets := make([]publishTarget, 0, len(req.Servers))
	seenServer := map[string]bool{}
	for _, name := range req.Servers {
		name = strings.TrimSpace(name)
		if name == "" || seenServer[name] {
			return buildPlan{}, errors.New("请选择发布配置")
		}
		seenServer[name] = true
		if !config.IsServerName(name) {
			return buildPlan{}, fmt.Errorf("%s 不是发布配置", name)
		}
		serverFile, err := a.namedPath(name)
		if err != nil {
			return buildPlan{}, err
		}
		server, err := config.LoadServer(serverFile)
		if err != nil {
			return buildPlan{}, err
		}
		if err := config.ValidateServer(&server, devices); err != nil {
			return buildPlan{}, err
		}
		if len(picked) > 0 {
			files := map[string]config.PublishFile{}
			for _, shared := range server.Files {
				files[shared.Name] = shared
			}
			for _, item := range picked {
				targets = append(targets, publishTarget{config: name, device: item, files: files})
			}
			continue
		}
		for _, node := range server.Nodes {
			item, _ := config.FindDevice(devices, node.Device)
			files := map[string]config.PublishFile{}
			for _, published := range node.Files {
				if resolved, ok := server.Resolve(published); ok {
					files[published.Name] = resolved
				}
			}
			targets = append(targets, publishTarget{config: name, device: item, files: files})
		}
	}
	if len(seenServer) > 0 && len(targets) == 0 {
		return buildPlan{}, errors.New("请选择发布节点")
	}
	return buildPlan{builder: builder, device: device, groups: groups, targets: targets, restore: req.Restore, backup: req.Backup, restart: req.Restart, skipCompile: skipCompile, selections: req.Restarts}, nil
}

func (a *App) runBuild(ctx context.Context, plan buildPlan) error {
	a.buildLog(plan.device.ID, "", "info", "连接编译服务器 "+plan.device.Host, false)
	client, err := a.ssh.Connect(plan.device.Node())
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		a.buildLog(plan.device.ID, "", "error", "连接编译服务器失败: "+err.Error(), false)
		return fmt.Errorf("连接编译服务器失败: %w", err)
	}
	defer client.Close()
	if plan.skipCompile {
		a.buildLog(plan.device.ID, "", "info", "仅发布，不编译，使用编译机上已有产物", false)
	} else if plan.restore {
		a.buildLog(plan.device.ID, "", "info", "强制回滚本地修改并拉取分支 "+plan.builder.Branch, false)
		script := "set -e\ncd -- " + remote.ShellQuote(plan.builder.ProjectPath) + "\n" +
			"git checkout -f\n" +
			"git fetch --prune origin " + remote.ShellQuote(plan.builder.Branch) + "\n" +
			"git checkout -f " + remote.ShellQuote(plan.builder.Branch) + "\n" +
			"git pull --ff-only origin " + remote.ShellQuote(plan.builder.Branch) + "\n"
		err := remote.RunShell(ctx, client, script, func(line string) {
			a.buildLog(plan.device.ID, "", "info", line, true)
		})
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			a.buildLog(plan.device.ID, "", "error", "拉取分支失败: "+err.Error(), false)
			return fmt.Errorf("拉取分支失败: %w", err)
		}
	} else {
		a.buildLog(plan.device.ID, "", "info", "不拉取分支，直接编译", false)
	}
	var errs []error
	ready := make([]config.BuildFile, 0)
	if plan.skipCompile {
		for _, item := range plan.groups {
			for _, output := range item.Outputs {
				ready = append(ready, config.BuildFile{Name: output.Name, Path: output.Path})
				a.buildLog(plan.device.ID, output.Name, "info", "跳过编译，使用已有产物", false)
			}
		}
	} else {
		results := make([]compileResult, len(plan.groups))
		var group sync.WaitGroup
		for i, item := range plan.groups {
			group.Add(1)
			go func(i int, item config.CompileGroup) {
				defer group.Done()
				results[i] = compileResult{outputs: item.Outputs, err: a.compileGroup(ctx, client, plan, item)}
			}(i, item)
		}
		group.Wait()
		if ctx.Err() != nil {
			return ctx.Err()
		}
		for _, result := range results {
			if result.err != nil {
				errs = append(errs, result.err)
				continue
			}
			for _, output := range result.outputs {
				ready = append(ready, config.BuildFile{Name: output.Name, Path: output.Path})
				if len(plan.targets) == 0 {
					a.buildLog(plan.device.ID, output.Name, "saved", "编译完成", false)
				}
			}
		}
	}
	if len(plan.targets) > 0 && len(ready) > 0 {
		var publishGroup sync.WaitGroup
		errCh := make(chan error, len(plan.targets)*len(ready))
		for _, target := range plan.targets {
			publishGroup.Add(1)
			go func(target publishTarget) {
				defer publishGroup.Done()
				dst, err := a.ssh.Connect(target.device.Node())
				if err != nil {
					if ctx.Err() != nil {
						errCh <- ctx.Err()
						return
					}
					a.buildLog(target.device.ID, "", "error", "连接发布服务器失败: "+err.Error(), false)
					errCh <- fmt.Errorf("连接发布服务器 %s 失败: %w", target.device.ID, err)
					return
				}
				defer dst.Close()
				var files sync.WaitGroup
				for _, file := range ready {
					published, ok := target.files[file.Name]
					if !ok {
						a.buildLog(target.device.ID, file.Name, "info", "发布配置没有这个文件，已跳过", false)
						continue
					}
					files.Add(1)
					go func(file config.BuildFile, published config.PublishFile) {
						defer files.Done()
						if err := a.publishFile(ctx, client, dst, plan, target, file, published); err != nil {
							errCh <- err
						}
					}(file, published)
				}
				files.Wait()
			}(target)
		}
		publishGroup.Wait()
		close(errCh)
		for err := range errCh {
			if err != nil {
				errs = append(errs, err)
			}
		}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if len(errs) > 0 {
		return errors.Join(errs...)
	}
	if plan.skipCompile {
		a.buildLog("", "", "done", "发布完成", false)
	} else if len(plan.targets) == 0 {
		a.buildLog("", "", "done", "编译完成", false)
	} else {
		a.buildLog("", "", "done", "编译发布完成", false)
	}
	return nil
}

func (a *App) compileGroup(ctx context.Context, client *ssh.Client, plan buildPlan, group config.CompileGroup) error {
	if len(group.Outputs) == 0 {
		return nil
	}
	sample := config.BuildFile{Name: group.Outputs[0].Name, Path: group.Outputs[0].Path, Command: group.Command, WorkDir: group.WorkDir}
	if group.WorkDir == "" && len(group.Outputs) > 1 {
		sample.WorkDir = "."
	}
	err := a.compileFile(ctx, client, plan, sample)
	if err != nil {
		for _, output := range group.Outputs[1:] {
			a.buildLog(plan.device.ID, output.Name, "error", "编译失败", false)
		}
		return err
	}
	for _, output := range group.Outputs[1:] {
		a.buildLog(plan.device.ID, output.Name, "info", "与 "+sample.Name+" 同一次编译", false)
		a.buildLog(plan.device.ID, output.Name, "info", "编译完成", false)
	}
	return nil
}

func (a *App) compileFile(ctx context.Context, client *ssh.Client, plan buildPlan, file config.BuildFile) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	workDir := file.BuildDir(plan.builder.ProjectPath)
	moduleDir := ""
	if file.WorkDir == "" {
		moduleDir = path.Join(plan.builder.ProjectPath, file.Path)
	}
	if file.Command == "" {
		a.buildLog(plan.device.ID, file.Name, "info", "编译命令为空，跳过编译", false)
		a.buildLog(plan.device.ID, file.Name, "info", "编译完成", false)
		return nil
	}
	a.buildLog(plan.device.ID, file.Name, "info", "开始编译，命令 "+file.Command, false)
	// The remote log is a temporary copy of the raw build output. Remove this
	// once the tool's own capture of that output is stable.
	logPath := compileLogPath(plan.builder.ProjectPath, file.Name, time.Now())
	err := remote.RunShell(ctx, client, compileScript(workDir, moduleDir, file.Command, logPath), func(line string) {
		a.buildLog(plan.device.ID, file.Name, "info", line, true)
	})
	saveCtx, saveCancel := context.WithTimeout(context.Background(), 2*time.Minute)
	local, saveErr := a.copyCompileLog(saveCtx, client, logPath)
	saveCancel()
	note := compileLogNote(logPath, local, saveErr)
	a.buildLog(plan.device.ID, file.Name, "info", note, false)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		a.buildLog(plan.device.ID, file.Name, "error", "编译失败: "+err.Error(), false)
		return fmt.Errorf("编译 %s 失败: %w", file.Name, err)
	}
	a.buildLog(plan.device.ID, file.Name, "info", "编译完成", false)
	return nil
}

// compileLogPath is under the project on the compile server. The name is one file and one run.
func compileLogPath(projectPath, fileName string, now time.Time) string {
	var b strings.Builder
	for _, r := range fileName {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
			b.WriteRune(r)
		default:
			b.WriteByte('_')
		}
	}
	safe := b.String()
	if safe == "" || safe == "." || safe == ".." {
		safe = "build"
	}
	name := safe + "-" + now.Format("20060102-150405.000") + ".log"
	return path.Join(projectPath, ".logstool-compile", name)
}

// compileScript uses moduleDir when it is a directory, otherwise workDir.
// An empty moduleDir means workDir was explicitly selected.
// The script exits with the command status, not the status of tee.
func compileScript(workDir, moduleDir, command, logPath string) string {
	status := remote.ShellQuote(logPath + ".status")
	log := remote.ShellQuote(logPath)
	quoted := remote.ShellQuote(command)
	return strings.Join([]string{
		"mkdir -p -- " + remote.ShellQuote(path.Dir(logPath)) + " || exit 1",
		"status_file=" + status,
		"rm -f -- \"$status_file\"",
		"printf '%s\\n' " + remote.ShellQuote("logstool compile") + " " + remote.ShellQuote(command) + " >> " + log,
		"{",
		"(",
		"work_dir=" + remote.ShellQuote(workDir),
		"module_dir=" + remote.ShellQuote(moduleDir),
		"if [ -n \"$module_dir\" ] && [ -d \"$module_dir\" ]; then work_dir=$module_dir; fi",
		"cd -- \"$work_dir\" || exit 1",
		"printf '编译目录: %s\\n' \"$PWD\"",
		"if command -v stdbuf >/dev/null 2>&1; then",
		"stdbuf -oL -eL sh -c " + quoted,
		"else",
		"sh -c " + quoted,
		"fi",
		")",
		"echo $? > \"$status_file\"",
		"} 2>&1 | if command -v stdbuf >/dev/null 2>&1; then stdbuf -oL tee -a " + log + "; else tee -a " + log + "; fi",
		"status=$(cat \"$status_file\" 2>/dev/null || echo 1)",
		"rm -f -- \"$status_file\"",
		"exit \"$status\"",
		"",
	}, "\n")
}

func compileLogNote(remotePath, local string, saveErr error) string {
	if local != "" && saveErr == nil {
		return "过程日志 已保存到 " + local + "，服务器副本 " + remotePath
	}
	if saveErr != nil {
		return "过程日志 服务器副本 " + remotePath + "，复制到本地失败: " + saveErr.Error()
	}
	return "过程日志 服务器副本 " + remotePath
}

func (a *App) copyCompileLog(ctx context.Context, client *ssh.Client, remotePath string) (string, error) {
	if strings.TrimSpace(a.execDir) == "" {
		return "", errors.New("没有本地目录")
	}
	dir := filepath.Join(a.execDir, "build-logs")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	local := filepath.Join(dir, path.Base(remotePath))
	f, err := os.OpenFile(local, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		return "", err
	}
	defer f.Close()
	if _, err := remote.StreamFile(ctx, client, remotePath, func(body io.Reader) (int64, error) {
		return io.Copy(f, body)
	}); err != nil {
		return "", err
	}
	return local, nil
}

func (a *App) publishFile(ctx context.Context, src, dst *ssh.Client, plan buildPlan, target publishTarget, file config.BuildFile, published config.PublishFile) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	device := target.device
	a.buildLog(device.ID, file.Name, "info", "发布阶段 "+published.Stage, false)
	if plan.backup {
		if err := a.backupPublished(ctx, dst, device.ID, file.Name, published); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			a.buildLog(device.ID, file.Name, "error", "备份失败: "+err.Error(), false)
			return fmt.Errorf("备份 %s@%s 失败: %w", file.Name, device.ID, err)
		}
	}
	source, err := a.resolvePublishedSource(ctx, src, plan.builder.ProjectPath, file)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		a.buildLog(device.ID, file.Name, "error", "读取产物失败: "+err.Error(), false)
		return fmt.Errorf("发布 %s 到 %s 失败: %w", file.Name, device.ID, err)
	}
	a.buildLog(device.ID, file.Name, "info", "发布产物 "+source, false)
	if sameEndpoint(plan.device, device) && path.Clean(source) == path.Clean(published.Path) {
		return a.finishPublish(ctx, dst, plan, target, file, published, "发布文件已在目标路径")
	}
	if sameEndpoint(plan.device, device) {
		script := "mkdir -p -- " + remote.ShellQuote(path.Dir(published.Path)) + " && cp -a -- " + remote.ShellQuote(source) + " " + remote.ShellQuote(published.Path) + " && chmod 755 -- " + remote.ShellQuote(published.Path)
		if err := remote.RunShell(ctx, dst, script, nil); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			a.buildLog(device.ID, file.Name, "error", "复制产物失败: "+err.Error(), false)
			return fmt.Errorf("发布 %s 到 %s 失败: %w", file.Name, device.ID, err)
		}
		return a.finishPublish(ctx, dst, plan, target, file, published, "已发布到 "+published.Path)
	}
	reader, writer := io.Pipe()
	copyErr := make(chan error, 1)
	go func() {
		defer writer.Close()
		_, err := remote.StreamFile(ctx, src, source, func(body io.Reader) (int64, error) {
			return io.Copy(writer, body)
		})
		copyErr <- err
	}()
	uploadErr := remote.Upload(ctx, dst, published.Path, reader)
	_ = reader.Close()
	if err := <-copyErr; err != nil && uploadErr == nil {
		uploadErr = err
	}
	if uploadErr != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		a.buildLog(device.ID, file.Name, "error", "传输产物失败: "+uploadErr.Error(), false)
		return fmt.Errorf("发布 %s 到 %s 失败: %w", file.Name, device.ID, uploadErr)
	}
	return a.finishPublish(ctx, dst, plan, target, file, published, "已发布到 "+published.Path)
}

func (a *App) finishPublish(ctx context.Context, dst *ssh.Client, plan buildPlan, target publishTarget, file config.BuildFile, published config.PublishFile, message string) error {
	a.buildLog(target.device.ID, file.Name, "saved", message, false)
	return a.restartPublished(ctx, dst, plan, target, file, published)
}

func (a *App) restartPublished(ctx context.Context, dst *ssh.Client, plan buildPlan, target publishTarget, file config.BuildFile, published config.PublishFile) error {
	if !shouldRestart(plan.restart, plan.selections, target.config, target.device.ID, file.Name, published) {
		return nil
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	a.buildLog(target.device.ID, file.Name, "info", "结束进程 "+path.Base(published.Path)+"，等待系统拉起", false)
	var lines []string
	err := remote.RunShell(ctx, dst, restartScript(published.Path), func(line string) {
		lines = append(lines, line)
		a.buildLog(target.device.ID, file.Name, "info", line, true)
	})
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		detail := err.Error()
		if len(lines) > 0 {
			detail = strings.Join(lines, "; ")
		}
		a.buildLog(target.device.ID, file.Name, "error", "重启进程失败: "+detail, false)
		return fmt.Errorf("重启 %s@%s 失败: %s", file.Name, target.device.ID, detail)
	}
	return nil
}

// resolvePublishedSource returns the regular file to copy.
// Profiles store the module directory in path. make build writes the binary
// under path/build, for example /root/ipam/app/interface/ipplus/build/ipplus.
// An explicit file path is used as-is.
func (a *App) resolvePublishedSource(ctx context.Context, client *ssh.Client, projectPath string, file config.BuildFile) (string, error) {
	source := path.Join(projectPath, file.Path)
	var lines []string
	err := remote.RunShell(ctx, client, resolveArtifactScript(source, file.Name), func(line string) {
		lines = append(lines, line)
	})
	if err != nil {
		if len(lines) > 0 {
			return "", errors.New(strings.Join(lines, "; "))
		}
		return "", err
	}
	if len(lines) != 1 || lines[0] == "" {
		return "", fmt.Errorf("无法确定产物路径 %s", source)
	}
	return lines[0], nil
}

func resolveArtifactScript(source, name string) string {
	return strings.Join([]string{
		"src=" + remote.ShellQuote(source),
		"name=" + remote.ShellQuote(name),
		"if [ -f \"$src\" ]; then printf '%s\\n' \"$src\"; exit 0; fi",
		"if [ ! -d \"$src\" ]; then printf '产物不存在: %s\\n' \"$src\" >&2; exit 1; fi",
		"dir=\"$src/build\"",
		"if [ ! -d \"$dir\" ]; then printf '编译产物目录不存在: %s\\n' \"$dir\" >&2; exit 1; fi",
		"base=$(basename -- \"$src\")",
		"for candidate in \"$dir/$name\" \"$dir/$base\" \"$dir/${name}_tmp\" \"$dir/${base}_tmp\"; do",
		"if [ -f \"$candidate\" ]; then printf '%s\\n' \"$candidate\"; exit 0; fi",
		"done",
		"only=",
		"count=0",
		"while IFS= read -r candidate; do",
		"[ -n \"$candidate\" ] || continue",
		"count=$((count+1))",
		"only=$candidate",
		"[ \"$count\" -le 1 ] || break",
		"done <<EOF",
		"$(find \"$dir\" -maxdepth 2 -type f 2>/dev/null)",
		"EOF",
		"if [ \"$count\" -eq 1 ]; then printf '%s\\n' \"$only\"; exit 0; fi",
		"printf '编译产物目录中未找到可发布文件: %s\\n' \"$dir\" >&2",
		"exit 1",
		"",
	}, "\n")
}

func (a *App) backupPublished(ctx context.Context, client *ssh.Client, deviceID, fileName string, published config.PublishFile) error {
	dir := config.BackupDir(published)
	a.buildLog(deviceID, fileName, "info", "备份到 "+dir, false)
	if err := remote.RunShell(ctx, client, "mkdir -p -- "+remote.ShellQuote(dir), nil); err != nil {
		return err
	}
	var listed []string
	err := remote.RunShell(ctx, client, "find "+remote.ShellQuote(dir)+" -maxdepth 1 -type f -name "+remote.ShellQuote(fileName+".bak.*")+" -printf '%f\\n'", func(line string) {
		line = strings.TrimSpace(line)
		if line != "" {
			listed = append(listed, line)
		}
	})
	if err != nil {
		return err
	}
	for _, name := range config.BackupsToDrop(listed, backupKeep) {
		if err := remote.RunShell(ctx, client, "rm -f -- "+remote.ShellQuote(path.Join(dir, name)), nil); err != nil {
			return err
		}
		a.buildLog(deviceID, fileName, "info", "删除最早备份 "+name, false)
	}
	stamp := time.Now().Format("20060102-150405.000")
	dest := path.Join(dir, fileName+".bak."+stamp)
	script := "if [ -e " + remote.ShellQuote(published.Path) + " ]; then cp -a -- " + remote.ShellQuote(published.Path) + " " + remote.ShellQuote(dest) + "; fi"
	return remote.RunShell(ctx, client, script, nil)
}

func (a *App) buildLog(node, file, kind, message string, stream bool) {
	a.emit(Progress{Kind: kind, Node: node, File: file, Message: message, Stream: stream, Phase: "build"})
}

func sameEndpoint(a, b config.Device) bool {
	return a.Host == b.Host && a.Port == b.Port
}
