package canvas

import (
	"html"
	"math"
	"strconv"
	"strings"
)

type palette struct {
	text, secondary, tertiary, quaternary string
	bg, chrome, elevated                  string
	fill, fill2, fill3                    string
	stroke, stroke2                       string
	accent, onAccent, link                string
	success, danger, warning, info        string
}

func lightPalette() palette {
	return palette{
		text: "#1f2328", secondary: "#59636e", tertiary: "#6e7781", quaternary: "#8c959f",
		bg: "#ffffff", chrome: "#f6f8fa", elevated: "#ffffff",
		fill: "#eef1f4", fill2: "#e6eaee", fill3: "#f6f8fa",
		stroke: "#d0d7de", stroke2: "#e6eaee",
		accent: "#1f6feb", onAccent: "#ffffff", link: "#1f6feb",
		success: "#1a7f37", danger: "#cf222e", warning: "#9a6700", info: "#0969da",
	}
}

func darkPalette() palette {
	return palette{
		text: "#e6edf3", secondary: "#9da7b3", tertiary: "#7d8590", quaternary: "#6e7681",
		bg: "#0d1117", chrome: "#010409", elevated: "#161b22",
		fill: "#21262d", fill2: "#161b22", fill3: "#1c2128",
		stroke: "#30363d", stroke2: "#21262d",
		accent: "#4493f8", onAccent: "#ffffff", link: "#4493f8",
		success: "#3fb950", danger: "#f85149", warning: "#d29922", info: "#58a6ff",
	}
}

func themeValue(p palette, kind string) value {
	text := group(map[string]string{"primary": p.text, "secondary": p.secondary, "tertiary": p.tertiary, "quaternary": p.quaternary, "link": p.link, "onAccent": p.onAccent})
	bg := group(map[string]string{"editor": p.bg, "chrome": p.chrome, "elevated": p.elevated})
	fill := group(map[string]string{"primary": p.fill, "secondary": p.fill2, "tertiary": p.fill3, "quaternary": p.chrome})
	stroke := group(map[string]string{"primary": p.stroke, "secondary": p.stroke2, "tertiary": p.fill3})
	accent := group(map[string]string{"primary": p.accent, "control": p.accent})
	diff := group(map[string]string{"insertedLine": "#dafbe1", "removedLine": "#ffebe9"})
	tokens := &obj{}
	tokens.set("text", text)
	tokens.set("bg", bg)
	tokens.set("fill", fill)
	tokens.set("stroke", stroke)
	tokens.set("accent", accent)
	tokens.set("diff", diff)
	root := &obj{}
	root.set("kind", str(kind))
	root.set("text", text)
	root.set("bg", bg)
	root.set("fill", fill)
	root.set("stroke", stroke)
	root.set("accent", accent)
	root.set("diff", diff)
	root.set("tokens", value{kind: kObj, obj: tokens})
	return value{kind: kObj, obj: root}
}

func group(fields map[string]string) value {
	o := &obj{}
	for k, v := range fields {
		o.set(k, str(v))
	}
	return value{kind: kObj, obj: o}
}

type htmlPage struct {
	b   strings.Builder
	n   int
	pal palette
}

func renderDocument(root value, pal palette) (string, error) {
	page := &htmlPage{pal: pal}
	page.b.WriteString("<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>")
	page.b.WriteString(baseCSS(pal))
	page.b.WriteString("</style></head><body><main class=\"cv\">")
	page.writeValue(root)
	page.b.WriteString("</main></body></html>")
	if page.n > 8000 {
		return "", evalError{"画布节点过多，已停止渲染"}
	}
	return page.b.String(), nil
}

func (p *htmlPage) writeValue(v value) {
	p.n++
	if p.n > 8000 {
		return
	}
	switch v.kind {
	case kUndef, kNull, kBool:
		return
	case kStr, kNum:
		p.text(v.display())
	case kList:
		for _, c := range v.list {
			p.writeValue(c)
		}
	case kJSX:
		p.writeEl(v.jsx)
	default:
		if text := v.display(); text != "" {
			p.text(text)
		}
	}
}

func (p *htmlPage) writeEl(el *jsxEl) {
	if el == nil {
		return
	}
	if el.fragment {
		for _, c := range el.children {
			p.writeValue(c)
		}
		return
	}
	switch el.name {
	case "Stack":
		p.layout("cv-stack", el, "column")
	case "Row":
		p.layout("cv-row", el, "row")
	case "Grid":
		p.grid(el)
	case "Divider":
		p.raw(`<hr class="cv-hr"`)
		p.styleAttr(prop(el, "style"), "")
		p.raw(`>`)
	case "Spacer":
		p.raw(`<span class="cv-spacer"></span>`)
	case "H1", "H2", "H3":
		p.tag(strings.ToLower(el.name), "cv-"+strings.ToLower(el.name), el, el.children)
	case "Text":
		p.textBlock(el)
	case "Code":
		p.tag("code", "cv-code", el, el.children)
	case "Link":
		p.link(el)
	case "Card":
		p.block("section", "cv-card"+variantClass(prop(el, "variant")), el, el.children)
	case "CardHeader":
		p.cardHeader(el)
	case "CardBody":
		p.block("div", "cv-card-body", el, el.children)
	case "Button", "IconButton":
		p.button(el)
	case "Pill":
		p.pill(el)
	case "Stat":
		p.stat(el)
	case "Callout":
		p.callout(el)
	case "Table":
		p.table(el)
	case "BarChart":
		p.barChart(el)
	case "LineChart":
		p.lineChart(el)
	case "PieChart":
		p.pieChart(el)
	case "DiffStats":
		p.diffStats(el)
	case "DiffView":
		p.diffView(el)
	case "UsageBar":
		p.usageBar(el)
	case "TodoList", "TodoListCard":
		p.todos(el)
	case "CollapsibleSection":
		p.section(el)
	case "Swatch":
		p.swatch(el)
	case "TextInput", "TextArea":
		p.field(el)
	case "Checkbox", "Toggle":
		p.check(el)
	case "Select":
		p.dropdown(el)
	default:
		if intrinsic(el.name) {
			p.intrinsic(el)
			return
		}
		p.raw(`<div class="cv-unknown">`)
		p.text(el.name)
		for _, c := range el.children {
			p.writeValue(c)
		}
		p.raw(`</div>`)
	}
}

func (p *htmlPage) layout(class string, el *jsxEl, dir string) {
	extra := "display:flex;flex-direction:" + dir + ";"
	if gap, ok := numProp(el, "gap"); ok {
		extra += "gap:" + px(gap) + ";"
	}
	if dir == "row" {
		if v := strProp(el, "justify"); v != "" {
			extra += "justify-content:" + flexWord(v) + ";"
		}
		if v := strProp(el, "align"); v != "" {
			extra += "align-items:" + flexWord(v) + ";"
		}
		if truthy(prop(el, "wrap")) {
			extra += "flex-wrap:wrap;"
		}
	}
	p.block("div", class, el, el.children, extra)
}

func (p *htmlPage) grid(el *jsxEl) {
	cols := "1fr"
	v := prop(el, "columns")
	if v.kind == kNum {
		n := int(v.n)
		if n < 1 {
			n = 1
		}
		if n > 12 {
			n = 12
		}
		cols = "repeat(" + strconv.Itoa(n) + ",minmax(0,1fr))"
	} else if v.kind == kStr && safeCSSValue(v.s) {
		cols = v.s
	}
	extra := "display:grid;grid-template-columns:" + cols + ";"
	if gap, ok := numProp(el, "gap"); ok {
		extra += "gap:" + px(gap) + ";"
	}
	p.block("div", "cv-grid", el, el.children, extra)
}

func (p *htmlPage) textBlock(el *jsxEl) {
	class := "cv-text"
	if strProp(el, "tone") != "" {
		class += " tone-" + safeWord(strProp(el, "tone"))
	}
	if strProp(el, "size") == "small" {
		class += " is-small"
	}
	if w := strProp(el, "weight"); w != "" {
		class += " w-" + safeWord(w)
	}
	if truthy(prop(el, "italic")) {
		class += " is-italic"
	}
	p.raw(`<p class="` + class + `"`)
	p.styleAttr(prop(el, "style"), "")
	p.raw(`>`)
	for _, c := range el.children {
		if c.kind == kStr {
			p.richText(c.s)
		} else {
			p.writeValue(c)
		}
	}
	p.raw(`</p>`)
}

func (p *htmlPage) richText(s string) {
	for len(s) > 0 {
		code := strings.IndexByte(s, '`')
		link := strings.Index(s, "[")
		if code >= 0 && (link < 0 || code < link) {
			p.text(s[:code])
			rest := s[code+1:]
			end := strings.IndexByte(rest, '`')
			if end < 0 {
				p.text(s[code:])
				return
			}
			p.raw(`<code class="cv-code">`)
			p.text(rest[:end])
			p.raw(`</code>`)
			s = rest[end+1:]
			continue
		}
		if link >= 0 {
			p.text(s[:link])
			rest := s[link:]
			if label, href, next, ok := markdownLink(rest); ok {
				p.anchor(href, label)
				s = next
				continue
			}
			p.text("[")
			s = rest[1:]
			continue
		}
		p.text(s)
		return
	}
}

func markdownLink(s string) (label, href, next string, ok bool) {
	if !strings.HasPrefix(s, "[") {
		return "", "", s, false
	}
	end := strings.IndexByte(s, ']')
	if end < 0 || end+1 >= len(s) || s[end+1] != '(' {
		return "", "", s, false
	}
	close := strings.IndexByte(s[end+2:], ')')
	if close < 0 {
		return "", "", s, false
	}
	return s[1:end], s[end+2 : end+2+close], s[end+2+close+1:], true
}

func (p *htmlPage) link(el *jsxEl) {
	href := strProp(el, "href")
	safe := safeURL(href)
	if safe == "" {
		for _, c := range el.children {
			p.writeValue(c)
		}
		return
	}
	p.raw(`<a href="` + html.EscapeString(safe) + `">`)
	if len(el.children) == 0 {
		p.text(href)
	} else {
		for _, c := range el.children {
			p.writeValue(c)
		}
	}
	p.raw(`</a>`)
}

func (p *htmlPage) cardHeader(el *jsxEl) {
	p.raw(`<header class="cv-card-hd"`)
	p.styleAttr(prop(el, "style"), "")
	p.raw(`><div>`)
	for _, c := range el.children {
		p.writeValue(c)
	}
	p.raw(`</div>`)
	if trailing := prop(el, "trailing"); !isNil(trailing) {
		p.raw(`<div>`)
		p.writeValue(trailing)
		p.raw(`</div>`)
	}
	p.raw(`</header>`)
}

func (p *htmlPage) button(el *jsxEl) {
	class := "cv-btn"
	if v := strProp(el, "variant"); v != "" {
		class += " v-" + safeWord(v)
	}
	disabled := ""
	if truthy(prop(el, "disabled")) {
		disabled = " disabled"
	}
	p.raw(`<button type="button" class="` + class + `"` + disabled)
	p.styleAttr(prop(el, "style"), "")
	p.raw(`>`)
	for _, c := range el.children {
		p.writeValue(c)
	}
	p.raw(`</button>`)
}

func (p *htmlPage) pill(el *jsxEl) {
	class := "cv-pill"
	if truthy(prop(el, "active")) {
		class += " is-active"
	}
	if strProp(el, "size") == "sm" {
		class += " is-sm"
	}
	p.raw(`<span class="` + class + `"`)
	p.styleAttr(prop(el, "style"), "")
	p.raw(`>`)
	if lead := prop(el, "leadingContent"); !isNil(lead) {
		p.writeValue(lead)
	}
	for _, c := range el.children {
		p.writeValue(c)
	}
	if hint := strProp(el, "keyboardHint"); hint != "" {
		p.raw(` <small>`)
		p.text(hint)
		p.raw(`</small>`)
	}
	p.raw(`</span>`)
}

func (p *htmlPage) stat(el *jsxEl) {
	class := "cv-stat"
	if tone := strProp(el, "tone"); tone != "" {
		class += " tone-" + safeWord(tone)
	}
	p.raw(`<div class="` + class + `"`)
	p.styleAttr(prop(el, "style"), "")
	p.raw(`><strong>`)
	p.writeValue(prop(el, "value"))
	p.raw(`</strong><span>`)
	p.text(strProp(el, "label"))
	p.raw(`</span></div>`)
}

func (p *htmlPage) callout(el *jsxEl) {
	tone := strProp(el, "tone")
	if tone == "" {
		tone = "info"
	}
	p.raw(`<aside class="cv-callout tone-` + safeWord(tone) + `"`)
	p.styleAttr(prop(el, "style"), "")
	p.raw(`>`)
	if title := prop(el, "title"); !isNil(title) {
		p.raw(`<strong>`)
		p.writeValue(title)
		p.raw(`</strong>`)
	}
	for _, c := range el.children {
		p.writeValue(c)
	}
	p.raw(`</aside>`)
}

func (p *htmlPage) table(el *jsxEl) {
	p.raw(`<div class="cv-table"><table><thead><tr>`)
	headers := listProp(prop(el, "headers"))
	for _, h := range headers {
		p.raw(`<th>`)
		p.writeValue(h)
		p.raw(`</th>`)
	}
	p.raw(`</tr></thead><tbody>`)
	rows := listProp(prop(el, "rows"))
	tones := listProp(prop(el, "rowTone"))
	if len(rows) == 0 {
		msg := strProp(el, "emptyMessage")
		if msg == "" {
			msg = "没有数据"
		}
		p.raw(`<tr><td colspan="` + strconv.Itoa(max(1, len(headers))) + `">`)
		p.text(msg)
		p.raw(`</td></tr>`)
	}
	for i, row := range rows {
		p.raw(`<tr>`)
		cells := listProp(row)
		for j, cell := range cells {
			p.raw(`<td>`)
			if j == 0 && i < len(tones) && tones[i].kind == kStr {
				p.raw(`<i class="dot tone-` + safeWord(tones[i].s) + `"></i>`)
			}
			p.writeValue(cell)
			p.raw(`</td>`)
		}
		p.raw(`</tr>`)
	}
	p.raw(`</tbody></table></div>`)
}

func (p *htmlPage) barChart(el *jsxEl) {
	cats, series := chartData(el)
	if len(cats) == 0 || len(series) == 0 {
		p.raw(`<p class="cv-text tone-tertiary">图表没有数据</p>`)
		return
	}
	height := 180.0
	if n, ok := numProp(el, "height"); ok && n > 40 {
		height = n
	}
	maxV := 0.0
	for _, s := range series {
		for _, n := range s.data {
			if n > maxV {
				maxV = n
			}
		}
	}
	if maxV <= 0 {
		maxV = 1
	}
	width := 640.0
	p.raw(`<figure class="cv-chart"><svg viewBox="0 0 640 220" role="img">`)
	group := float64(len(series))
	slot := width / float64(len(cats))
	barW := slot / (group + 1)
	colors := []string{p.pal.accent, p.pal.success, p.pal.warning, p.pal.danger, "#8250df"}
	for i := range cats {
		for si, s := range series {
			val := 0.0
			if i < len(s.data) {
				val = s.data[i]
			}
			h := (val / maxV) * height
			x := float64(i)*slot + float64(si)*barW + 8
			y := 190 - h
			color := colors[si%len(colors)]
			if s.tone != "" {
				color = p.toneColor(s.tone)
			}
			p.raw(`<rect x="` + fnum(x) + `" y="` + fnum(y) + `" width="` + fnum(barW-4) + `" height="` + fnum(h) + `" fill="` + color + `"></rect>`)
		}
		p.raw(`<text x="` + fnum(float64(i)*slot+slot/2) + `" y="210" text-anchor="middle" fill="` + p.pal.secondary + `" font-size="11">`)
		p.text(cats[i])
		p.raw(`</text>`)
	}
	p.raw(`</svg><figcaption>`)
	for si, s := range series {
		color := colors[si%len(colors)]
		if s.tone != "" {
			color = p.toneColor(s.tone)
		}
		p.raw(`<span><i style="background:` + color + `"></i>`)
		p.text(s.name)
		p.raw(`</span>`)
	}
	p.raw(`</figcaption></figure>`)
}

func (p *htmlPage) lineChart(el *jsxEl) {
	cats, series := chartData(el)
	if len(cats) == 0 || len(series) == 0 {
		p.raw(`<p class="cv-text tone-tertiary">图表没有数据</p>`)
		return
	}
	maxV := 0.0
	for _, s := range series {
		for _, n := range s.data {
			if n > maxV {
				maxV = n
			}
		}
	}
	if maxV <= 0 {
		maxV = 1
	}
	p.raw(`<figure class="cv-chart"><svg viewBox="0 0 640 220" role="img">`)
	colors := []string{p.pal.accent, p.pal.success, p.pal.warning, p.pal.danger}
	step := 600.0 / float64(max(1, len(cats)-1))
	for si, s := range series {
		var pts []string
		for i, n := range s.data {
			x := 20 + float64(i)*step
			y := 190 - (n/maxV)*170
			pts = append(pts, fnum(x)+","+fnum(y))
		}
		color := colors[si%len(colors)]
		if s.tone != "" {
			color = p.toneColor(s.tone)
		}
		p.raw(`<polyline fill="none" stroke="` + color + `" stroke-width="2" points="` + strings.Join(pts, " ") + `"></polyline>`)
	}
	for i, cat := range cats {
		p.raw(`<text x="` + fnum(20+float64(i)*step) + `" y="210" text-anchor="middle" fill="` + p.pal.secondary + `" font-size="11">`)
		p.text(cat)
		p.raw(`</text>`)
	}
	p.raw(`</svg></figure>`)
}

func (p *htmlPage) pieChart(el *jsxEl) {
	data := listProp(prop(el, "data"))
	type slice struct {
		label string
		value float64
		tone  string
	}
	var slices []slice
	total := 0.0
	for _, item := range data {
		if item.kind != kObj || item.obj == nil {
			continue
		}
		n, _ := item.obj.get("value")
		label, _ := item.obj.get("label")
		tone, _ := item.obj.get("tone")
		val := asNumber(n)
		if val < 0 || math.IsNaN(val) {
			val = 0
		}
		slices = append(slices, slice{label: label.display(), value: val, tone: tone.display()})
		total += val
	}
	if total <= 0 {
		p.raw(`<p class="cv-text tone-tertiary">图表没有数据</p>`)
		return
	}
	p.raw(`<figure class="cv-chart"><svg viewBox="0 0 220 220" role="img">`)
	angle := -math.Pi / 2
	colors := []string{p.pal.accent, p.pal.success, p.pal.warning, p.pal.danger, "#8250df"}
	for i, s := range slices {
		sweep := s.value / total * math.Pi * 2
		color := colors[i%len(colors)]
		if s.tone != "" && s.tone != "undefined" {
			color = p.toneColor(s.tone)
		}
		p.raw(arcPath(110, 110, 80, angle, angle+sweep, color))
		angle += sweep
	}
	if truthy(prop(el, "donut")) {
		p.raw(`<circle cx="110" cy="110" r="48" fill="` + p.pal.bg + `"></circle>`)
		p.raw(`<text x="110" y="114" text-anchor="middle" fill="` + p.pal.text + `" font-size="16">`)
		p.text(strconv.FormatFloat(total, 'f', -1, 64))
		p.raw(`</text>`)
	}
	p.raw(`</svg><figcaption>`)
	for i, s := range slices {
		color := colors[i%len(colors)]
		if s.tone != "" && s.tone != "undefined" {
			color = p.toneColor(s.tone)
		}
		p.raw(`<span><i style="background:` + color + `"></i>`)
		p.text(s.label)
		p.raw(`</span>`)
	}
	p.raw(`</figcaption></figure>`)
}

func arcPath(cx, cy, r, a0, a1 float64, color string) string {
	x0 := cx + r*math.Cos(a0)
	y0 := cy + r*math.Sin(a0)
	x1 := cx + r*math.Cos(a1)
	y1 := cy + r*math.Sin(a1)
	large := 0
	if a1-a0 > math.Pi {
		large = 1
	}
	return `<path fill="` + color + `" d="M` + fnum(cx) + ` ` + fnum(cy) + ` L` + fnum(x0) + ` ` + fnum(y0) + ` A` + fnum(r) + ` ` + fnum(r) + ` 0 ` + strconv.Itoa(large) + ` 1 ` + fnum(x1) + ` ` + fnum(y1) + ` Z"></path>`
}

func (p *htmlPage) diffStats(el *jsxEl) {
	add, _ := numProp(el, "additions")
	del, _ := numProp(el, "deletions")
	if add == 0 && del == 0 {
		return
	}
	p.raw(`<span class="cv-diffstat"><b class="tone-success">+` + strconv.Itoa(int(add)) + `</b><b class="tone-danger">-` + strconv.Itoa(int(del)) + `</b></span>`)
}

func (p *htmlPage) diffView(el *jsxEl) {
	p.raw(`<pre class="cv-diff">`)
	for _, line := range listProp(prop(el, "lines")) {
		kind := "unchanged"
		content := ""
		if line.kind == kObj && line.obj != nil {
			if t, ok := line.obj.get("type"); ok {
				kind = safeWord(t.display())
			}
			if c, ok := line.obj.get("content"); ok {
				content = c.display()
			}
		}
		p.raw(`<div class="ln ` + kind + `">`)
		p.text(content)
		p.raw(`</div>`)
	}
	p.raw(`</pre>`)
}

func (p *htmlPage) usageBar(el *jsxEl) {
	total, _ := numProp(el, "total")
	if total <= 0 {
		total = 1
	}
	p.raw(`<div class="cv-usage">`)
	left := prop(el, "topLeftLabel")
	right := prop(el, "topRightLabel")
	if !isNil(left) || !isNil(right) {
		p.raw(`<div class="cv-usage-labels"><span>`)
		p.writeValue(left)
		p.raw(`</span><span>`)
		p.writeValue(right)
		p.raw(`</span></div>`)
	}
	p.raw(`<div class="cv-usage-bar">`)
	colors := []string{p.pal.tertiary, "#8250df", p.pal.success, p.pal.warning, "#bf3989", p.pal.accent, "#d97706"}
	for i, seg := range listProp(prop(el, "segments")) {
		val := 0.0
		color := colors[i%len(colors)]
		if seg.kind == kObj && seg.obj != nil {
			if n, ok := seg.obj.get("value"); ok {
				val = asNumber(n)
			}
			if c, ok := seg.obj.get("color"); ok && c.kind == kStr {
				if mapped := namedColor(c.s); mapped != "" {
					color = mapped
				}
			}
		}
		if val <= 0 {
			continue
		}
		pct := val / total * 100
		p.raw(`<i style="width:` + fnum(pct) + `%;background:` + color + `"></i>`)
	}
	p.raw(`</div></div>`)
}

func (p *htmlPage) todos(el *jsxEl) {
	items := listProp(prop(el, "todos"))
	done := 0
	for _, item := range items {
		if item.kind == kObj && item.obj != nil {
			if st, ok := item.obj.get("status"); ok && st.display() == "completed" {
				done++
			}
		}
	}
	p.raw(`<div class="cv-card"><header class="cv-card-hd"><div>待办 ` + strconv.Itoa(done) + ` / ` + strconv.Itoa(len(items)) + `</div></header><div class="cv-card-body"><ul class="cv-todo">`)
	for _, item := range items {
		status := "pending"
		content := ""
		if item.kind == kObj && item.obj != nil {
			if st, ok := item.obj.get("status"); ok {
				status = safeWord(st.display())
			}
			if c, ok := item.obj.get("content"); ok {
				content = c.display()
			}
		}
		p.raw(`<li class="` + status + `"><i></i>`)
		p.text(content)
		p.raw(`</li>`)
	}
	p.raw(`</ul></div></div>`)
}

func (p *htmlPage) section(el *jsxEl) {
	p.raw(`<section class="cv-fold"`)
	p.styleAttr(prop(el, "style"), "")
	p.raw(`><header><strong>`)
	p.text(strProp(el, "title"))
	p.raw(`</strong>`)
	if n, ok := numProp(el, "count"); ok {
		p.raw(`<span>` + strconv.Itoa(int(n)) + `</span>`)
	}
	if trailing := prop(el, "trailing"); !isNil(trailing) {
		p.writeValue(trailing)
	}
	p.raw(`</header><div>`)
	for _, c := range el.children {
		p.writeValue(c)
	}
	p.raw(`</div></section>`)
}

func (p *htmlPage) swatch(el *jsxEl) {
	color := p.pal.accent
	if c := strProp(el, "color"); c != "" {
		if named := namedColor(c); named != "" {
			color = named
		} else if strings.HasPrefix(c, "#") && safeCSSValue(c) {
			color = c
		}
	}
	p.raw(`<i class="cv-swatch" style="background:` + color + `"></i>`)
}

func (p *htmlPage) field(el *jsxEl) {
	val := ""
	if v := prop(el, "value"); !isNil(v) {
		val = v.display()
	}
	if el.name == "TextArea" {
		p.raw(`<textarea readonly class="cv-input" rows="4">`)
		p.text(val)
		p.raw(`</textarea>`)
		return
	}
	p.raw(`<input readonly class="cv-input" value="`)
	p.raw(html.EscapeString(val))
	p.raw(`">`)
}

func (p *htmlPage) check(el *jsxEl) {
	checked := ""
	if truthy(prop(el, "checked")) {
		checked = " checked"
	}
	p.raw(`<label class="cv-check"><input type="checkbox" disabled` + checked + `>`)
	for _, c := range el.children {
		p.writeValue(c)
	}
	if label := strProp(el, "label"); label != "" {
		p.text(label)
	}
	p.raw(`</label>`)
}

func (p *htmlPage) dropdown(el *jsxEl) {
	current := prop(el, "value")
	label := current.display()
	for _, opt := range listProp(prop(el, "options")) {
		if opt.kind == kObj && opt.obj != nil {
			val, _ := opt.obj.get("value")
			if val.display() == current.display() {
				if text, ok := opt.obj.get("label"); ok {
					label = text.display()
				}
			}
		}
	}
	p.raw(`<div class="cv-input">`)
	p.text(label)
	p.raw(`</div>`)
}

func (p *htmlPage) intrinsic(el *jsxEl) {
	if !intrinsic(el.name) {
		return
	}
	p.raw(`<` + el.name)
	if className := strProp(el, "className"); className != "" && safeWord(className) == className {
		p.raw(` class="` + html.EscapeString(className) + `"`)
	}
	p.attr("href", safeURL(strProp(el, "href")))
	for _, key := range []string{"id", "role", "title", "d", "fill", "stroke", "viewBox", "points", "cx", "cy", "r", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "rx", "ry"} {
		if v := prop(el, key); v.kind == kStr || v.kind == kNum {
			text := v.display()
			if safeCSSValue(text) || key == "d" && safePath(text) {
				p.raw(` ` + key + `="` + html.EscapeString(text) + `"`)
			}
		}
	}
	p.styleAttr(prop(el, "style"), "")
	if voidTag(el.name) {
		p.raw(`>`)
		return
	}
	p.raw(`>`)
	for _, c := range el.children {
		p.writeValue(c)
	}
	p.raw(`</` + el.name + `>`)
}

func (p *htmlPage) block(tag, class string, el *jsxEl, children []value, extra ...string) {
	p.raw(`<` + tag + ` class="` + class + `"`)
	add := ""
	if len(extra) > 0 {
		add = extra[0]
	}
	p.styleAttr(prop(el, "style"), add)
	p.raw(`>`)
	for _, c := range children {
		p.writeValue(c)
	}
	p.raw(`</` + tag + `>`)
}

func (p *htmlPage) tag(tag, class string, el *jsxEl, children []value) {
	p.block(tag, class, el, children)
}

func (p *htmlPage) styleAttr(v value, extra string) {
	css := extra + cssFrom(v)
	if css == "" {
		return
	}
	p.raw(` style="` + html.EscapeString(css) + `"`)
}

func (p *htmlPage) attr(name, val string) {
	if val == "" {
		return
	}
	p.raw(` ` + name + `="` + html.EscapeString(val) + `"`)
}

func (p *htmlPage) text(s string) {
	p.b.WriteString(html.EscapeString(s))
}

func (p *htmlPage) raw(s string) { p.b.WriteString(s) }

func (p *htmlPage) anchor(href, label string) {
	safe := safeURL(href)
	if label == "" {
		label = href
	}
	if safe == "" {
		p.text(label)
		return
	}
	p.raw(`<a href="` + html.EscapeString(safe) + `" rel="noreferrer noopener">`)
	p.text(label)
	p.raw(`</a>`)
}

func (p *htmlPage) toneColor(tone string) string {
	switch tone {
	case "success":
		return p.pal.success
	case "danger":
		return p.pal.danger
	case "warning":
		return p.pal.warning
	case "info":
		return p.pal.info
	default:
		return p.pal.secondary
	}
}

func prop(el *jsxEl, name string) value {
	if el == nil || el.props == nil {
		return undef()
	}
	v, _ := el.props.get(name)
	return v
}

func strProp(el *jsxEl, name string) string {
	v := prop(el, name)
	if v.kind == kStr {
		return v.s
	}
	return ""
}

func numProp(el *jsxEl, name string) (float64, bool) {
	v := prop(el, name)
	if v.kind == kNum {
		return v.n, true
	}
	return 0, false
}

func listProp(v value) []value {
	if v.kind == kList {
		return v.list
	}
	return nil
}

type chartSeries struct {
	name string
	data []float64
	tone string
}

func chartData(el *jsxEl) ([]string, []chartSeries) {
	var cats []string
	for _, c := range listProp(prop(el, "categories")) {
		cats = append(cats, c.display())
	}
	var series []chartSeries
	for _, s := range listProp(prop(el, "series")) {
		if s.kind != kObj || s.obj == nil {
			continue
		}
		name, _ := s.obj.get("name")
		tone, _ := s.obj.get("tone")
		dataVal, _ := s.obj.get("data")
		var data []float64
		for _, n := range listProp(dataVal) {
			data = append(data, asNumber(n))
		}
		series = append(series, chartSeries{name: name.display(), data: data, tone: tone.display()})
	}
	return cats, series
}

func variantClass(v value) string {
	if v.kind == kStr && v.s == "borderless" {
		return " is-borderless"
	}
	return ""
}

func flexWord(v string) string {
	switch v {
	case "start", "center", "end", "stretch", "space-between":
		if v == "start" {
			return "flex-start"
		}
		if v == "end" {
			return "flex-end"
		}
		return v
	default:
		return "flex-start"
	}
}

func px(n float64) string {
	return strconv.FormatFloat(n, 'f', -1, 64) + "px"
}

func fnum(n float64) string {
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return "0"
	}
	return strconv.FormatFloat(n, 'f', 1, 64)
}

func cssFrom(v value) string {
	if v.kind != kObj || v.obj == nil {
		return ""
	}
	var b strings.Builder
	for i, key := range v.obj.keys {
		name := kebab(key)
		if !safeCSSName(name) {
			continue
		}
		val := cssValue(name, v.obj.vals[i])
		if val == "" {
			continue
		}
		b.WriteString(name)
		b.WriteByte(':')
		b.WriteString(val)
		b.WriteByte(';')
	}
	return b.String()
}

func cssValue(name string, v value) string {
	switch v.kind {
	case kNum:
		if unitless(name) {
			return strconv.FormatFloat(v.n, 'f', -1, 64)
		}
		return px(v.n)
	case kStr:
		if !safeCSSValue(v.s) {
			return ""
		}
		return v.s
	default:
		return ""
	}
}

func unitless(name string) bool {
	switch name {
	case "opacity", "z-index", "font-weight", "flex", "flex-grow", "flex-shrink", "line-height", "order":
		return true
	default:
		return false
	}
}

func kebab(s string) string {
	var b strings.Builder
	for i, r := range s {
		if r >= 'A' && r <= 'Z' {
			if i > 0 {
				b.WriteByte('-')
			}
			b.WriteRune(r + ('a' - 'A'))
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

func safeCSSName(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r != '-' && (r < 'a' || r > 'z') {
			return false
		}
	}
	return true
}

func safeCSSValue(s string) bool {
	if s == "" || len(s) > 300 {
		return false
	}
	lower := strings.ToLower(s)
	if strings.Contains(lower, "url(") || strings.Contains(lower, "expression") || strings.Contains(lower, "javascript") || strings.ContainsAny(s, "<>{}") || strings.Contains(s, "\n") {
		return false
	}
	return true
}

func safeWord(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "neutral"
	}
	return b.String()
}

func safeURL(s string) string {
	lower := strings.ToLower(strings.TrimSpace(s))
	if strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "mailto:") {
		return strings.TrimSpace(s)
	}
	return ""
}

func safePath(s string) bool {
	return s != "" && !strings.ContainsAny(s, "\"'<>")
}

func intrinsic(name string) bool {
	switch name {
	case "div", "span", "p", "strong", "em", "code", "pre", "a", "ul", "ol", "li", "br", "hr",
		"h1", "h2", "h3", "h4", "small", "section", "header", "footer", "nav", "label",
		"svg", "path", "circle", "rect", "line", "polyline", "polygon", "text", "g":
		return true
	default:
		return false
	}
}

func voidTag(name string) bool {
	return name == "br" || name == "hr"
}

func namedColor(name string) string {
	switch name {
	case "gray":
		return "#8c959f"
	case "purple":
		return "#8250df"
	case "green":
		return "#1a7f37"
	case "yellow":
		return "#d4a72c"
	case "pink":
		return "#bf3989"
	case "blue":
		return "#0969da"
	case "orange":
		return "#d97706"
	case "red":
		return "#cf222e"
	default:
		return ""
	}
}

func baseCSS(p palette) string {
	scheme := "light"
	if p.bg == "#0d1117" {
		scheme = "dark"
	}
	return `:root{color-scheme:` + scheme + `}
html,body{height:100%}
body{margin:0;overflow:auto;background:` + p.bg + `;color:` + p.text + `;font:14px/1.45 ui-sans-serif,system-ui,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.cv{display:flex;flex-direction:column;gap:12px;padding:4px 2px 20px}
.cv-stack,.cv-row,.cv-grid{min-width:0}
.cv-row{align-items:center}
h1,h2,h3{margin:0;font-weight:590}
.cv-h1{font-size:24px;line-height:30px}
.cv-h2{font-size:18px;line-height:24px}
.cv-h3{font-size:16px;line-height:22px}
.cv-text{margin:0}
.cv-text.tone-secondary{color:` + p.secondary + `}
.cv-text.tone-tertiary{color:` + p.tertiary + `}
.cv-text.tone-quaternary{color:` + p.quaternary + `}
.cv-text.is-small{font-size:12px;line-height:16px}
.cv-text.w-medium{font-weight:500}
.cv-text.w-semibold{font-weight:600}
.cv-text.w-bold{font-weight:700}
.cv-text.is-italic{font-style:italic}
.cv-code{font:0.92em/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;background:` + p.fill3 + `;padding:0 4px;border-radius:4px}
a{color:` + p.link + `}
.cv-hr{border:0;border-top:1px solid ` + p.stroke2 + `;margin:4px 0;width:100%}
.cv-spacer{flex:1}
.cv-card{border:1px solid ` + p.stroke + `;border-radius:8px;background:` + p.elevated + `;overflow:hidden}
.cv-card.is-borderless{border:0;background:transparent}
.cv-card-hd{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:8px 12px;font-size:12px;border-bottom:1px solid ` + p.stroke2 + `}
.cv-card-body{padding:12px}
.cv-btn{border:1px solid ` + p.stroke + `;background:` + p.fill3 + `;color:` + p.text + `;border-radius:6px;padding:2px 8px;font:inherit}
.cv-btn.v-primary{background:` + p.accent + `;color:` + p.onAccent + `;border-color:` + p.accent + `}
.cv-btn.v-ghost{background:transparent;border-color:transparent}
.cv-pill{display:inline-flex;gap:4px;align-items:center;border:1px solid ` + p.stroke + `;border-radius:999px;padding:2px 8px;font-size:12px}
.cv-pill.is-active{background:` + p.fill + `}
.cv-pill.is-sm{padding:0 6px}
.cv-stat{display:flex;flex-direction:column;min-width:72px}
.cv-stat strong{font-size:20px;font-weight:590}
.cv-stat span{color:` + p.secondary + `;font-size:12px}
.tone-success{color:` + p.success + `}
.tone-danger{color:` + p.danger + `}
.tone-warning{color:` + p.warning + `}
.tone-info{color:` + p.info + `}
.cv-callout{border:1px solid ` + p.stroke + `;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;background:` + p.fill3 + `}
.cv-table{overflow:auto;border:1px solid ` + p.stroke + `;border-radius:8px}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid ` + p.stroke2 + `;vertical-align:top}
th{font-size:12px;color:` + p.secondary + `;font-weight:590}
.dot{display:inline-block;width:7px;height:7px;border-radius:99px;margin-right:6px;background:` + p.tertiary + `}
.dot.tone-success{background:` + p.success + `}
.dot.tone-danger{background:` + p.danger + `}
.dot.tone-warning{background:` + p.warning + `}
.dot.tone-info{background:` + p.info + `}
.cv-chart{margin:0}
.cv-chart svg{width:100%;height:auto;display:block}
.cv-chart figcaption{display:flex;gap:12px;flex-wrap:wrap;color:` + p.secondary + `;font-size:12px}
.cv-chart figcaption i{display:inline-block;width:8px;height:8px;margin-right:4px}
.cv-diff{margin:0;overflow:auto;font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}
.cv-diff .ln{padding:0 8px}
.cv-diff .added{background:#dafbe1}
.cv-diff .removed{background:#ffebe9}
.cv-usage-labels{display:flex;justify-content:space-between;font-size:12px;color:` + p.secondary + `}
.cv-usage-bar{display:flex;height:8px;border-radius:99px;overflow:hidden;background:` + p.fill + `}
.cv-todo{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.cv-todo li{display:flex;gap:8px;align-items:flex-start}
.cv-todo i{width:8px;height:8px;margin-top:6px;border-radius:99px;background:` + p.stroke + `;flex:none}
.cv-todo .completed{color:` + p.secondary + `}
.cv-todo .completed i{background:` + p.success + `}
.cv-todo .in_progress i{background:` + p.info + `}
.cv-fold header{display:flex;gap:8px;align-items:center}
.cv-input{box-sizing:border-box;width:100%;border:1px solid ` + p.stroke + `;background:` + p.bg + `;color:` + p.text + `;border-radius:6px;padding:4px 8px;font:inherit}
.cv-check{display:inline-flex;gap:6px;align-items:center}
.cv-swatch{display:inline-block;width:10px;height:10px;border-radius:2px}
.cv-unknown{border:1px dashed ` + p.stroke + `;padding:8px;border-radius:8px}
.cv-diffstat{display:inline-flex;gap:6px;font-variant-numeric:tabular-nums}
`
}

func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}
