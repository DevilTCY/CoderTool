package bridge

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sync"
	"time"

	"remote-log-collector/internal/dhcpsim"
	"remote-log-collector/internal/remote"
)

const maxDHCPLogs = 3000

// dhcpRun is polled by the DHCP page through dhcp.status. It is independent of the
// log/build task slot so a simulation never blocks collection or publishing.
type dhcpRun struct {
	mu       sync.Mutex
	taskID   string
	status   string
	message  string
	cancel   context.CancelFunc
	seq      int64
	results  map[[2]int]dhcpResult
	logs     []dhcpLog
	summary  *dhcpsim.Summary
	started  time.Time
	finished time.Time
}

type dhcpResult struct {
	Seq int64 `json:"seq"`
	dhcpsim.Result
}

type dhcpLog struct {
	Seq   int64  `json:"seq"`
	At    string `json:"at"`
	Level string `json:"level"`
	Text  string `json:"text"`
}

func (r *dhcpRun) Result(res dhcpsim.Result) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.seq++
	r.results[[2]int{res.Client, res.Step}] = dhcpResult{Seq: r.seq, Result: res}
}

func (r *dhcpRun) Log(level, text string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.seq++
	r.logs = append(r.logs, dhcpLog{Seq: r.seq, At: time.Now().Format("15:04:05.000"), Level: level, Text: text})
	if len(r.logs) > maxDHCPLogs {
		r.logs = append([]dhcpLog(nil), r.logs[len(r.logs)-maxDHCPLogs:]...)
	}
}

func (e *Engine) dhcpInterfaces(req Request) Response {
	list, err := dhcpsim.Interfaces()
	if err != nil {
		return fail(req.RequestID, "BACKEND_ERROR", "枚举本机网卡失败："+sanitize(err.Error()))
	}
	return ok(req.RequestID, map[string]any{"interfaces": list})
}

func (e *Engine) dhcpStart(req Request) Response {
	var plan dhcpsim.Plan
	if err := json.Unmarshal(req.Params, &plan); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "DHCP 执行参数无效")
	}
	if err := plan.Normalize(); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", err.Error())
	}
	e.mu.Lock()
	if e.dhcp != nil {
		e.dhcp.mu.Lock()
		running := e.dhcp.status == "running"
		e.dhcp.mu.Unlock()
		if running {
			e.mu.Unlock()
			return fail(req.RequestID, "TASK_BUSY", "已有 DHCP 模拟在运行")
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	run := &dhcpRun{taskID: newID(), status: "running", cancel: cancel, results: map[[2]int]dhcpResult{}, started: time.Now()}
	e.dhcp = run
	app := e.app
	e.mu.Unlock()

	exe, _ := os.Executable()
	opt := dhcpsim.Options{ExePath: exe}
	if plan.Capture {
		device := plan.Device
		opt.Capture = func(ctx context.Context, script string, stdout func(io.Reader) error, stderr func(string)) error {
			client, err := app.ConnectDevice(device)
			if err != nil {
				return fmt.Errorf("连接设备 %s 失败：%v", device, err)
			}
			defer client.Close()
			return remote.RunUntilDone(ctx, client, script, stdout, stderr)
		}
	}
	go func() {
		defer cancel()
		status, message := "succeeded", ""
		var summary dhcpsim.Summary
		func() {
			defer func() {
				if rec := recover(); rec != nil {
					status, message = "failed", "后端内部错误"
				}
			}()
			var err error
			summary, err = dhcpsim.Run(ctx, &plan, opt, run)
			switch {
			case err != nil:
				status, message = "failed", sanitize(err.Error())
			case ctx.Err() != nil:
				status, message = "cancelled", "已取消，未执行的步骤不会再发送"
			default:
				message = fmt.Sprintf("完成 %d 步：符合预期 %d，不符 %d，超时 %d，跳过 %d，出错 %d", summary.Total, summary.Pass, summary.Fail, summary.Timeout, summary.Skipped, summary.Error)
			}
		}()
		if status == "failed" {
			run.Log("error", message)
		}
		run.mu.Lock()
		run.status, run.message, run.finished = status, message, time.Now()
		if status != "failed" {
			run.summary = &summary
		}
		run.mu.Unlock()
	}()
	return ok(req.RequestID, map[string]any{"taskId": run.taskID, "warnings": dhcpsim.Preflight(&plan)})
}

func (e *Engine) dhcpRunFor(id string) *dhcpRun {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.dhcp == nil || e.dhcp.taskID != id {
		return nil
	}
	return e.dhcp
}

func (e *Engine) dhcpStatus(req Request) Response {
	var body struct {
		TaskID string `json:"taskId"`
		Since  int64  `json:"since"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "状态参数无效")
	}
	run := e.dhcpRunFor(body.TaskID)
	if run == nil {
		return fail(req.RequestID, "NOT_FOUND", "找不到这次 DHCP 模拟")
	}
	run.mu.Lock()
	defer run.mu.Unlock()
	results := make([]dhcpResult, 0)
	for _, r := range run.results {
		if r.Seq > body.Since {
			results = append(results, r)
		}
	}
	logs := make([]dhcpLog, 0)
	for _, l := range run.logs {
		if l.Seq > body.Since {
			logs = append(logs, l)
		}
	}
	data := map[string]any{
		"taskId":  run.taskID,
		"status":  run.status,
		"message": run.message,
		"seq":     run.seq,
		"results": results,
		"logs":    logs,
		"summary": run.summary,
		"elapsed": time.Since(run.started).Milliseconds(),
	}
	if !run.finished.IsZero() {
		data["elapsed"] = run.finished.Sub(run.started).Milliseconds()
	}
	return ok(req.RequestID, data)
}

func (e *Engine) dhcpCancel(req Request) Response {
	var body struct {
		TaskID string `json:"taskId"`
	}
	if err := json.Unmarshal(req.Params, &body); err != nil {
		return fail(req.RequestID, "INVALID_REQUEST", "取消参数无效")
	}
	run := e.dhcpRunFor(body.TaskID)
	if run == nil {
		return ok(req.RequestID, map[string]any{"accepted": false})
	}
	run.mu.Lock()
	running := run.status == "running"
	run.mu.Unlock()
	if running {
		run.cancel()
	}
	return ok(req.RequestID, map[string]any{"accepted": running})
}
