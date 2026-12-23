package remote

import (
	"errors"
	"strings"
	"testing"
	"time"

	"remote-log-collector/internal/config"
)

func TestInterpretFindCustomUsesTypePrefix(t *testing.T) {
	source := config.LogSource{Type: "audit", Directory: "/var/log/audit", Patterns: []string{"*.log", "*.gz"}}
	stdout := []byte("1 /var/log/audit/audit.log\x001 /var/log/audit/audit-1.gz\x001 /var/log/audit/skip.txt\x001 /var/log/audit/report.gz\x001 /var/log/audit/ipplus.log\x00")
	files, _, err := interpretFind(source, "find", stdout, nil, nil)
	if err != nil || len(files) != 2 || files[0].Path != "/var/log/audit/audit.log" || files[1].Path != "/var/log/audit/audit-1.gz" {
		t.Fatalf("%v %+v", err, files)
	}
}

func TestInterpretFindBuiltinIgnoresPatterns(t *testing.T) {
	source := config.LogSource{Type: "ipplus", Directory: "/var/log", Patterns: []string{"*.gz"}}
	stdout := []byte("1 /var/log/ipplus.log\x001 /var/log/other.gz\x00")
	files, _, err := interpretFind(source, "find", stdout, nil, nil)
	if err != nil || len(files) != 1 || files[0].Path != "/var/log/ipplus.log" {
		t.Fatalf("%v %+v", err, files)
	}
}

func TestInterpretFindReportsRemoteStderr(t *testing.T) {
	source := config.LogSource{Directory: "/usr/local/appdata/normal/log/ipplus_dhcp", Patterns: []string{"*.log"}}
	_, _, err := interpretFind(source, "sh -c find", nil, []byte("目录不存在: /usr/local/appdata/normal/log/ipplus_dhcp\n"), errors.New("Process exited with status 1"))
	if err == nil || !strings.Contains(err.Error(), "目录不存在") || strings.Contains(err.Error(), "Process exited with status 1") {
		t.Fatal(err)
	}
}

func TestInterpretFindKeepsFilesWhenFindWarns(t *testing.T) {
	source := config.LogSource{Type: "ipplus", Directory: "/usr/local/appdata/normal/log"}
	stdout := []byte("1729994460.000000000 /usr/local/appdata/normal/log/ipplus.log\x001729994263.974000000 /usr/local/appdata/normal/log/ipplus-2026-10-28T02-36-03.974.log\x000 /usr/local/appdata/normal/log/ipplus_dhcp.log\x000 /usr/local/appdata/normal/log/skip.txt\x00")
	files, warn, err := interpretFind(source, "find", stdout, []byte("find: Permission denied\n"), errors.New("Process exited with status 1"))
	if err != nil || warn == "" || len(files) != 2 || files[0].Path != "/usr/local/appdata/normal/log/ipplus.log" {
		t.Fatalf("%v %q %+v", err, warn, files)
	}
	if !files[0].ModTime.Equal(time.Unix(1729994460, 0)) {
		t.Fatalf("mtime %v", files[0].ModTime)
	}
}
