package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeviceNameAllowsIPChineseAndEnglish(t *testing.T) {
	devices := []Device{
		{ID: "10.2.19.71", Host: "10.2.19.71"},
		{ID: "机房A", Host: "192.0.2.10"},
		{ID: "edge-a", Host: "192.0.2.11"},
	}
	if err := ValidateDevices(devices); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"", "../escape", "a/b", "a\\b", "has space", ".."} {
		if err := ValidateDevices([]Device{{ID: id, Host: "192.0.2.10"}}); err == nil {
			t.Fatalf("accepted %q", id)
		}
	}
}

func TestValidation(t *testing.T) {
	c := Config{Nodes: []Node{{Alias: "node-1", Host: "192.0.2.10", Logs: []LogSource{{Type: "dhcp", Directory: "/var/log", Patterns: []string{"*.log"}}}}}}
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	if c.Nodes[0].Port != 22 || c.Nodes[0].User != "root" {
		t.Fatalf("defaults missing: %+v", c.Nodes[0])
	}
	c.Nodes[0].Alias = "../escape"
	if err := c.Validate(); err == nil {
		t.Fatal("expected unsafe alias rejection")
	}
}

func TestPrepareBuildsSupportedLogDirectories(t *testing.T) {
	c := Config{Nodes: []Node{{Alias: "node-1", Host: "192.0.2.10"}}}
	if err := c.Prepare(); err != nil {
		t.Fatal(err)
	}
	if c.RemoteLogDir != DefaultRemoteLogDir {
		t.Fatalf("remote dir %s", c.RemoteLogDir)
	}
	logs := c.Nodes[0].Logs
	if len(logs) != 3 {
		t.Fatalf("logs %+v", logs)
	}
	want := []string{
		DefaultRemoteLogDir,
		DefaultRemoteLogDir,
		DefaultRemoteLogDir,
	}
	for i, dir := range want {
		if logs[i].Type != SupportedLogTypes[i] || logs[i].Directory != dir {
			t.Fatalf("log %d %+v", i, logs[i])
		}
	}
}

func TestNodeRemoteDirOverridesFileDefault(t *testing.T) {
	c := Config{
		RemoteLogDir: "/var/log/app",
		Nodes:        []Node{{Alias: "n", Host: "192.0.2.10", RemoteLogDir: "/data/logs"}},
	}
	if err := c.Prepare(); err != nil {
		t.Fatal(err)
	}
	if c.Nodes[0].Logs[0].Directory != "/data/logs" {
		t.Fatal(c.Nodes[0].Logs[0].Directory)
	}
	if c.RemoteLogDir != "/var/log/app" {
		t.Fatal(c.RemoteLogDir)
	}
}

func TestPrepareKeepsCustomLogType(t *testing.T) {
	dir := t.TempDir()
	body := []byte("nodes:\n  - alias: node-1\n    host: 192.0.2.10\n    logs:\n      - type: dhcp\n        directory: /var/log\n        patterns: ['*.log']\n        local_name: '{alias}__{name}'\n")
	file := filepath.Join(dir, "old.yaml")
	if err := os.WriteFile(file, body, 0600); err != nil {
		t.Fatal(err)
	}
	cfg, err := Load(file)
	if err != nil {
		t.Fatal(err)
	}
	logs := cfg.Nodes[0].Logs
	if len(logs) != 1 || logs[0].Type != "dhcp" || logs[0].Directory != "/var/log" || logs[0].LocalName != "{alias}__{name}" {
		t.Fatalf("%+v", logs)
	}
}

func TestPrepareKeepsCustomTimestampForSupportedType(t *testing.T) {
	c := Config{Nodes: []Node{{
		Alias: "n",
		Host:  "192.0.2.10",
		Logs: []LogSource{{
			Type:            "ipplus",
			Directory:       "/tmp/old",
			Patterns:        []string{"*.log"},
			TimestampRegex:  `"time":"(?P<ts>[^"]+)"`,
			TimestampLayout: "2006-01-02T15:04:05Z07:00",
		}},
	}}}
	if err := c.Prepare(); err != nil {
		t.Fatal(err)
	}
	if len(c.Nodes[0].Logs) != 1 || c.Nodes[0].Logs[0].TimestampRegex == "" || c.Nodes[0].Logs[0].Directory != "/tmp/old" {
		t.Fatalf("%+v", c.Nodes[0].Logs)
	}
}

func TestPrepareKeepsDifferentTypesPerNode(t *testing.T) {
	c := Config{Nodes: []Node{
		{Alias: "a", Host: "192.0.2.10", Logs: []LogSource{{Type: "ipplus", Directory: "/data/a/ipplus", Patterns: []string{"*.log"}}}},
		{Alias: "b", Host: "192.0.2.11", RemoteLogDir: "/srv/b", Logs: []LogSource{
			{Type: "ipplus_dhcp_worker", Directory: "/srv/custom/worker", Patterns: []string{"*.log"}},
			{Type: "ipplus_dhcp", Patterns: []string{"*.log"}},
		}},
	}}
	if err := c.Prepare(); err != nil {
		t.Fatal(err)
	}
	if len(c.Nodes[0].Logs) != 1 || c.Nodes[0].Logs[0].Directory != "/data/a/ipplus" {
		t.Fatalf("node a %+v", c.Nodes[0].Logs)
	}
	if len(c.Nodes[1].Logs) != 2 || c.Nodes[1].Logs[0].Type != "ipplus_dhcp" || c.Nodes[1].Logs[0].Directory != "/srv/b" {
		t.Fatalf("node b dhcp %+v", c.Nodes[1].Logs)
	}
	if c.Nodes[1].Logs[1].Directory != "/srv/custom/worker" {
		t.Fatalf("node b worker %+v", c.Nodes[1].Logs[1])
	}
}

func TestPrepareRejectsRelativeRemoteDir(t *testing.T) {
	c := Config{RemoteLogDir: "logs", Nodes: []Node{{Alias: "n", Host: "192.0.2.10"}}}
	if err := c.Prepare(); err == nil {
		t.Fatal("expected relative path rejection")
	}
}

func TestListConfigFilesOnlyTopLevelYAML(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"b.yaml", "a.yml", "note.txt", ".hidden.yaml"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("nodes: []\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(filepath.Join(dir, "sub"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "sub", "c.yaml"), []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, DefaultSettingFile), []byte("b.yaml\n"), 0600); err != nil {
		t.Fatal(err)
	}
	got, err := ListConfigFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(got, ",") != "a.yml,b.yaml" {
		t.Fatalf("files %v", got)
	}
}

func TestSaveRoundTripStaysInDirectory(t *testing.T) {
	dir := t.TempDir()
	cfg := Config{RemoteLogDir: "/srv/log", Nodes: []Node{{Alias: "n1", Host: "192.0.2.8"}}}
	if err := Save(dir, "site.yaml", cfg); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dir, "site.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0600 {
		t.Fatalf("perm %o", info.Mode().Perm())
	}
	loaded, err := Load(filepath.Join(dir, "site.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Nodes[0].Logs[2].Directory != "/srv/log" {
		t.Fatal(loaded.Nodes[0].Logs[2].Directory)
	}
	if err := Save(dir, "../evil.yaml", cfg); err == nil {
		t.Fatal("expected path escape rejection")
	}
}

func TestDefaultNameAndStartupOrder(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"b.yaml", "config.yaml", "a.yaml"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("nodes: []\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	got, err := ResolveStartupFile(dir, "a.yaml")
	if err != nil || got != "a.yaml" {
		t.Fatal(got, err)
	}
	if _, err := ResolveStartupFile(dir, filepath.Join(dir, "..", "nope.yaml")); err == nil {
		t.Fatal("expected outside file rejection")
	}
	if err := WriteDefaultName(dir, "b.yaml"); err != nil {
		t.Fatal(err)
	}
	got, err = ResolveStartupFile(dir, "")
	if err != nil || got != "b.yaml" {
		t.Fatal(got, err)
	}
	if err := WriteDefaultName(dir, "../x.yaml"); err == nil {
		t.Fatal("expected invalid default name rejection")
	}
	if err := ClearDefaultName(dir); err != nil {
		t.Fatal(err)
	}
	got, err = ResolveStartupFile(dir, "")
	if err != nil || got != "config.yaml" {
		t.Fatal(got, err)
	}
	if err := os.Remove(filepath.Join(dir, "config.yaml")); err != nil {
		t.Fatal(err)
	}
	got, err = ResolveStartupFile(dir, "")
	if err != nil || got != "a.yaml" {
		t.Fatal(got, err)
	}
}

func TestRememberOutputPathsKeepsRecentFirst(t *testing.T) {
	dir := t.TempDir()
	if _, err := RememberOutputPath(dir, "/tmp/a"); err != nil {
		t.Fatal(err)
	}
	paths, err := RememberOutputPath(dir, "/tmp/b")
	if err != nil {
		t.Fatal(err)
	}
	paths, err = RememberOutputPath(dir, "/tmp/a")
	if err != nil || len(paths) != 2 || paths[0] != "/tmp/a" || paths[1] != "/tmp/b" {
		t.Fatalf("%v %v", paths, err)
	}
	loaded, err := ReadOutputPaths(dir)
	if err != nil || strings.Join(loaded, ",") != "/tmp/a,/tmp/b" {
		t.Fatalf("%v %v", loaded, err)
	}
}

func TestMatchLogFileByTypePrefix(t *testing.T) {
	names := []string{
		"ipplus-2026-10-28T02-36-03.974.log",
		"ipplus-2026-10-28T02-43-17.089.log",
		"ipplus-2026-10-28T02-52-05.759.log",
		"ipplus-2026-10-28T03-01-44.548.log",
		"ipplus.log",
		"ipplus_dhcp-2026-10-27T11-02-40.856.log.gz",
		"ipplus_dhcp-2026-10-27T16-33-09.819.log.gz",
		"ipplus_dhcp-2026-10-27T22-00-20.294.log.gz",
		"ipplus_dhcp.log",
		"ipplus_dhcp.log-20261028.gz",
		"ipplus_dhcp_worker.log",
		"ipplus_dhcp_worker.log-20261028.gz",
	}
	want := map[string]string{
		"ipplus":             "ipplus-2026-10-28T02-36-03.974.log,ipplus-2026-10-28T02-43-17.089.log,ipplus-2026-10-28T02-52-05.759.log,ipplus-2026-10-28T03-01-44.548.log,ipplus.log",
		"ipplus_dhcp":        "ipplus_dhcp-2026-10-27T11-02-40.856.log.gz,ipplus_dhcp-2026-10-27T16-33-09.819.log.gz,ipplus_dhcp-2026-10-27T22-00-20.294.log.gz,ipplus_dhcp.log,ipplus_dhcp.log-20261028.gz",
		"ipplus_dhcp_worker": "ipplus_dhcp_worker.log,ipplus_dhcp_worker.log-20261028.gz",
	}
	for _, typ := range SupportedLogTypes {
		var got []string
		for _, name := range names {
			if MatchLogFile(typ, name) {
				got = append(got, name)
			}
		}
		if strings.Join(got, ",") != want[typ] {
			t.Fatalf("%s got %v", typ, got)
		}
	}
}

func TestPrepareOrdersBuiltinTypesBeforeCustom(t *testing.T) {
	c := Config{Nodes: []Node{{
		Alias: "n",
		Host:  "192.0.2.10",
		Logs: []LogSource{
			{Type: "audit", Directory: "/var/log/audit", Patterns: []string{"*.log"}, LocalName: "{name}"},
			{Type: "ipplus_dhcp_worker", Directory: "/data/worker", Patterns: []string{"*.log"}, LocalName: "ignored"},
			{Type: "nginx", Directory: "/var/log/nginx", Patterns: []string{"access.log", "*.gz"}},
			{Type: "ipplus", Directory: "/data/ipplus", Patterns: []string{"*.log"}},
		},
	}}}
	if err := c.Prepare(); err != nil {
		t.Fatal(err)
	}
	logs := c.Nodes[0].Logs
	if len(logs) != 4 {
		t.Fatalf("%+v", logs)
	}
	if logs[0].Type != "ipplus" || logs[0].Directory != "/data/ipplus" || logs[0].LocalName != "" {
		t.Fatalf("builtin %+v", logs[0])
	}
	if logs[1].Type != "ipplus_dhcp_worker" || logs[1].LocalName != "" {
		t.Fatalf("worker %+v", logs[1])
	}
	if logs[2].Type != "audit" || logs[2].Directory != "/var/log/audit" || logs[2].LocalName != "{name}" {
		t.Fatalf("audit %+v", logs[2])
	}
	if logs[3].Type != "nginx" || strings.Join(logs[3].Patterns, ",") != "access.log,*.gz" || logs[3].LocalName != "" {
		t.Fatalf("nginx %+v", logs[3])
	}
}

func TestPrepareRejectsCustomLogErrors(t *testing.T) {
	base := Node{Alias: "n", Host: "192.0.2.10"}
	cases := []struct {
		name string
		log  LogSource
	}{
		{name: "relative", log: LogSource{Type: "audit", Directory: "logs", Patterns: []string{"*.log"}}},
		{name: "empty patterns", log: LogSource{Type: "audit", Directory: "/var/log", Patterns: nil}},
		{name: "slash pattern", log: LogSource{Type: "audit", Directory: "/var/log", Patterns: []string{"sub/*.log"}}},
		{name: "comma pattern", log: LogSource{Type: "audit", Directory: "/var/log", Patterns: []string{"a,b.log"}}},
		{name: "duplicate", log: LogSource{Type: "audit", Directory: "/var/log", Patterns: []string{"*.log"}}},
		{name: "slash template", log: LogSource{Type: "audit", Directory: "/var/log", Patterns: []string{"*.log"}, LocalName: "a/b"}},
		{name: "open brace", log: LogSource{Type: "audit", Directory: "/var/log", Patterns: []string{"*.log"}, LocalName: "{name"}},
		{name: "unknown placeholder", log: LogSource{Type: "audit", Directory: "/var/log", Patterns: []string{"*.log"}, LocalName: "{file}"}},
		{name: "bad custom name", log: LogSource{Type: "../audit", Directory: "/var/log", Patterns: []string{"*.log"}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			logs := []LogSource{tc.log}
			if tc.name == "duplicate" {
				logs = append(logs, LogSource{Type: "audit", Directory: "/other", Patterns: []string{"*.log"}})
			}
			c := Config{Nodes: []Node{base}}
			c.Nodes[0].Logs = logs
			if err := c.Prepare(); err == nil {
				t.Fatal("expected error")
			}
		})
	}
}

func TestRenderLocalName(t *testing.T) {
	got, err := RenderLocalName("node-a", "audit", "", "audit.log")
	if err != nil || got != "node-a+audit.log" {
		t.Fatalf("%q %v", got, err)
	}
	got, err = RenderLocalName("node-a", "audit", "{alias}__{type}__{name}", "audit.log")
	if err != nil || got != "node-a__audit__audit.log" {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := RenderLocalName("node-a", "audit", "{name}", ".."); err == nil {
		t.Fatal("expected invalid name")
	}
}

func TestMatchPatternsAnyGlob(t *testing.T) {
	if !MatchPatterns([]string{"*.log", "*.gz"}, "a.gz") || MatchPatterns([]string{"*.log"}, "a.gz") {
		t.Fatal("pattern match")
	}
}

func TestMatchCustomLogFileByTypePrefix(t *testing.T) {
	names := []string{
		"benchmark-results-ipv6-20261103-092350-782535.ipv6.pcap",
		"benchmark-results-ipv6-20261103-092350-782535.json",
		"benchmark-results-ipv6-20261103-092350-782535.md",
		"benchmark-results-ipv6-20261103-092350-782535.network.json",
		"benchmark-results-ipv6-20261103-092350-782535.network.txt",
		"benchmark-results-ipv4-20261103-092350-782535.json",
	}
	for _, name := range names {
		if !MatchCustomLogFile("benchmark-results-ipv", name) {
			t.Fatalf("miss %s", name)
		}
	}
	if MatchCustomLogFile("benchmark-results-ipv", "benchmark-results-ipfoo.json") || MatchCustomLogFile("audit", "auditor.log") {
		t.Fatal("letter continuation matched")
	}
	if !MatchCustomLogFile("audit", "audit.log") || !MatchCustomLogFile("audit", "audit-2026.log") {
		t.Fatal("delimiter")
	}
	if MatchCustomLogFile("ipplus", "ipplus.log") {
		t.Fatal("builtin type must stay on MatchLogFile")
	}
}

func TestPrepareCollapsesLegacyTypeDirectory(t *testing.T) {
	c := Config{Nodes: []Node{{Alias: "n", Host: "192.0.2.10", Logs: []LogSource{{
		Type: "ipplus_dhcp", Directory: DefaultRemoteLogDir + "/ipplus_dhcp", Patterns: []string{"*.log"},
	}}}}}
	if err := c.Prepare(); err != nil {
		t.Fatal(err)
	}
	if c.Nodes[0].Logs[0].Directory != DefaultRemoteLogDir {
		t.Fatal(c.Nodes[0].Logs[0].Directory)
	}
}
