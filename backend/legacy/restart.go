package legacy

import (
	"path"
	"strings"

	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
)

// shouldRestart decides one published file for this run.
// The task switch turns every restart off. A per-file choice overrides the saved setting.
// A file with no saved setting and no per-run choice restarts.
func shouldRestart(master bool, selections []RestartSelection, server, device, name string, file config.PublishFile) bool {
	if !master {
		return false
	}
	for _, item := range selections {
		if item.Server == server && item.Device == device && item.Name == name {
			return item.Enable
		}
	}
	return file.RestartEnabled()
}

// restartScript ends the process whose executable is bin.
// The host supervisor starts it again. This tool does not launch a new process.
// Replacing the file leaves the old process on the deleted inode, so that form matches too.
// No matching process is not an error.
func restartScript(bin string) string {
	body := strings.Join([]string{
		`self=$$`,
		`parent=${PPID:-}`,
		`pids=()`,
		`shopt -s nullglob`,
		`for proc in /proc/[0-9]*; do`,
		`  pid=${proc##*/}`,
		`  [[ "$pid" == "$self" || "$pid" == "$parent" ]] && continue`,
		`  state=$(sed -n 's/.*) //p' "$proc/stat" 2>/dev/null | awk '{print $1}')`,
		`  [[ "$state" == "Z" || -z "$state" ]] && continue`,
		`  exe=$(readlink "$proc/exe" 2>/dev/null || true)`,
		`  [[ -n "$exe" ]] || continue`,
		`  exe=${exe%" (deleted)"}`,
		`  [[ "$exe" == "$bin" ]] || continue`,
		`  pids+=("$pid")`,
		`done`,
		`if [[ ${#pids[@]} -eq 0 ]]; then`,
		`  printf '%s\n' '未找到正在运行的对应进程，已跳过重启'`,
		`  exit 0`,
		`fi`,
		`for pid in "${pids[@]}"; do`,
		`  kill -TERM "$pid" 2>/dev/null || true`,
		`done`,
		`for pid in "${pids[@]}"; do`,
		`  i=0`,
		`  while [[ $i -lt 50 ]]; do`,
		`    [[ -d /proc/$pid ]] || break`,
		`    state=$(sed -n 's/.*) //p' "/proc/$pid/stat" 2>/dev/null | awk '{print $1}')`,
		`    [[ "$state" == "Z" || -z "$state" ]] && break`,
		`    sleep 0.1`,
		`    i=$((i+1))`,
		`  done`,
		`  if [[ -d /proc/$pid ]]; then`,
		`    state=$(sed -n 's/.*) //p' "/proc/$pid/stat" 2>/dev/null | awk '{print $1}')`,
		`    if [[ "$state" != "Z" && -n "$state" ]]; then`,
		`      kill -KILL "$pid" 2>/dev/null || true`,
		`      sleep 0.2`,
		`      state=$(sed -n 's/.*) //p' "/proc/$pid/stat" 2>/dev/null | awk '{print $1}')`,
		`      if [[ "$state" != "Z" && -n "$state" ]]; then`,
		`        printf '结束进程 %s 失败\n' "$pid" >&2`,
		`        exit 1`,
		`      fi`,
		`    fi`,
		`  fi`,
		`  printf '已结束进程 %s\n' "$pid"`,
		`done`,
		`printf '%s\n' '已结束对应进程，等待系统拉起'`,
	}, "\n")
	return strings.Join([]string{
		"export bin=" + remote.ShellQuote(path.Clean(bin)),
		"command -v bash >/dev/null 2>&1 || { printf '%s\\n' '重启进程需要 bash' >&2; exit 1; }",
		"bash -c " + remote.ShellQuote(body),
		"",
	}, "\n")
}
