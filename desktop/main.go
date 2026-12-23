package main

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"remote-log-collector/bridge"
)

//go:embed all:frontend/dist
var assets embed.FS

// Desktop only adapts window services and the existing JSON bridge.
// Business operations remain in the backend module.
type Desktop struct {
	ctx     context.Context
	execDir string
	mu      sync.Mutex
	active  string
	unsaved bool
}

func (d *Desktop) SetUnsaved(value bool) { d.mu.Lock(); d.unsaved = value; d.mu.Unlock() }
func (d *Desktop) Bootstrap() string {
	raw, _ := json.Marshal(map[string]string{"execDir": d.execDir})
	return bridge.Init(string(raw))
}
func (d *Desktop) Call(raw string) string {
	d.mu.Lock()
	defer d.mu.Unlock()
	response := bridge.Call(raw)
	var req struct {
		Method string `json:"method"`
	}
	var res struct {
		OK   bool `json:"ok"`
		Data struct {
			TaskID string `json:"taskId"`
		} `json:"data"`
	}
	_ = json.Unmarshal([]byte(raw), &req)
	_ = json.Unmarshal([]byte(response), &res)
	if res.OK && (req.Method == "logs.startDownload" || req.Method == "build.start") {
		d.active = res.Data.TaskID
	}
	return response
}
func (d *Desktop) PollEvents() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	raw := bridge.PollEvents(200)
	var batch struct {
		Events []bridge.Event `json:"events"`
	}
	if json.Unmarshal([]byte(raw), &batch) == nil {
		for _, e := range batch.Events {
			if e.Type == "log.terminal" && e.TaskID == d.active {
				d.active = ""
			}
		}
	}
	return raw
}

// LocalFile is the read-only equivalent of the previous Dart directory preview.
type LocalFile struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
}

func (d *Desktop) PreviewDirectory(directory string, recursive bool) ([]LocalFile, error) {
	root, err := filepath.Abs(directory)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(root)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("请选择本地目录")
	}
	files := make([]LocalFile, 0)
	err = filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if path != root && !recursive {
				return fs.SkipDir
			}
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if len(files) >= 1000 {
			return fmt.Errorf("目录超过 1000 个文件，请选择更小的目录")
		}
		stat, err := entry.Info()
		if err != nil {
			return err
		}
		files = append(files, LocalFile{Name: entry.Name(), Path: path, Size: stat.Size(), Modified: stat.ModTime().Format("2006-01-02 15:04:05")})
		return nil
	})
	return files, err
}
func (d *Desktop) ChooseDirectory() (string, error) {
	return runtime.OpenDirectoryDialog(d.ctx, runtime.OpenDialogOptions{Title: "选择本地目录"})
}
func (d *Desktop) ChooseConfig() (string, error) {
	return runtime.OpenFileDialog(d.ctx, runtime.OpenDialogOptions{Title: "导入配置", Filters: []runtime.FileFilter{{DisplayName: "YAML 配置", Pattern: "*.yaml;*.yml"}}})
}
func (d *Desktop) beforeClose(ctx context.Context) bool {
	d.mu.Lock()
	active := d.active
	unsaved := d.unsaved
	d.mu.Unlock()
	if active == "" {
		if !unsaved {
			return false
		}
		choice, _ := runtime.MessageDialog(ctx, runtime.MessageDialogOptions{Type: runtime.QuestionDialog, Title: "配置尚未保存", Message: "关闭将放弃未保存的修改。", Buttons: []string{"继续编辑", "放弃并关闭"}, DefaultButton: "继续编辑", CancelButton: "继续编辑"})
		return !questionAccepted(choice, "放弃并关闭")
	}
	choice, _ := runtime.MessageDialog(ctx, runtime.MessageDialogOptions{Type: runtime.QuestionDialog, Title: "任务仍在进行", Message: "是否取消当前任务？任务结束后可关闭窗口。", Buttons: []string{"继续运行", "取消任务"}, DefaultButton: "继续运行", CancelButton: "继续运行"})
	if questionAccepted(choice, "取消任务") {
		raw, _ := json.Marshal(map[string]interface{}{"method": "logs.cancelDownload", "params": map[string]string{"taskId": active}})
		d.Call(string(raw))
	}
	return true
}

// Windows and Linux question dialogs return Yes or No. macOS returns the button label.
func questionAccepted(choice, label string) bool {
	return choice == label || choice == "Yes"
}

// webviewDataDir keeps the device-group list with this install. The previous
// default, %AppData%\coderTool.exe, is shared by every copy of the same exe name,
// so a new install directory still showed groups created by the development build.
func webviewDataDir(execDir string) (string, error) {
	dir := filepath.Join(execDir, "webview")
	if writableDir(dir) {
		return dir, nil
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("创建界面数据目录: %w", err)
	}
	sum := sha256.Sum256([]byte(strings.ToLower(filepath.Clean(execDir))))
	fallback := filepath.Join(cache, "coderTool", "webview", hex.EncodeToString(sum[:8]))
	if err := os.MkdirAll(fallback, 0700); err != nil {
		return "", fmt.Errorf("创建界面数据目录: %w", err)
	}
	return fallback, nil
}

func writableDir(dir string) bool {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return false
	}
	probe, err := os.CreateTemp(dir, ".write-*")
	if err != nil {
		return false
	}
	name := probe.Name()
	_ = probe.Close()
	return os.Remove(name) == nil
}

func main() {
	executable, err := os.Executable()
	if err != nil {
		log.Fatal(err)
	}
	exeDir := filepath.Dir(executable)
	dir := exeDir
	if override := os.Getenv("LOGSTOOL_EXEC_DIR"); override != "" {
		dir, err = filepath.Abs(override)
		if err != nil {
			log.Fatal(err)
		}
	}
	webviewDir, err := webviewDataDir(exeDir)
	if err != nil {
		log.Fatal(err)
	}
	app := &Desktop{execDir: dir}
	webAssets, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		log.Fatal(err)
	}
	err = wails.Run(&options.App{
		Title:            "coderTool",
		Width:            1440,
		Height:           900,
		MinWidth:         1024,
		MinHeight:        680,
		AssetServer:      &assetserver.Options{Assets: webAssets},
		OnStartup:        func(ctx context.Context) { app.ctx = ctx },
		OnBeforeClose:    app.beforeClose,
		Bind:             []interface{}{app},
		BackgroundColour: &options.RGBA{R: 250, G: 249, B: 246, A: 255},
		Windows:          &windows.Options{WebviewUserDataPath: webviewDir},
	})
	if err != nil {
		log.Fatal(err)
	}
}
