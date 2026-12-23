package canvas

import (
	"errors"
	"strings"
)

// Result is the local render of a .canvas.tsx file.
// HTML is produced inside this process. The renderer does not run another program.
type Result struct {
	HTML     string   `json:"html"`
	Warnings []string `json:"warnings"`
}

// Render interprets a canvas file with the built-in component set and returns HTML.
// It does not evaluate the file as a general program and does not call out of process.
func Render(source, theme string) (result Result, err error) {
	source = strings.TrimPrefix(source, "\uFEFF")
	if len(source) > 512*1024 {
		return Result{}, errors.New("文件不能超过 512 KB")
	}
	if strings.TrimSpace(source) == "" {
		return Result{}, errors.New("文件是空的")
	}
	defer func() {
		if rec := recover(); rec != nil {
			if ee, ok := rec.(evalError); ok {
				err = ee
				return
			}
			panic(rec)
		}
	}()
	file, err := parseSource(source)
	if err != nil {
		return Result{}, err
	}
	pal := lightPalette()
	kind := "light"
	if strings.EqualFold(strings.TrimSpace(theme), "dark") {
		pal = darkPalette()
		kind = "dark"
	}
	m := &machine{env: newEnv(nil), theme: themeValue(pal, kind), seen: map[string]bool{}}
	seedGlobals(m.env)
	root := m.execTop(file)
	if isNil(root) {
		return Result{}, errors.New("没有可渲染的画布内容")
	}
	doc, err := renderDocument(root, pal)
	if err != nil {
		return Result{}, err
	}
	if m.warnings == nil {
		m.warnings = []string{}
	}
	return Result{HTML: doc, Warnings: m.warnings}, nil
}
