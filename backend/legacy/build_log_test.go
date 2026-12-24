package legacy

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
)

func TestCompileScriptSavesStdoutAndKeepsStatus(t *testing.T) {
	dir := t.TempDir()
	project := filepath.Join(dir, "project")
	if err := os.Mkdir(project, 0700); err != nil {
		t.Fatal(err)
	}
	logPath := compileLogPath(project, "dhcp api", time.Date(2026, 11, 2, 15, 4, 5, 0, time.UTC))
	if !strings.Contains(logPath, "/.logstool-compile/dhcp_api-20261102-150405.000.log") {
		t.Fatalf("log path: %s", logPath)
	}
	script := compileScript(project, "", "printf 'make line\\n'; printf '>> 编译成功\\n' >&2; exit 3", logPath)
	cmd := exec.Command("sh", "-c", script)
	out, err := cmd.CombinedOutput()
	if cmd.ProcessState == nil || cmd.ProcessState.ExitCode() != 3 {
		t.Fatalf("exit err=%v out=%s", err, out)
	}
	body, readErr := os.ReadFile(logPath)
	if readErr != nil {
		t.Fatal(readErr)
	}
	text := string(body)
	for _, want := range []string{"logstool compile", "make line", ">> 编译成功"} {
		if !strings.Contains(text, want) {
			t.Fatalf("log missing %q:\n%s", want, text)
		}
	}
	captured := string(out)
	if !strings.Contains(captured, "make line") || !strings.Contains(captured, ">> 编译成功") {
		t.Fatalf("tee did not pass output to the tool:\n%s", captured)
	}
	if _, statErr := os.Stat(logPath + ".status"); !os.IsNotExist(statErr) {
		t.Fatalf("status file left behind: %v", statErr)
	}
}

func TestBuildConfiguredSSHConcurrentFiles(t *testing.T) {
	root := t.TempDir()
	for _, failSecond := range []bool{false, true} {
		t.Run(fmt.Sprintf("failSecond=%v", failSecond), func(t *testing.T) {
			dir, err := os.MkdirTemp(root, "compile-")
			if err != nil {
				t.Fatal(err)
			}
			project := filepath.Join(dir, "project")
			for _, name := range []string{"a", "b"} {
				if err := os.MkdirAll(filepath.Join(project, name), 0700); err != nil {
					t.Fatal(err)
				}
			}
			// Only the local test SSH server executes these test-generated commands.
			host := fakeLogHost{exec: func(command string, ch ssh.Channel) uint32 {
				cmd := exec.Command("sh", "-c", command)
				cmd.Stdout, cmd.Stderr = ch, ch.Stderr()
				if err := cmd.Run(); err != nil {
					if cmd.ProcessState != nil {
						return uint32(cmd.ProcessState.ExitCode())
					}
					return 255
				}
				return 0
			}}
			signer := testHostSigner(t)
			address, port := listenLogHost(t, signer, host)
			sshDir := filepath.Join(dir, "ssh")
			manager, err := remote.NewManager(sshDir)
			if err != nil {
				t.Fatal(err)
			}
			device := config.Device{ID: "builder", Host: address, Port: port, User: "root"}
			trustTestHost(t, sshDir, net.JoinHostPort(address, strconv.Itoa(port)), signer.PublicKey())
			if err := config.WriteDevices(dir, []config.Device{device}); err != nil {
				t.Fatal(err)
			}
			files := []config.BuildFile{}
			for i, name := range []string{"a", "b"} {
				other := []string{"b", "a"}[i]
				status := 0
				if i == 1 && failSecond {
					status = 7
				}
				// A bounded rendezvous fails if the two files are compiled sequentially.
				command := fmt.Sprintf(`touch ../%s.ready
i=0
while [ ! -f ../%s.ready ] && [ "$i" -lt 100 ]; do sleep 0.02; i=$((i+1)); done
test -f ../%s.ready || exit 9
printf 'cwd=%%s\n' "$PWD"
printf '%s stderr\n' >&2
exit %d`, name, other, other, name, status)
				file := config.BuildFile{Name: name, Path: name + "/output", WorkDir: name, Command: command}
				if i == 0 {
					// Existing user profiles put the module directory in path.
					file.Path, file.WorkDir = name, ""
				}
				files = append(files, file)
			}
			profile := config.BuildConfig{Builder: config.BuilderConfig{Device: device.ID, ProjectPath: project, Branch: "main", Files: files}}
			if err := config.SaveBuild(dir, "test.build.yaml", profile, []config.Device{device}); err != nil {
				t.Fatal(err)
			}
			app := NewApp(dir, "", manager)
			var mu sync.Mutex
			var events []Progress
			app.SetEmitter(func(_ string, payload any) {
				if p, ok := payload.(Progress); ok {
					mu.Lock()
					events = append(events, p)
					mu.Unlock()
				}
			})
			err = app.Build(BuildRequest{Builder: "test.build.yaml", Files: []string{"a", "b"}})
			if (err != nil) != failSecond || (failSecond && !strings.Contains(err.Error(), "status 7")) {
				t.Fatalf("build error = %v", err)
			}
			mu.Lock()
			defer mu.Unlock()
			for _, name := range []string{"a", "b"} {
				var streamed, saved, failed bool
				for _, p := range events {
					if p.File != name {
						continue
					}
					streamed = streamed || (p.Stream && strings.Contains(p.Message, "cwd="+filepath.Join(project, name)))
					saved = saved || p.Kind == "saved"
					failed = failed || p.Kind == "error"
				}
				wantFail := name == "b" && failSecond
				if !streamed || saved == wantFail || failed != wantFail {
					t.Fatalf("file %s: streamed=%v saved=%v failed=%v", name, streamed, saved, failed)
				}
				logs, _ := filepath.Glob(filepath.Join(dir, "build-logs", name+"-*.log"))
				if len(logs) != 1 {
					t.Fatalf("file %s logs: %v", name, logs)
				}
				body, err := os.ReadFile(logs[0])
				if err != nil || !strings.Contains(string(body), "cwd="+filepath.Join(project, name)) || !strings.Contains(string(body), name+" stderr") {
					t.Fatalf("captured log: %s, %v", body, err)
				}
			}
		})
	}
}

func TestCompileScriptMissingDirectoryIsCaptured(t *testing.T) {
	dir := t.TempDir()
	log := filepath.Join(dir, "logs", "compile.log")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "sh", "-c", compileScript(filepath.Join(dir, "missing"), "", "echo should-not-run", log)).CombinedOutput()
	if err == nil || strings.Contains(string(out), "should-not-run") {
		t.Fatalf("out=%s err=%v", out, err)
	}
	body, err := os.ReadFile(log)
	if err != nil || !strings.Contains(string(body), "cd:") {
		t.Fatalf("directory error missing from log: %s %v", body, err)
	}
}

func TestCompileScriptBuildsModuleInsteadOfRootTarget(t *testing.T) {
	project := t.TempDir()
	module := filepath.Join(project, "app", "interface", "dhcp")
	if err := os.MkdirAll(module, 0700); err != nil {
		t.Fatal(err)
	}
	// At the root, make's implicit rule only copies build.sh into build.
	if err := os.WriteFile(filepath.Join(project, "build.sh"), []byte("echo not-a-compile\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(module, "Makefile"), []byte(".PHONY: build\nbuild:\n\tmkdir -p build\n\tprintf compiled > build/dhcp\n"), 0600); err != nil {
		t.Fatal(err)
	}
	log := filepath.Join(project, "logs", "dhcp.log")
	out, err := exec.Command("sh", "-c", compileScript(project, module, "rm -rf build && make build", log)).CombinedOutput()
	if err != nil {
		t.Fatalf("compile: %s %v", out, err)
	}
	artifact, err := os.ReadFile(filepath.Join(module, "build", "dhcp"))
	if err != nil || string(artifact) != "compiled" {
		t.Fatalf("module was not built: %q %v", artifact, err)
	}
	if _, err := os.Stat(filepath.Join(project, "build")); !os.IsNotExist(err) {
		t.Fatalf("root build target was executed: %v", err)
	}
	if !strings.Contains(string(out), "编译目录: "+module) {
		t.Fatalf("working directory missing: %s", out)
	}
}

func TestCompileLogNotePrefersLocalCopy(t *testing.T) {
	got := compileLogNote("/src/.logstool-compile/dhcp.log", "/opt/build-logs/dhcp.log", nil)
	if !strings.Contains(got, "已保存到 /opt/build-logs/dhcp.log") || !strings.HasPrefix(got, "过程日志 ") {
		t.Fatalf("note: %s", got)
	}
}

func TestResolveArtifactScriptFindsModuleOutput(t *testing.T) {
	root := t.TempDir()
	run := func(source, name string) (string, error) {
		cmd := exec.Command("sh", "-c", resolveArtifactScript(source, name))
		out, err := cmd.CombinedOutput()
		return strings.TrimSpace(string(out)), err
	}
	file := filepath.Join(root, "bin", "api")
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("file"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := run(file, "api"); err != nil || got != file {
		t.Fatalf("explicit file: %q %v", got, err)
	}
	module := filepath.Join(root, "app", "interface", "ipplus")
	if err := os.MkdirAll(filepath.Join(module, "build"), 0700); err != nil {
		t.Fatal(err)
	}
	// UPX leaves ipplus_tmp beside the module. The compiled file is under build/.
	if err := os.WriteFile(filepath.Join(module, "ipplus_tmp"), []byte("stale"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := run(module, "ipplus"); err == nil {
		t.Fatal("module-root temp file was treated as the artifact")
	}
	packed := filepath.Join(module, "build", "ipplus_tmp")
	if err := os.WriteFile(packed, []byte("tmp"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := run(module, "ipplus"); err != nil || got != packed {
		t.Fatalf("build temp: %q %v", got, err)
	}
	binary := filepath.Join(module, "build", "ipplus")
	if err := os.WriteFile(binary, []byte("bin"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := run(module, "ipplus"); err != nil || got != binary {
		t.Fatalf("build output: %q %v", got, err)
	}
	other := filepath.Join(root, "probe")
	if err := os.MkdirAll(filepath.Join(other, "build", "linux"), 0700); err != nil {
		t.Fatal(err)
	}
	only := filepath.Join(other, "build", "linux", "server_ipplus_probe")
	if err := os.WriteFile(only, []byte("one"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := run(other, "probe-interface"); err != nil || got != only {
		t.Fatalf("single build file: %q %v", got, err)
	}
}

func TestPublishReadsBinaryInsideModuleDirectory(t *testing.T) {
	dir := t.TempDir()
	project := filepath.Join(dir, "project")
	module := filepath.Join(project, "app", "interface", "dhcp")
	if err := os.MkdirAll(module, 0700); err != nil {
		t.Fatal(err)
	}
	makefile := ".PHONY: build\nbuild:\n\tmkdir -p build\n\tprintf 'dhcp-bin' > build/dhcp\n"
	if err := os.WriteFile(filepath.Join(module, "Makefile"), []byte(makefile), 0600); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dir, "package", "server_ipplus_dhcp")
	execLocal := func(command string, ch ssh.Channel) uint32 {
		cmd := exec.Command("sh", "-c", command)
		cmd.Stdin, cmd.Stdout, cmd.Stderr = ch, ch, ch.Stderr()
		if err := cmd.Run(); err != nil {
			if cmd.ProcessState != nil {
				return uint32(cmd.ProcessState.ExitCode())
			}
			return 255
		}
		return 0
	}
	signer := testHostSigner(t)
	buildHost, buildPort := listenLogHost(t, signer, fakeLogHost{exec: execLocal})
	publishHost, publishPort := listenLogHost(t, signer, fakeLogHost{exec: execLocal})
	sshDir := filepath.Join(dir, "ssh")
	manager, err := remote.NewManager(sshDir)
	if err != nil {
		t.Fatal(err)
	}
	builder := config.Device{ID: "builder", Host: buildHost, Port: buildPort, User: "root"}
	publisher := config.Device{ID: "publisher", Host: publishHost, Port: publishPort, User: "root"}
	trustTestHost(t, sshDir, net.JoinHostPort(buildHost, strconv.Itoa(buildPort)), signer.PublicKey())
	trustTestHost(t, sshDir, net.JoinHostPort(publishHost, strconv.Itoa(publishPort)), signer.PublicKey())
	devices := []config.Device{builder, publisher}
	if err := config.WriteDevices(dir, devices); err != nil {
		t.Fatal(err)
	}
	profile := config.BuildConfig{
		Builder: config.BuilderConfig{
			Device: builder.ID, ProjectPath: project, Branch: "main",
			Files: []config.BuildFile{{Name: "dhcp", Path: "app/interface/dhcp", Command: "rm -rf build && make build"}},
		},
		Server: config.ServerConfig{Nodes: []config.PublishNode{{
			Device: publisher.ID,
			Files:  []config.PublishFile{{Name: "dhcp", Stage: "替换文件", Path: dest}},
		}}},
	}
	if err := config.SaveBuild(dir, "lab.build.yaml", profile, devices); err != nil {
		t.Fatal(err)
	}
	app := NewApp(dir, "", manager)
	if err := app.Build(BuildRequest{Builder: "lab.build.yaml", Files: []string{"dhcp"}, Servers: []string{"lab.build.yaml"}, Restart: true}); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(dest)
	if err != nil || string(body) != "dhcp-bin" {
		t.Fatalf("published artifact = %q, %v", body, err)
	}
	info, err := os.Stat(dest)
	if err != nil || info.Mode().Perm()&0111 != 0111 {
		t.Fatalf("published mode = %v, %v", info.Mode().Perm(), err)
	}
}

func TestPrepareBuildCombinedProfile(t *testing.T) {
	dir := t.TempDir()
	devices := []config.Device{{ID: "compile", Host: "192.0.2.1", Port: 22, User: "root"}, {ID: "publish", Host: "192.0.2.2", Port: 22, User: "root"}}
	if err := config.WriteDevices(dir, devices); err != nil {
		t.Fatal(err)
	}
	cfg := config.BuildConfig{Builder: config.BuilderConfig{Device: "compile", ProjectPath: "/project", Branch: "release", Files: []config.BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}}, Server: config.ServerConfig{Nodes: []config.PublishNode{{Device: "publish", Files: []config.PublishFile{{Name: "app", Stage: "部署", Path: "/opt/app", BackupPath: "/backup"}}}}}}
	if err := config.SaveBuild(dir, "release.build.yaml", cfg, devices); err != nil {
		t.Fatal(err)
	}
	app := NewApp(dir, "", nil)
	plan, err := app.prepareBuild(BuildRequest{Builder: "release.build.yaml", Files: []string{"app"}, Servers: []string{"release.build.yaml"}, Backup: true})
	if err != nil {
		t.Fatal(err)
	}
	if plan.device.ID != "compile" || plan.builder.Branch != "release" || len(plan.groups) != 1 || len(plan.groups[0].Outputs) != 1 || plan.groups[0].Outputs[0].Name != "app" || len(plan.targets) != 1 || plan.targets[0].device.ID != "publish" || plan.targets[0].files["app"].BackupPath != "/backup" || !plan.backup {
		t.Fatalf("unexpected merged execution plan: %+v", plan)
	}
	if _, err := app.prepareBuild(BuildRequest{Builder: "release.build.yaml", Files: []string{"missing"}, Servers: []string{"release.build.yaml"}}); err == nil {
		t.Fatal("missing compile output accepted")
	}
}

func TestPrepareBuildPublishesToPickedDevices(t *testing.T) {
	dir := t.TempDir()
	devices := []config.Device{{ID: "compile", Host: "192.0.2.1", Port: 22, User: "root"}, {ID: "edge-a", Host: "192.0.2.2", Port: 22, User: "root"}, {ID: "edge-b", Host: "192.0.2.3", Port: 22, User: "root"}}
	if err := config.WriteDevices(dir, devices); err != nil {
		t.Fatal(err)
	}
	cfg := config.BuildConfig{Builder: config.BuilderConfig{Device: "compile", ProjectPath: "/project", Branch: "release", Files: []config.BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}}, Server: config.ServerConfig{Files: []config.PublishFile{{Name: "app", Stage: "部署", Path: "/opt/app"}}}}
	if err := config.SaveBuild(dir, "release.build.yaml", cfg, devices); err != nil {
		t.Fatal("publish files without nodes must save", err)
	}
	if names, err := NewApp(dir, "", nil).ListProfiles(config.RoleServer); err != nil || len(names) != 1 {
		t.Fatalf("profile with publish files must be listed: %v %v", names, err)
	}
	app := NewApp(dir, "", nil)
	plan, err := app.prepareBuild(BuildRequest{Mode: "publish", Builder: "release.build.yaml", Files: []string{"app"}, Servers: []string{"release.build.yaml"}, Devices: []string{"edge-b", "edge-a"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.targets) != 2 || plan.targets[0].device.ID != "edge-b" || plan.targets[1].device.ID != "edge-a" || plan.targets[1].files["app"].Path != "/opt/app" {
		t.Fatalf("targets %+v", plan.targets)
	}
	if _, err := app.prepareBuild(BuildRequest{Mode: "publish", Builder: "release.build.yaml", Files: []string{"app"}, Servers: []string{"release.build.yaml"}}); err == nil || !strings.Contains(err.Error(), "请选择发布节点") {
		t.Fatalf("publish without nodes: %v", err)
	}
	if _, err := app.prepareBuild(BuildRequest{Mode: "publish", Builder: "release.build.yaml", Files: []string{"app"}, Servers: []string{"release.build.yaml"}, Devices: []string{"missing"}}); err == nil {
		t.Fatal("unknown publish node accepted")
	}
}

func TestPrepareBuildActionModes(t *testing.T) {
	dir := t.TempDir()
	devices := []config.Device{{ID: "compile", Host: "192.0.2.1", Port: 22, User: "root"}, {ID: "publish", Host: "192.0.2.2", Port: 22, User: "root"}}
	if err := config.WriteDevices(dir, devices); err != nil {
		t.Fatal(err)
	}
	cfg := config.BuildConfig{Builder: config.BuilderConfig{Device: "compile", ProjectPath: "/project", Branch: "release", Files: []config.BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}}, Server: config.ServerConfig{Nodes: []config.PublishNode{{Device: "publish", Files: []config.PublishFile{{Name: "app", Stage: "部署", Path: "/opt/app"}}}}}}
	if err := config.SaveBuild(dir, "release.build.yaml", cfg, devices); err != nil {
		t.Fatal(err)
	}
	app := NewApp(dir, "", nil)
	both, err := app.prepareBuild(BuildRequest{Mode: "both", Builder: "release.build.yaml", Files: []string{"app"}, Servers: []string{"release.build.yaml"}, Restore: true})
	if err != nil || both.skipCompile || !both.restore || len(both.targets) != 1 {
		t.Fatalf("both = %+v, %v", both, err)
	}
	publish, err := app.prepareBuild(BuildRequest{Mode: "publish", Builder: "release.build.yaml", Files: []string{"app"}, Servers: []string{"release.build.yaml"}, Restore: true})
	if err != nil || !publish.skipCompile || publish.restore || len(publish.groups) != 1 {
		t.Fatalf("publish = %+v, %v", publish, err)
	}
	compile, err := app.prepareBuild(BuildRequest{Mode: "compile", Builder: "release.build.yaml", Files: []string{"app"}, Restore: true})
	if err != nil || compile.skipCompile || !compile.restore || len(compile.targets) != 0 {
		t.Fatalf("compile = %+v, %v", compile, err)
	}
	if _, err := app.prepareBuild(BuildRequest{Mode: "publish", Builder: "release.build.yaml", Files: []string{"app"}}); err == nil {
		t.Fatal("publish without a target accepted")
	}
	if _, err := app.prepareBuild(BuildRequest{Mode: "compile", Builder: "release.build.yaml", Files: []string{"app"}, Servers: []string{"release.build.yaml"}}); err == nil {
		t.Fatal("compile with a publish target accepted")
	}
	if _, err := app.prepareBuild(BuildRequest{Mode: "both", Builder: "release.build.yaml", Files: []string{"app"}}); err == nil {
		t.Fatal("compile-and-publish without a target accepted")
	}
	if _, err := app.prepareBuild(BuildRequest{Mode: "ship", Builder: "release.build.yaml", Files: []string{"app"}}); err == nil {
		t.Fatal("unknown action accepted")
	}
	if ResultText(BuildRequest{Mode: "publish"}, false) != "发布完成" || ResultText(BuildRequest{Mode: "compile"}, true) != "编译已取消" || ResultText(BuildRequest{}, false) != "编译完成" {
		t.Fatal("unexpected result text")
	}
}
