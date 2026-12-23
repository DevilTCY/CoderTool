package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestQuestionAccepted(t *testing.T) {
	if !questionAccepted("Yes", "放弃并关闭") || !questionAccepted("放弃并关闭", "放弃并关闭") {
		t.Fatal("confirming the question must accept")
	}
	for _, choice := range []string{"No", "继续编辑", "Cancel", ""} {
		if questionAccepted(choice, "放弃并关闭") {
			t.Fatalf("%q must keep the window open", choice)
		}
	}
}

func TestWebviewDataDirFollowsInstall(t *testing.T) {
	root := t.TempDir()
	got, err := webviewDataDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if got != filepath.Join(root, "webview") {
		t.Fatalf("webview dir = %s", got)
	}
	info, err := os.Stat(got)
	if err != nil || !info.IsDir() {
		t.Fatalf("webview dir missing: %v", err)
	}
}

func TestPreviewDirectoryReadOnly(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "child"), 0700); err != nil {
		t.Fatal(err)
	}
	first := filepath.Join(root, "a.txt")
	if err := os.WriteFile(first, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "child", "b.txt"), []byte("nested"), 0600); err != nil {
		t.Fatal(err)
	}
	app := &Desktop{}
	flat, err := app.PreviewDirectory(root, false)
	if err != nil || len(flat) != 1 || flat[0].Size != 8 {
		t.Fatalf("flat: %+v %v", flat, err)
	}
	all, err := app.PreviewDirectory(root, true)
	if err != nil || len(all) != 2 {
		t.Fatalf("recursive: %+v %v", all, err)
	}
	content, err := os.ReadFile(first)
	if err != nil || string(content) != "original" {
		t.Fatal("source changed")
	}
	if _, err = app.PreviewDirectory(first, true); err == nil {
		t.Fatal("accepted file as directory")
	}
}
