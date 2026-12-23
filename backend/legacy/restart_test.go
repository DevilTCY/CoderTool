package legacy

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"remote-log-collector/internal/config"
)

func TestShouldRestartHonorsTaskSwitchAndPerFileChoice(t *testing.T) {
	file := config.PublishFile{Name: "app", Path: "/opt/app"}
	off := false
	disabled := config.PublishFile{Name: "app", Path: "/opt/app", Restart: &off}
	if shouldRestart(false, nil, "release.build.yaml", "edge", "app", file) {
		t.Fatal("task switch off must not restart")
	}
	if !shouldRestart(true, nil, "release.build.yaml", "edge", "app", file) {
		t.Fatal("missing file setting must restart when the task switch is on")
	}
	if shouldRestart(true, nil, "release.build.yaml", "edge", "app", disabled) {
		t.Fatal("saved disable must win when this run has no override")
	}
	selections := []RestartSelection{{Server: "release.build.yaml", Device: "edge", Name: "app", Enable: false}}
	if shouldRestart(true, selections, "release.build.yaml", "edge", "app", file) {
		t.Fatal("this run can cancel a file that is enabled in the profile")
	}
	selections[0].Enable = true
	if !shouldRestart(true, selections, "release.build.yaml", "edge", "app", disabled) {
		t.Fatal("this run can restart a file that is disabled in the profile")
	}
	if shouldRestart(false, selections, "release.build.yaml", "edge", "app", file) {
		t.Fatal("task switch off overrides a per-file enable")
	}
	if !shouldRestart(true, selections, "other.build.yaml", "edge", "app", file) {
		t.Fatal("a selection for another profile must not change this file")
	}
}

func TestRestartScriptRestartsOnlyTheMatchingProcess(t *testing.T) {
	if _, err := os.Stat("/proc/self/exe"); err != nil {
		t.Skip("restart test needs /proc")
	}
	dir := t.TempDir()
	bin := filepath.Join(dir, "server_ipplus_dhcp")
	copyExecutable(t, bin)
	other := exec.Command("/bin/sleep", "30")
	if err := other.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = other.Process.Kill(); _ = other.Wait() })

	cmd := exec.Command(bin, "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	waited := make(chan struct{})
	go func() { _ = cmd.Wait(); close(waited) }()
	t.Cleanup(func() {
		stopExecutable(bin)
		_ = cmd.Process.Kill()
		<-waited
	})
	waitExe(t, cmd.Process.Pid, bin)

	out, err := exec.Command("sh", "-c", restartScript(bin)).CombinedOutput()
	if err != nil {
		t.Fatalf("restart: %v\n%s", err, out)
	}
	text := string(out)
	if !strings.Contains(text, "已结束对应进程，等待系统拉起") || !strings.Contains(text, "已结束进程 "+strconv.Itoa(cmd.Process.Pid)) {
		t.Fatalf("output:\n%s", text)
	}
	if processAlive(cmd.Process.Pid) {
		t.Fatal("old process still running")
	}
	if !processAlive(other.Process.Pid) {
		t.Fatal("unrelated sleep was stopped")
	}
	if pids := executablePids(bin); len(pids) != 0 {
		t.Fatalf("restart must only kill, leftover processes: %v", pids)
	}
}

func TestRestartScriptFindsProcessAfterTheFileIsReplaced(t *testing.T) {
	if _, err := os.Stat("/proc/self/exe"); err != nil {
		t.Skip("restart test needs /proc")
	}
	dir := t.TempDir()
	bin := filepath.Join(dir, "server_ipplus")
	copyExecutable(t, bin)
	cmd := exec.Command(bin, "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	waited := make(chan struct{})
	go func() { _ = cmd.Wait(); close(waited) }()
	t.Cleanup(func() {
		stopExecutable(bin)
		_ = cmd.Process.Kill()
		<-waited
	})
	waitExe(t, cmd.Process.Pid, bin)
	replacement := bin + ".next"
	copyExecutable(t, replacement)
	if err := os.Rename(replacement, bin); err != nil {
		t.Fatal(err)
	}
	exe, err := os.Readlink("/proc/" + strconv.Itoa(cmd.Process.Pid) + "/exe")
	if err != nil || exe != bin+" (deleted)" {
		t.Fatalf("replaced executable link: %q %v", exe, err)
	}
	out, err := exec.Command("sh", "-c", restartScript(bin)).CombinedOutput()
	if err != nil {
		t.Fatalf("restart replaced file: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "已结束对应进程，等待系统拉起") {
		t.Fatalf("output:\n%s", out)
	}
	if processAlive(cmd.Process.Pid) {
		t.Fatal("replaced process still running")
	}
	if pids := executablePids(bin); len(pids) != 0 {
		t.Fatalf("restart must only kill, leftover processes: %v", pids)
	}
}

func TestRestartScriptSkipsWhenNothingIsRunning(t *testing.T) {
	dir := t.TempDir()
	bin := filepath.Join(dir, "absent")
	out, err := exec.Command("sh", "-c", restartScript(bin)).CombinedOutput()
	if err != nil || !strings.Contains(string(out), "未找到正在运行的对应进程，已跳过重启") {
		t.Fatalf("skip: %v\n%s", err, out)
	}
}

func TestRestartScriptDoesNotExecutePathText(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "pwned")
	bin := "/tmp/none'$(touch " + marker + ")'"
	out, err := exec.Command("sh", "-c", restartScript(bin)).CombinedOutput()
	if err != nil {
		t.Fatalf("quoted path: %v\n%s", err, out)
	}
	if _, statErr := os.Stat(marker); !os.IsNotExist(statErr) {
		t.Fatal("path text was executed")
	}
}

func copyExecutable(t *testing.T, dest string) {
	t.Helper()
	var data []byte
	var err error
	for _, source := range []string{"/bin/sleep", "/usr/bin/sleep"} {
		data, err = os.ReadFile(source)
		if err == nil {
			break
		}
	}
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dest, data, 0755); err != nil {
		t.Fatal(err)
	}
}

func waitExe(t *testing.T, pid int, bin string) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	var exe string
	var err error
	for time.Now().Before(deadline) {
		exe, err = os.Readlink("/proc/" + strconv.Itoa(pid) + "/exe")
		if err == nil && exe == bin {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("process %d executable = %q, %v", pid, exe, err)
}

func processAlive(pid int) bool {
	text, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return false
	}
	end := strings.LastIndex(string(text), ")")
	if end < 0 || end+2 >= len(text) {
		return false
	}
	return text[end+2] != 'Z'
}

func executablePids(bin string) []int {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil
	}
	var pids []int
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || !processAlive(pid) {
			continue
		}
		exe, err := os.Readlink("/proc/" + entry.Name() + "/exe")
		if err == nil && exe == bin {
			pids = append(pids, pid)
		}
	}
	return pids
}

func stopExecutable(bin string) {
	for _, pid := range executablePids(bin) {
		proc, err := os.FindProcess(pid)
		if err == nil {
			_ = proc.Kill()
		}
	}
}
