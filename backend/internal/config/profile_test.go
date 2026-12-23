package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestComposeConfigNameUsesFixedSuffix(t *testing.T) {
	name, err := ComposeConfigName("site", RoleLogger)
	if err != nil || name != "site.log.yaml" {
		t.Fatalf("%v %s", err, name)
	}
	if _, err := ComposeConfigName("site.yaml", RoleBuilder); err == nil {
		t.Fatal("prefix must not include a suffix")
	}
	if _, err := ComposeConfigName("../site", RoleServer); err == nil {
		t.Fatal("prefix must stay inside one path segment")
	}
	if ConfigRole("site.builder.yaml") != RoleBuilder || ConfigPrefix("site.builder.yaml") != "site" {
		t.Fatal(ConfigRole("site.builder.yaml"))
	}
	if !IsLoggerName("config.yaml") || IsLoggerName("app.builder.yaml") || IsLoggerName("app.server.yml") {
		t.Fatal("legacy yaml stays a logger config")
	}
}

func TestStartupSkipsBuilderAndServerFiles(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"a.builder.yaml", "b.server.yaml", "c.build.yaml", "d.sync.yaml", "e.dhcp.yaml", "kept.logger.yaml"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x: 1\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	got, err := ResolveStartupFile(dir, "")
	if err != nil || got != "kept.logger.yaml" {
		t.Fatalf("%v %s", err, got)
	}
	if _, err := ResolveStartupFile(dir, "a.builder.yaml"); err == nil {
		t.Fatal("builder file must not open as the logger config")
	}
}

func TestDevicesRoundTripAndNodeReference(t *testing.T) {
	dir := t.TempDir()
	devices := []Device{{ID: "lab", Host: "192.0.2.10", User: "root", Fingerprint: "SHA256:abc"}}
	if err := WriteDevices(dir, devices); err != nil {
		t.Fatal(err)
	}
	loaded, err := ReadDevices(dir)
	if err != nil || len(loaded) != 1 || loaded[0].Port != 22 || loaded[0].Fingerprint != "SHA256:abc" {
		t.Fatalf("%v %+v", err, loaded)
	}
	cfg := Config{Nodes: []Node{{Alias: "n1", Host: "198.51.100.8", Port: 22, User: "root", Timezone: "Local", Device: "lab"}}}
	if err := ApplyDevices(&cfg, loaded); err != nil {
		t.Fatal(err)
	}
	if cfg.Nodes[0].Host != "192.0.2.10" || cfg.Nodes[0].User != "root" {
		t.Fatalf("%+v", cfg.Nodes[0])
	}
	bare := Config{Nodes: []Node{{Alias: "old", Host: "192.0.2.20", Port: 22, User: "root", Timezone: "Local"}}}
	if err := ApplyDevices(&bare, loaded); err != nil || bare.Nodes[0].Host != "192.0.2.20" {
		t.Fatalf("legacy host changed: %v %+v", err, bare.Nodes[0])
	}
}

func TestBuilderAndServerProfiles(t *testing.T) {
	dir := t.TempDir()
	devices := []Device{{ID: "build", Host: "192.0.2.11"}, {ID: "prod", Host: "192.0.2.12"}}
	if err := WriteDevices(dir, devices); err != nil {
		t.Fatal(err)
	}
	devices, _ = ReadDevices(dir)
	builder := BuilderConfig{
		Device: "build", ProjectPath: "/opt/src/app", Branch: "release/1.0",
		Files: []BuildFile{{Name: "api", Path: "bin/api", WorkDir: "services/api", Command: "go build -o bin/api ./cmd/api"}},
	}
	if err := SaveBuilder(dir, "app.builder.yaml", builder, devices); err != nil {
		t.Fatal(err)
	}
	loaded, err := LoadBuilder(filepath.Join(dir, "app.builder.yaml"))
	if err != nil || loaded.Files[0].Command == "" || loaded.Files[0].WorkDir != "services/api" || loaded.Branch != "release/1.0" {
		t.Fatalf("%v %+v", err, loaded)
	}
	server := ServerConfig{Nodes: []PublishNode{{
		Device: "prod",
		Files: []PublishFile{
			{Name: "api", Stage: "替换二进制", Path: "/usr/local/bin/api"},
			{Name: "dhcp", Stage: "替换二进制", Path: "/usr/local/bin/dhcp", BackupPath: "/var/backups/dhcp"},
		},
	}}}
	if err := SaveServer(dir, "prod.server.yaml", server, devices); err != nil {
		t.Fatal(err)
	}
	got, err := LoadServer(filepath.Join(dir, "prod.server.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if BackupDir(got.Nodes[0].Files[0]) != "/usr/local/bin" || BackupDir(got.Nodes[0].Files[1]) != "/var/backups/dhcp" {
		t.Fatalf("%+v", got.Nodes[0].Files)
	}
	data, err := os.ReadFile(filepath.Join(dir, "app.builder.yaml"))
	if err != nil || strings.Contains(string(data), "password") {
		t.Fatalf("builder file %s", data)
	}
}

func TestSharedPublishFilesKeepNodesToNames(t *testing.T) {
	dir := t.TempDir()
	devices := []Device{{ID: "a", Host: "192.0.2.1"}, {ID: "b", Host: "192.0.2.2"}}
	off := false
	server := ServerConfig{
		Files: []PublishFile{{Name: "api", Stage: "替换文件", Path: "/opt/api/", BackupPath: "/bak", Restart: &off}},
		Nodes: []PublishNode{
			{Device: "a", Files: []PublishFile{{Name: "api"}}},
			{Device: "b", Files: []PublishFile{{Name: "api", Stage: "旧", Path: "/srv/api"}}},
		},
	}
	if err := SaveServer(dir, "p.server.yaml", server, devices); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "p.server.yaml")
	data, _ := os.ReadFile(file)
	if !strings.Contains(string(data), "- api\n") {
		t.Fatalf("node entry not written as a name:\n%s", data)
	}
	got, err := LoadServer(file)
	if err != nil {
		t.Fatal(err)
	}
	shared, ok := got.Resolve(got.Nodes[0].Files[0])
	if !ok || shared.Path != "/opt/api" || shared.BackupPath != "/bak" || shared.RestartEnabled() {
		t.Fatalf("shared resolve %+v %v", shared, ok)
	}
	own, _ := got.Resolve(got.Nodes[1].Files[0])
	if own.Path != "/srv/api" || own.BackupPath != "" || !own.RestartEnabled() {
		t.Fatalf("node override %+v", own)
	}
	missing := ServerConfig{Nodes: []PublishNode{{Device: "a", Files: []PublishFile{{Name: "api"}}}}}
	if err := ValidateServer(&missing, devices); err == nil || !strings.Contains(err.Error(), "公共发布配置中没有这个文件") {
		t.Fatalf("missing shared entry: %v", err)
	}
	if err := os.WriteFile(file, []byte("nodes:\n  - device: a\n    files:\n      - name: api\n        bogus: 1\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadServer(file); err == nil {
		t.Fatal("unknown publish file field accepted")
	}
}

func TestPublishRestartDefaultsToEnabled(t *testing.T) {
	dir := t.TempDir()
	devices := []Device{{ID: "prod", Host: "192.0.2.12"}}
	off := false
	on := true
	server := ServerConfig{Nodes: []PublishNode{{
		Device: "prod",
		Files: []PublishFile{
			{Name: "api", Stage: "替换二进制", Path: "/usr/local/bin/api"},
			{Name: "dhcp", Stage: "替换二进制", Path: "/usr/local/bin/dhcp", Restart: &off},
			{Name: "worker", Stage: "替换二进制", Path: "/usr/local/bin/worker", Restart: &on},
		},
	}}}
	if err := SaveServer(dir, "prod.server.yaml", server, devices); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "prod.server.yaml")
	got, err := LoadServer(file)
	if err != nil {
		t.Fatal(err)
	}
	if !got.Nodes[0].Files[0].RestartEnabled() || got.Nodes[0].Files[0].Restart != nil {
		t.Fatalf("omitted restart changed: %+v", got.Nodes[0].Files[0])
	}
	if got.Nodes[0].Files[1].RestartEnabled() || got.Nodes[0].Files[2].Restart == nil || !*got.Nodes[0].Files[2].Restart {
		t.Fatalf("saved switches: %+v", got.Nodes[0].Files)
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	if strings.Count(text, "restart:") != 2 || !strings.Contains(text, "restart: false") || !strings.Contains(text, "restart: true") {
		t.Fatalf("yaml:\n%s", text)
	}
}

func TestBuilderCommandBlanks(t *testing.T) {
	devices := []Device{{ID: "build"}}
	base := func(command string) BuilderConfig {
		return BuilderConfig{Device: "build", ProjectPath: "/project", Branch: "main", Files: []BuildFile{{Name: "app", Path: "bin/app", Command: command}}}
	}
	empty := base("")
	if err := ValidateBuilder(&empty, devices); err != nil {
		t.Fatal(err)
	}
	missing := base("make VERSION={{版本}} OUT={{目标}}")
	if err := ValidateBuilder(&missing, devices); err == nil || !strings.Contains(err.Error(), "版本") || !strings.Contains(err.Error(), "目标") {
		t.Fatal(err)
	}
	invalid := base("make {{ }}")
	if err := ValidateBuilder(&invalid, devices); err == nil || !strings.Contains(err.Error(), "无效空位") {
		t.Fatal(err)
	}
}

func TestCompileGroupsKeepSharedOutputsTogether(t *testing.T) {
	devices := []Device{{ID: "build"}}
	cfg := BuilderConfig{Device: "build", ProjectPath: "/project", Branch: "main", Files: []BuildFile{
		{Command: "make build", WorkDir: "app/dhcp", Outputs: []BuildOutput{{Name: "dhcp", Path: "app/dhcp"}, {Name: "dhcp-worker", Path: "app/dhcp-worker"}}},
		{Name: "ipplus", Path: "app/ipplus", Command: "make build"},
	}}
	if err := ValidateBuilder(&cfg, devices); err != nil {
		t.Fatal(err)
	}
	groups, err := CompileGroups(cfg.Files, []string{"dhcp-worker", "ipplus"})
	if err != nil || len(groups) != 2 || groups[0].Command != "make build" || len(groups[0].Outputs) != 1 || groups[0].Outputs[0].Name != "dhcp-worker" || groups[1].Outputs[0].Name != "ipplus" {
		t.Fatalf("%v %v", groups, err)
	}
	both, err := CompileGroups(cfg.Files, []string{"dhcp", "dhcp-worker"})
	if err != nil || len(both) != 1 || len(both[0].Outputs) != 2 {
		t.Fatalf("%v %v", both, err)
	}
	dir := t.TempDir()
	saved := BuildConfig{Builder: cfg}
	if err := SaveBuild(dir, "shared.build.yaml", saved, devices); err != nil {
		t.Fatal(err)
	}
	text, err := os.ReadFile(filepath.Join(dir, "shared.build.yaml"))
	if err != nil || !strings.Contains(string(text), "outputs:") || strings.Contains(string(text), "\n        name: ipplus\n") && strings.Contains(string(text), "outputs:") == false {
		t.Fatalf("yaml:\n%s %v", text, err)
	}
	if strings.Count(string(text), "outputs:") != 1 {
		t.Fatalf("single product must keep the old shape:\n%s", text)
	}
}

func TestBuilderWorkDirectories(t *testing.T) {
	for _, tc := range []struct {
		dir, want string
		invalid   bool
	}{
		{"", "/project", false},
		{".", "/project", false},
		{"services/api", "/project/services/api", false},
		{"/opt/compiler", "/opt/compiler", false},
		{"../outside", "", true},
		{"bad\ncommand", "", true},
	} {
		t.Run(tc.dir, func(t *testing.T) {
			cfg := BuilderConfig{Device: "build", ProjectPath: "/project", Branch: "main", Files: []BuildFile{{Name: "app", Path: "bin/app", WorkDir: tc.dir, Command: "make"}}}
			err := ValidateBuilder(&cfg, []Device{{ID: "build"}})
			if (err != nil) != tc.invalid {
				t.Fatalf("validation: %v", err)
			}
			if !tc.invalid && cfg.Files[0].BuildDir(cfg.ProjectPath) != tc.want {
				t.Fatalf("directory: %s", cfg.Files[0].BuildDir(cfg.ProjectPath))
			}
		})
	}
}

func TestBackupsToDropKeepsNineBeforeTheNewOne(t *testing.T) {
	names := []string{
		"api.bak.20060102-150405.001",
		"api.bak.20060102-150405.002",
		"api.bak.20060102-150405.003",
		"api.bak.20060102-150405.004",
		"api.bak.20060102-150405.005",
		"api.bak.20060102-150405.006",
		"api.bak.20060102-150405.007",
		"api.bak.20060102-150405.008",
		"api.bak.20060102-150405.009",
		"api.bak.20060102-150405.010",
	}
	drop := BackupsToDrop(names, maxBackups)
	if len(drop) != 1 || drop[0] != names[0] {
		t.Fatalf("%v", drop)
	}
	if extra := BackupsToDrop(names[:3], maxBackups); extra != nil {
		t.Fatalf("%v", extra)
	}
}

func TestGroupedConfigSuffixCompatibility(t *testing.T) {
	for name, role := range map[string]string{"日志.log.yaml": RoleLogger, "old.logger.yaml": RoleLogger, "a.build.yaml": RoleBuild, "old.builder.yaml": RoleBuilder, "old.server.yml": RoleServer, "a.sync.YAML": RoleSync, "a.sync.yaml": RoleSync, "a.dhcp.yaml": RoleDHCP} {
		if ConfigRole(name) != role || ConfigPrefix(name) == name {
			t.Fatalf("%s: %s / %s", name, ConfigRole(name), ConfigPrefix(name))
		}
		if role != RoleLogger && IsLoggerName(name) {
			t.Fatalf("%s must not load as logs", name)
		}
	}
	for role, want := range map[string]string{RoleLogger: "测试.log.yaml", RoleBuild: "测试.build.yaml", RoleSync: "测试.sync.yaml", RoleDHCP: "测试.dhcp.yaml"} {
		name, err := ComposeConfigName("测试", role)
		if err != nil || name != want {
			t.Fatalf("%s %v", name, err)
		}
	}
}

func TestCombinedBuildProfileRoundTripAndValidation(t *testing.T) {
	dir := t.TempDir()
	devices := []Device{{ID: "compile", Host: "192.0.2.1", Port: 22, User: "root"}, {ID: "publish", Host: "192.0.2.2", Port: 22, User: "root"}}
	cfg := BuildConfig{
		Builder: BuilderConfig{Device: "compile", ProjectPath: "/project", Branch: "main", Files: []BuildFile{{Name: "app", Path: "bin/app", Command: "go build -o bin/app ."}}},
		Server:  ServerConfig{Nodes: []PublishNode{{Device: "publish", Files: []PublishFile{{Name: "app", Stage: "替换文件", Path: "/opt/app", BackupPath: "/backup"}}}}},
	}
	if err := SaveBuild(dir, "release.build.yaml", cfg, devices); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "release.build.yaml")
	original, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"builder:", "server:", "project_path:", "backup_path:"} {
		if !strings.Contains(string(original), field) {
			t.Fatalf("combined YAML missing %s", field)
		}
	}
	build, err := LoadBuilder(file)
	if err != nil || build.Device != "compile" || build.Files[0].Name != "app" {
		t.Fatalf("builder %+v %v", build, err)
	}
	server, err := LoadServer(file)
	if err != nil || len(server.Nodes) != 1 || server.Nodes[0].Files[0].BackupPath != "/backup" {
		t.Fatalf("server %+v %v", server, err)
	}
	cfg.Server.Nodes[0].Files[0].Name = "undefined"
	if err := SaveBuild(dir, "release.build.yaml", cfg, devices); err == nil {
		t.Fatal("undefined compiled file accepted")
	}
	after, _ := os.ReadFile(file)
	if string(after) != string(original) {
		t.Fatal("invalid combined save overwrote valid profile")
	}
	cfg.Server.Nodes = []PublishNode{}
	if err := SaveBuild(dir, "compile-only.build.yaml", cfg, devices); err != nil {
		t.Fatal("compile-only profile must be allowed", err)
	}
	if err := SaveBuilder(dir, "release.build.yaml", cfg.Builder, devices); err == nil {
		t.Fatal("flat builder must not overwrite combined YAML")
	}
}

func TestVersionedConfigNames(t *testing.T) {
	for _, prefix := range []string{"3.15.2.12P11", "版本3.15.2_P11-test"} {
		for role, suffix := range map[string]string{RoleLogger: "log", RoleSync: "sync", RoleBuild: "build", RoleDHCP: "dhcp"} {
			name, err := ComposeConfigName(prefix, role)
			if err != nil || name != prefix+"."+suffix+".yaml" {
				t.Fatalf("%s: %s %v", role, name, err)
			}
			if err := ValidateConfigName(name); err != nil {
				t.Fatal(err)
			}
			if ConfigPrefix(name) != prefix {
				t.Fatalf("version lost: %s", ConfigPrefix(name))
			}
		}
	}
	for _, prefix := range []string{"../escape", "a/b", "a\\b", ".version", "version.", "version..next", "version.YAML", "version.yml"} {
		if _, err := ComposeConfigName(prefix, RoleLogger); err == nil {
			t.Fatalf("invalid name accepted: %s", prefix)
		}
	}
}
