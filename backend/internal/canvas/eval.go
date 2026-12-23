package canvas

import (
	"math"
	"strconv"
	"strings"
	"time"
)

const (
	maxSteps = 100000
	maxDepth = 200
)

type evalError struct{ msg string }

func (e evalError) Error() string { return e.msg }

type env struct {
	parent *env
	vars   map[string]value
}

func newEnv(parent *env) *env {
	return &env{parent: parent, vars: map[string]value{}}
}

func (e *env) get(name string) (value, bool) {
	for e != nil {
		if v, ok := e.vars[name]; ok {
			return v, true
		}
		e = e.parent
	}
	return undef(), false
}

func (e *env) set(name string, v value) {
	if name == "" {
		return
	}
	e.vars[name] = v
}

type machine struct {
	env      *env
	theme    value
	steps    int
	depth    int
	warnings []string
	seen     map[string]bool
}

func (m *machine) warn(msg string) {
	if m.seen[msg] || len(m.warnings) >= 12 {
		return
	}
	if m.seen == nil {
		m.seen = map[string]bool{}
	}
	m.seen[msg] = true
	m.warnings = append(m.warnings, msg)
}

func (m *machine) fail(msg string) {
	panic(evalError{msg})
}

func (m *machine) tick() {
	m.steps++
	if m.steps > maxSteps {
		m.fail("画布计算超出步数上限")
	}
}

func (m *machine) eval(e expr) value {
	if e == nil {
		return undef()
	}
	m.tick()
	m.depth++
	if m.depth > maxDepth {
		m.fail("画布计算嵌套过深")
	}
	defer func() { m.depth-- }()
	switch n := e.(type) {
	case *litExpr:
		return n.v
	case *identExpr:
		if v, ok := m.env.get(n.name); ok {
			return v
		}
		m.warn("未定义的标识符 " + n.name)
		return undef()
	case *unaryExpr:
		return m.evalUnary(n)
	case *binaryExpr:
		return m.evalBinary(n)
	case *condExpr:
		if truthy(m.eval(n.test)) {
			return m.eval(n.yes)
		}
		return m.eval(n.no)
	case *arrayExpr:
		return m.evalArray(n)
	case *objExpr:
		return m.evalObject(n)
	case *tplExpr:
		return m.evalTpl(n)
	case *callExpr:
		return m.call(m.eval(n.callee), m.evalArgs(n.args))
	case *memberExpr:
		return m.evalMember(n)
	case *jsxExpr:
		return m.evalJSX(n)
	case *funcExpr:
		fn := *n.fn
		fn.env = m.env
		return value{kind: kFunc, fn: &fn}
	case *newExpr:
		return m.evalNew(n)
	default:
		m.fail("无法计算表达式")
		return undef()
	}
}

func (m *machine) evalArgs(args []argExpr) []value {
	var out []value
	for _, a := range args {
		v := m.eval(a.expr)
		if a.spread {
			if v.kind == kList {
				out = append(out, v.list...)
				continue
			}
			m.warn("展开参数不是数组")
		}
		out = append(out, v)
	}
	return out
}

func (m *machine) evalUnary(n *unaryExpr) value {
	if n.op == "typeof" {
		v := m.eval(n.x)
		switch v.kind {
		case kUndef:
			return str("undefined")
		case kBool:
			return str("boolean")
		case kNum:
			return str("number")
		case kStr:
			return str("string")
		case kFunc:
			return str("function")
		default:
			return str("object")
		}
	}
	if n.op == "void" || n.op == "delete" {
		m.eval(n.x)
		return undef()
	}
	if n.op == "await" {
		return m.eval(n.x)
	}
	v := m.eval(n.x)
	switch n.op {
	case "!":
		return boolean(!truthy(v))
	case "-":
		return num(-asNumber(v))
	case "+":
		return num(asNumber(v))
	case "++", "--":
		m.warn("不执行自增或自减，只保留当前值")
		return v
	default:
		return v
	}
}

func (m *machine) evalBinary(n *binaryExpr) value {
	if n.op == "&&" {
		left := m.eval(n.left)
		if !truthy(left) {
			return left
		}
		return m.eval(n.right)
	}
	if n.op == "||" {
		left := m.eval(n.left)
		if truthy(left) {
			return left
		}
		return m.eval(n.right)
	}
	if n.op == "??" {
		left := m.eval(n.left)
		if !isNil(left) {
			return left
		}
		return m.eval(n.right)
	}
	left := m.eval(n.left)
	right := m.eval(n.right)
	switch n.op {
	case "+":
		if left.kind == kStr || right.kind == kStr {
			return str(left.display() + right.display())
		}
		return num(asNumber(left) + asNumber(right))
	case "-":
		return num(asNumber(left) - asNumber(right))
	case "*":
		return num(asNumber(left) * asNumber(right))
	case "/":
		return num(asNumber(left) / asNumber(right))
	case "%":
		r := asNumber(right)
		if r == 0 {
			return num(math.NaN())
		}
		return num(math.Mod(asNumber(left), r))
	case "===":
		return boolean(strictEq(left, right))
	case "!==":
		return boolean(!strictEq(left, right))
	case "==":
		return boolean(looseEq(left, right))
	case "!=":
		return boolean(!looseEq(left, right))
	case "<":
		return boolean(compare(left, right) < 0)
	case ">":
		return boolean(compare(left, right) > 0)
	case "<=":
		return boolean(compare(left, right) <= 0)
	case ">=":
		return boolean(compare(left, right) >= 0)
	case "in":
		if right.kind == kObj {
			_, ok := right.obj.get(left.display())
			return boolean(ok)
		}
		return boolean(false)
	case "instanceof":
		return boolean(false)
	default:
		m.warn("不支持运算符 " + n.op)
		return undef()
	}
}

func strictEq(a, b value) bool {
	if a.kind != b.kind {
		return false
	}
	switch a.kind {
	case kUndef, kNull:
		return true
	case kBool:
		return a.b == b.b
	case kNum:
		return a.n == b.n
	case kStr:
		return a.s == b.s
	default:
		return false
	}
}

func looseEq(a, b value) bool {
	if a.kind == b.kind {
		return strictEq(a, b)
	}
	if isNil(a) && isNil(b) {
		return true
	}
	if a.kind == kNum || b.kind == kNum {
		return asNumber(a) == asNumber(b)
	}
	return a.display() == b.display()
}

func compare(a, b value) int {
	if a.kind == kStr && b.kind == kStr {
		return strings.Compare(a.s, b.s)
	}
	an, bn := asNumber(a), asNumber(b)
	if an < bn {
		return -1
	}
	if an > bn {
		return 1
	}
	return 0
}

func (m *machine) evalArray(n *arrayExpr) value {
	var list []value
	for _, el := range n.elems {
		v := m.eval(el.expr)
		if el.spread && v.kind == kList {
			list = append(list, v.list...)
			continue
		}
		list = append(list, v)
	}
	return value{kind: kList, list: list}
}

func (m *machine) evalObject(n *objExpr) value {
	o := &obj{}
	for _, f := range n.fields {
		if f.spread != nil {
			v := m.eval(f.spread)
			if v.kind == kObj && v.obj != nil {
				for i, k := range v.obj.keys {
					o.set(k, v.obj.vals[i])
				}
			}
			continue
		}
		key := f.key
		if f.computed != nil {
			key = m.eval(f.computed).display()
		}
		o.set(key, m.eval(f.value))
	}
	return value{kind: kObj, obj: o}
}

func (m *machine) evalTpl(n *tplExpr) value {
	var b strings.Builder
	for i, part := range n.parts {
		b.WriteString(part)
		if i < len(n.exprs) {
			b.WriteString(m.eval(n.exprs[i]).display())
		}
	}
	return str(b.String())
}

func (m *machine) evalMember(n *memberExpr) value {
	obj := m.eval(n.obj)
	if isNil(obj) {
		if n.optional {
			return undef()
		}
		m.warn("不能读取空值的属性")
		return undef()
	}
	if n.index != nil {
		idx := m.eval(n.index)
		return indexValue(obj, idx)
	}
	if obj.kind == kObj {
		if v, ok := obj.obj.get(n.name); ok {
			return v
		}
		return undef()
	}
	if n.name == "length" && (obj.kind == kList || obj.kind == kStr) {
		if obj.kind == kList {
			return num(float64(len(obj.list)))
		}
		return num(float64(len([]rune(obj.s))))
	}
	recv := obj
	return value{kind: kFunc, s: n.name, recv: &recv, fn: &function{builtin: "method:" + n.name}}
}

func indexValue(obj, idx value) value {
	if obj.kind == kList {
		i := int(asNumber(idx))
		if i < 0 {
			i = len(obj.list) + i
		}
		if i >= 0 && i < len(obj.list) {
			return obj.list[i]
		}
		return undef()
	}
	if obj.kind == kObj {
		if v, ok := obj.obj.get(idx.display()); ok {
			return v
		}
		return undef()
	}
	if obj.kind == kStr {
		rs := []rune(obj.s)
		i := int(asNumber(idx))
		if i >= 0 && i < len(rs) {
			return str(string(rs[i]))
		}
	}
	return undef()
}

func (m *machine) evalJSX(n *jsxExpr) value {
	props := &obj{}
	for _, a := range n.attrs {
		if a.spread != nil {
			v := m.eval(a.spread)
			if v.kind == kObj && v.obj != nil {
				for i, k := range v.obj.keys {
					props.set(k, v.obj.vals[i])
				}
			}
			continue
		}
		if a.value != nil {
			props.set(a.name, m.eval(a.value))
		}
	}
	var children []value
	for _, c := range n.children {
		flatten(m.eval(c), &children)
	}
	if len(children) > 0 {
		props.set("children", value{kind: kList, list: children})
	}
	if n.fragment || n.name == "" || n.name == "Fragment" || n.name == "React.Fragment" {
		return value{kind: kJSX, jsx: &jsxEl{fragment: true, children: children}}
	}
	if el, ok := m.resolveTag(n.name, props, children); ok {
		return el
	}
	if isIntrinsic(n.name) {
		return value{kind: kJSX, jsx: &jsxEl{name: n.name, props: props, children: children}}
	}
	m.warn("未知组件 " + n.name)
	return value{kind: kJSX, jsx: &jsxEl{name: n.name, props: props, children: children}}
}

func (m *machine) resolveTag(name string, props *obj, children []value) (value, bool) {
	v, ok := m.lookupTag(name)
	if !ok {
		return undef(), false
	}
	propsVal := value{kind: kObj, obj: props}
	if v.kind == kFunc && v.fn != nil && v.fn.builtin == "" {
		return m.call(v, []value{propsVal}), true
	}
	if v.kind == kComp {
		tag := v.s
		if tag == "" {
			tag = name
		}
		return value{kind: kJSX, jsx: &jsxEl{name: tag, props: props, children: children}}, true
	}
	return undef(), false
}

func (m *machine) lookupTag(name string) (value, bool) {
	if v, ok := m.env.get(name); ok {
		return v, true
	}
	if !strings.Contains(name, ".") {
		return undef(), false
	}
	parts := strings.Split(name, ".")
	v, ok := m.env.get(parts[0])
	if !ok {
		return undef(), false
	}
	for _, part := range parts[1:] {
		if v.kind != kObj || v.obj == nil {
			return undef(), false
		}
		v, ok = v.obj.get(part)
		if !ok {
			return undef(), false
		}
	}
	return v, true
}

func flatten(v value, out *[]value) {
	switch v.kind {
	case kUndef, kNull, kBool:
		return
	case kList:
		for _, c := range v.list {
			flatten(c, out)
		}
	case kJSX:
		if v.jsx != nil && v.jsx.fragment {
			for _, c := range v.jsx.children {
				flatten(c, out)
			}
			return
		}
		*out = append(*out, v)
	default:
		*out = append(*out, v)
	}
}

func isIntrinsic(name string) bool {
	if name == "" {
		return false
	}
	r := rune(name[0])
	return r >= 'a' && r <= 'z'
}

func (m *machine) call(fn value, args []value) value {
	m.tick()
	if fn.kind == kFunc && fn.fn != nil && strings.HasPrefix(fn.fn.builtin, "method:") {
		return m.callMethod(fn, args)
	}
	if fn.kind == kFunc && fn.fn != nil && strings.HasPrefix(fn.fn.builtin, "hook:") {
		return m.callHook(strings.TrimPrefix(fn.fn.builtin, "hook:"), args)
	}
	if fn.kind == kFunc && fn.fn != nil && strings.HasPrefix(fn.fn.builtin, "glob:") {
		return m.callGlobal(strings.TrimPrefix(fn.fn.builtin, "glob:"), args)
	}
	if fn.kind != kFunc || fn.fn == nil || fn.fn.builtin != "" {
		m.warn("调用了不可执行的函数")
		return undef()
	}
	child := newEnv(fn.fn.env)
	for i, p := range fn.fn.params {
		var arg value
		if i < len(args) {
			arg = args[i]
		} else if p.deflt != nil {
			arg = m.eval(p.deflt)
		} else {
			arg = undef()
		}
		prev := m.env
		m.env = child
		m.bind(child, p, arg)
		m.env = prev
	}
	prev := m.env
	m.env = child
	defer func() { m.env = prev }()
	if fn.fn.expr != nil {
		return m.eval(fn.fn.expr)
	}
	v, ret := m.exec(fn.fn.body)
	if ret {
		return v
	}
	return undef()
}

func (m *machine) exec(b *blockStmt) (value, bool) {
	if b == nil {
		return undef(), false
	}
	for _, st := range b.list {
		switch n := st.(type) {
		case *emptyStmt:
		case *constStmt:
			m.bind(m.env, n.pat, m.eval(n.val))
		case *exprStmt:
			m.eval(n.val)
		case *returnStmt:
			return m.eval(n.val), true
		case *ifStmt:
			if truthy(m.eval(n.test)) {
				v, ok := m.execStmt(n.yes)
				if ok {
					return v, true
				}
			} else if n.no != nil {
				v, ok := m.execStmt(n.no)
				if ok {
					return v, true
				}
			}
		case *forOfStmt:
			v, ok := m.execFor(n)
			if ok {
				return v, true
			}
		case *blockStmt:
			v, ok := m.exec(n)
			if ok {
				return v, true
			}
		default:
			m.fail("不支持的语句")
		}
	}
	return undef(), false
}

func (m *machine) execStmt(st stmt) (value, bool) {
	return m.exec(&blockStmt{list: []stmt{st}})
}

func (m *machine) execFor(n *forOfStmt) (value, bool) {
	src := m.eval(n.src)
	var items []value
	if n.in {
		if src.kind == kObj && src.obj != nil {
			for _, k := range src.obj.keys {
				items = append(items, str(k))
			}
		}
	} else if src.kind == kList {
		items = src.list
	} else if src.kind == kStr {
		for _, r := range src.s {
			items = append(items, str(string(r)))
		}
	}
	parent := m.env
	for i, item := range items {
		if i > 5000 {
			m.fail("循环次数过多")
		}
		child := newEnv(parent)
		m.bind(child, n.pat, item)
		m.env = child
		v, ok := m.execStmt(n.body)
		m.env = parent
		if ok {
			return v, true
		}
	}
	return undef(), false
}

func (m *machine) bind(e *env, pat pattern, v value) {
	if isNil(v) && pat.deflt != nil {
		v = m.eval(pat.deflt)
	}
	switch pat.kind {
	case "name":
		e.set(pat.name, v)
	case "rest":
		e.set(pat.name, v)
	case "skip":
	case "array":
		for i, item := range pat.items {
			if item.kind == "rest" {
				rest := []value{}
				if v.kind == kList && i < len(v.list) {
					rest = append(rest, v.list[i:]...)
				}
				e.set(item.name, value{kind: kList, list: rest})
				return
			}
			var el value
			if v.kind == kList && i < len(v.list) {
				el = v.list[i]
			} else {
				el = undef()
			}
			m.bind(e, item, el)
		}
	case "object":
		used := map[string]bool{}
		for _, field := range pat.props {
			if field.kind == "rest" {
				rest := &obj{}
				if v.kind == kObj && v.obj != nil {
					for i, k := range v.obj.keys {
						if !used[k] {
							rest.set(k, v.obj.vals[i])
						}
					}
				}
				e.set(field.name, value{kind: kObj, obj: rest})
				continue
			}
			key := field.key
			if key == "" {
				key = field.name
			}
			used[key] = true
			var el value
			if v.kind == kObj {
				el, _ = v.obj.get(key)
			}
			m.bind(e, pattern{kind: field.kind, name: field.name, items: field.items, props: field.props, deflt: field.deflt}, el)
		}
	}
}

func (m *machine) callHook(name string, args []value) value {
	switch name {
	case "useState", "useCanvasState":
		init := undef()
		if name == "useCanvasState" && len(args) > 1 {
			init = args[1]
		} else if len(args) > 0 && name == "useState" {
			init = args[0]
		}
		setter := &function{builtin: "hook:setter", env: m.env}
		return value{kind: kList, list: []value{init, {kind: kFunc, fn: setter}}}
	case "setter":
		return undef()
	case "useMemo":
		if len(args) > 0 {
			return m.call(args[0], nil)
		}
		return undef()
	case "useCallback":
		if len(args) > 0 {
			return args[0]
		}
		return undef()
	case "useRef":
		init := undef()
		if len(args) > 0 {
			init = args[0]
		}
		o := &obj{}
		o.set("current", init)
		return value{kind: kObj, obj: o}
	case "useEffect", "useLayoutEffect":
		return undef()
	case "useId":
		return str("canvas-id")
	case "useHostTheme":
		return m.theme
	case "useCanvasAction":
		return value{kind: kFunc, fn: &function{builtin: "hook:setter", env: m.env}}
	case "mergeStyle":
		o := &obj{}
		for _, a := range args {
			if a.kind == kObj && a.obj != nil {
				for i, k := range a.obj.keys {
					o.set(k, a.obj.vals[i])
				}
			}
		}
		return value{kind: kObj, obj: o}
	default:
		m.warn("未实现的函数 " + name)
		return undef()
	}
}

func (m *machine) callGlobal(name string, args []value) value {
	switch name {
	case "Object.keys":
		return m.objectKeys(args)
	case "Object.values":
		if len(args) == 0 || args[0].kind != kObj || args[0].obj == nil {
			return value{kind: kList}
		}
		return value{kind: kList, list: append([]value(nil), args[0].obj.vals...)}
	case "Object.entries":
		if len(args) == 0 || args[0].kind != kObj || args[0].obj == nil {
			return value{kind: kList}
		}
		var list []value
		for i, k := range args[0].obj.keys {
			list = append(list, value{kind: kList, list: []value{str(k), args[0].obj.vals[i]}})
		}
		return value{kind: kList, list: list}
	case "Object.assign":
		o := &obj{}
		for _, a := range args {
			if a.kind == kObj && a.obj != nil {
				for i, k := range a.obj.keys {
					o.set(k, a.obj.vals[i])
				}
			}
		}
		return value{kind: kObj, obj: o}
	case "Array.isArray":
		return boolean(len(args) > 0 && args[0].kind == kList)
	case "Number":
		if len(args) == 0 {
			return num(0)
		}
		return num(asNumber(args[0]))
	case "String":
		if len(args) == 0 {
			return str("")
		}
		return str(args[0].display())
	case "Boolean":
		if len(args) == 0 {
			return boolean(false)
		}
		return boolean(truthy(args[0]))
	case "Math.min":
		best := math.Inf(1)
		for _, a := range args {
			if a.kind == kList {
				for _, item := range a.list {
					n := asNumber(item)
					if n < best {
						best = n
					}
				}
				continue
			}
			n := asNumber(a)
			if n < best {
				best = n
			}
		}
		return num(best)
	case "Math.max":
		best := math.Inf(-1)
		for _, a := range args {
			if a.kind == kList {
				for _, item := range a.list {
					n := asNumber(item)
					if n > best {
						best = n
					}
				}
				continue
			}
			n := asNumber(a)
			if n > best {
				best = n
			}
		}
		return num(best)
	case "Math.round":
		if len(args) == 0 {
			return num(math.NaN())
		}
		return num(math.Round(asNumber(args[0])))
	case "Math.floor":
		if len(args) == 0 {
			return num(math.NaN())
		}
		return num(math.Floor(asNumber(args[0])))
	case "Math.ceil":
		if len(args) == 0 {
			return num(math.NaN())
		}
		return num(math.Ceil(asNumber(args[0])))
	case "Math.abs":
		if len(args) == 0 {
			return num(math.NaN())
		}
		return num(math.Abs(asNumber(args[0])))
	case "JSON.stringify":
		if len(args) == 0 {
			return undef()
		}
		return str(stringify(args[0], 0))
	case "memo", "forwardRef":
		if len(args) > 0 {
			return args[0]
		}
		return undef()
	default:
		m.warn("未实现的函数 " + name)
		return undef()
	}
}

func (m *machine) objectKeys(args []value) value {
	if len(args) == 0 || args[0].kind != kObj || args[0].obj == nil {
		return value{kind: kList}
	}
	list := make([]value, len(args[0].obj.keys))
	for i, k := range args[0].obj.keys {
		list[i] = str(k)
	}
	return value{kind: kList, list: list}
}

func stringify(v value, depth int) string {
	if depth > 8 {
		return "null"
	}
	switch v.kind {
	case kUndef:
		return "null"
	case kNull:
		return "null"
	case kBool:
		return v.display()
	case kNum:
		return v.display()
	case kStr:
		return strconv.Quote(v.s)
	case kList:
		parts := make([]string, len(v.list))
		for i, item := range v.list {
			parts[i] = stringify(item, depth+1)
		}
		return "[" + strings.Join(parts, ",") + "]"
	case kObj:
		if v.obj == nil {
			return "{}"
		}
		parts := make([]string, len(v.obj.keys))
		for i, k := range v.obj.keys {
			parts[i] = strconv.Quote(k) + ":" + stringify(v.obj.vals[i], depth+1)
		}
		return "{" + strings.Join(parts, ",") + "}"
	default:
		return "null"
	}
}

func (m *machine) callMethod(fn value, args []value) value {
	if fn.recv == nil {
		return undef()
	}
	recv := *fn.recv
	name := strings.TrimPrefix(fn.fn.builtin, "method:")
	switch recv.kind {
	case kList:
		return m.arrayMethod(recv, name, args)
	case kStr:
		return m.stringMethod(recv.s, name, args)
	case kNum:
		if name == "toFixed" {
			digits := 0
			if len(args) > 0 {
				digits = int(asNumber(args[0]))
			}
			if digits < 0 {
				digits = 0
			}
			if digits > 8 {
				digits = 8
			}
			return str(strconv.FormatFloat(recv.n, 'f', digits, 64))
		}
		if name == "toString" {
			return str(recv.display())
		}
	}
	m.warn("未实现的方法 " + name)
	return undef()
}

func (m *machine) arrayMethod(recv value, name string, args []value) value {
	switch name {
	case "map":
		if len(args) == 0 {
			return value{kind: kList}
		}
		out := make([]value, 0, len(recv.list))
		for i, item := range recv.list {
			out = append(out, m.call(args[0], []value{item, num(float64(i)), recv}))
		}
		return value{kind: kList, list: out}
	case "filter":
		if len(args) == 0 {
			return recv
		}
		var out []value
		for i, item := range recv.list {
			if truthy(m.call(args[0], []value{item, num(float64(i)), recv})) {
				out = append(out, item)
			}
		}
		return value{kind: kList, list: out}
	case "flat":
		depth := 1
		if len(args) > 0 {
			depth = int(asNumber(args[0]))
		}
		return value{kind: kList, list: flatList(recv.list, depth)}
	case "flatMap":
		if len(args) == 0 {
			return value{kind: kList}
		}
		var out []value
		for i, item := range recv.list {
			v := m.call(args[0], []value{item, num(float64(i)), recv})
			if v.kind == kList {
				out = append(out, v.list...)
			} else {
				out = append(out, v)
			}
		}
		return value{kind: kList, list: out}
	case "join":
		sep := ","
		if len(args) > 0 {
			sep = args[0].display()
		}
		parts := make([]string, len(recv.list))
		for i, item := range recv.list {
			parts[i] = item.display()
		}
		return str(strings.Join(parts, sep))
	case "slice":
		start, end := 0, len(recv.list)
		if len(args) > 0 {
			start = int(asNumber(args[0]))
		}
		if len(args) > 1 && !isNil(args[1]) {
			end = int(asNumber(args[1]))
		}
		if start < 0 {
			start = len(recv.list) + start
		}
		if end < 0 {
			end = len(recv.list) + end
		}
		if start < 0 {
			start = 0
		}
		if end > len(recv.list) {
			end = len(recv.list)
		}
		if start > end {
			start = end
		}
		return value{kind: kList, list: append([]value(nil), recv.list[start:end]...)}
	case "concat":
		out := append([]value(nil), recv.list...)
		for _, a := range args {
			if a.kind == kList {
				out = append(out, a.list...)
			} else {
				out = append(out, a)
			}
		}
		return value{kind: kList, list: out}
	case "find":
		if len(args) == 0 {
			return undef()
		}
		for i, item := range recv.list {
			if truthy(m.call(args[0], []value{item, num(float64(i)), recv})) {
				return item
			}
		}
		return undef()
	case "some":
		if len(args) == 0 {
			return boolean(false)
		}
		for i, item := range recv.list {
			if truthy(m.call(args[0], []value{item, num(float64(i)), recv})) {
				return boolean(true)
			}
		}
		return boolean(false)
	case "every":
		if len(args) == 0 {
			return boolean(true)
		}
		for i, item := range recv.list {
			if !truthy(m.call(args[0], []value{item, num(float64(i)), recv})) {
				return boolean(false)
			}
		}
		return boolean(true)
	case "includes":
		if len(args) == 0 {
			return boolean(false)
		}
		for _, item := range recv.list {
			if looseEq(item, args[0]) {
				return boolean(true)
			}
		}
		return boolean(false)
	case "indexOf":
		if len(args) == 0 {
			return num(-1)
		}
		for i, item := range recv.list {
			if strictEq(item, args[0]) {
				return num(float64(i))
			}
		}
		return num(-1)
	case "reduce":
		if len(args) == 0 {
			return undef()
		}
		acc := undef()
		start := 0
		if len(args) > 1 {
			acc = args[1]
		} else if len(recv.list) > 0 {
			acc = recv.list[0]
			start = 1
		}
		for i := start; i < len(recv.list); i++ {
			acc = m.call(args[0], []value{acc, recv.list[i], num(float64(i)), recv})
		}
		return acc
	case "at":
		if len(args) == 0 {
			return undef()
		}
		return indexValue(recv, args[0])
	default:
		m.warn("未实现的数组方法 " + name)
		return undef()
	}
}

func flatList(list []value, depth int) []value {
	if depth <= 0 {
		return list
	}
	var out []value
	for _, item := range list {
		if item.kind == kList {
			out = append(out, flatList(item.list, depth-1)...)
		} else {
			out = append(out, item)
		}
	}
	return out
}

func (m *machine) stringMethod(s, name string, args []value) value {
	switch name {
	case "toLowerCase":
		return str(strings.ToLower(s))
	case "toUpperCase":
		return str(strings.ToUpper(s))
	case "trim":
		return str(strings.TrimSpace(s))
	case "trimStart", "trimLeft":
		return str(strings.TrimLeft(s, " \t\r\n"))
	case "trimEnd", "trimRight":
		return str(strings.TrimRight(s, " \t\r\n"))
	case "includes":
		if len(args) == 0 {
			return boolean(false)
		}
		return boolean(strings.Contains(s, args[0].display()))
	case "startsWith":
		if len(args) == 0 {
			return boolean(false)
		}
		return boolean(strings.HasPrefix(s, args[0].display()))
	case "endsWith":
		if len(args) == 0 {
			return boolean(false)
		}
		return boolean(strings.HasSuffix(s, args[0].display()))
	case "slice", "substring":
		rs := []rune(s)
		start, end := 0, len(rs)
		if len(args) > 0 {
			start = int(asNumber(args[0]))
		}
		if len(args) > 1 && !isNil(args[1]) {
			end = int(asNumber(args[1]))
		}
		if start < 0 {
			start = len(rs) + start
		}
		if end < 0 && name == "slice" {
			end = len(rs) + end
		}
		if start < 0 {
			start = 0
		}
		if end > len(rs) {
			end = len(rs)
		}
		if end < start {
			if name == "substring" {
				start, end = end, start
			} else {
				end = start
			}
		}
		return str(string(rs[start:end]))
	case "split":
		sep := ""
		if len(args) > 0 {
			sep = args[0].display()
		}
		parts := strings.Split(s, sep)
		list := make([]value, len(parts))
		for i, part := range parts {
			list[i] = str(part)
		}
		return value{kind: kList, list: list}
	case "replace", "replaceAll":
		if len(args) == 0 {
			return str(s)
		}
		from := args[0].display()
		to := ""
		if len(args) > 1 {
			if args[1].kind == kFunc {
				m.warn("字符串替换不执行替换函数")
				return str(s)
			}
			to = args[1].display()
		}
		if name == "replaceAll" {
			return str(strings.ReplaceAll(s, from, to))
		}
		return str(strings.Replace(s, from, to, 1))
	case "indexOf":
		if len(args) == 0 {
			return num(-1)
		}
		return num(float64(strings.Index(s, args[0].display())))
	case "toString":
		return str(s)
	case "padStart":
		width := 0
		if len(args) > 0 {
			width = int(asNumber(args[0]))
		}
		pad := " "
		if len(args) > 1 {
			pad = args[1].display()
			if pad == "" {
				pad = " "
			}
		}
		for len([]rune(s)) < width {
			s = pad + s
		}
		return str(s)
	default:
		m.warn("未实现的字符串方法 " + name)
		return undef()
	}
}

func (m *machine) evalNew(n *newExpr) value {
	name := ""
	if id, ok := n.callee.(*identExpr); ok {
		name = id.name
	}
	if name == "Date" {
		if len(n.args) == 0 {
			return str(time.Now().Format("2006-01-02 15:04"))
		}
		arg := m.eval(n.args[0].expr)
		if arg.kind == kNum {
			return str(time.UnixMilli(int64(arg.n)).Format("2006-01-02 15:04"))
		}
		return str(arg.display())
	}
	m.warn("不执行 new " + name)
	return undef()
}

func (m *machine) execTop(f *sourceFile) value {
	m.bindImports(f)
	for _, fn := range f.funcs {
		cp := *fn
		cp.env = m.env
		if cp.name != "" {
			m.env.set(cp.name, value{kind: kFunc, fn: &cp})
		}
	}
	for _, st := range f.stmts {
		m.execStmt(st)
	}
	if f.defName != "" {
		if v, ok := m.env.get(f.defName); ok {
			if v.kind == kFunc {
				return m.call(v, nil)
			}
			return v
		}
	}
	if f.defExpr != nil {
		v := m.eval(f.defExpr)
		if v.kind == kFunc {
			return m.call(v, nil)
		}
		return v
	}
	m.fail("文件没有 default 导出")
	return undef()
}

func (m *machine) bindImports(f *sourceFile) {
	for _, b := range f.imports {
		mod := strings.TrimSuffix(b.module, ".js")
		if b.star {
			m.env.set(b.local, moduleNamespace(mod))
			continue
		}
		remote := b.remote
		if remote == "" {
			remote = b.local
		}
		m.env.set(b.local, exportValue(mod, remote, m))
	}
}

func moduleNamespace(mod string) value {
	if mod != "cursor/canvas" && mod != "react" {
		return undef()
	}
	o := &obj{}
	for _, name := range componentNames {
		o.set(name, value{kind: kComp, s: name})
	}
	for _, name := range hookNames {
		o.set(name, value{kind: kFunc, fn: &function{builtin: "hook:" + name}})
	}
	o.set("mergeStyle", value{kind: kFunc, fn: &function{builtin: "hook:mergeStyle"}})
	return value{kind: kObj, obj: o}
}

func exportValue(mod, name string, m *machine) value {
	switch mod {
	case "cursor/canvas":
		if name == "mergeStyle" {
			return value{kind: kFunc, fn: &function{builtin: "hook:mergeStyle"}}
		}
		if isHookName(name) {
			return value{kind: kFunc, fn: &function{builtin: "hook:" + name}}
		}
		return value{kind: kComp, s: name}
	case "react":
		if isHookName(name) || name == "memo" || name == "forwardRef" {
			builtin := "hook:" + name
			if name == "memo" || name == "forwardRef" {
				builtin = "glob:" + name
			}
			return value{kind: kFunc, fn: &function{builtin: builtin}}
		}
		if name == "default" || name == "Fragment" {
			return value{kind: kComp, s: "Fragment"}
		}
		m.warn("忽略 react 导出 " + name)
		return undef()
	default:
		m.warn("忽略外部模块 " + mod)
		return undef()
	}
}

var componentNames = []string{
	"Stack", "Row", "Grid", "Divider", "Spacer", "Table", "Text", "H1", "H2", "H3", "Code", "Link",
	"Card", "CardHeader", "CardBody", "Button", "Pill", "Stat", "Callout", "BarChart", "LineChart", "PieChart",
	"DiffStats", "DiffView", "UsageBar", "TodoList", "TodoListCard", "CollapsibleSection",
	"Checkbox", "IconButton", "Select", "TextArea", "TextInput", "Toggle", "Swatch",
}

var hookNames = []string{
	"useState", "useEffect", "useLayoutEffect", "useMemo", "useCallback", "useRef", "useId",
	"useHostTheme", "useCanvasState", "useCanvasAction",
}

func isHookName(name string) bool {
	for _, h := range hookNames {
		if h == name {
			return true
		}
	}
	return false
}

func seedGlobals(e *env) {
	mathObj := &obj{}
	for _, name := range []string{"min", "max", "round", "floor", "ceil", "abs"} {
		mathObj.set(name, value{kind: kFunc, fn: &function{builtin: "glob:Math." + name}})
	}
	e.set("Math", value{kind: kObj, obj: mathObj})
	objObj := &obj{}
	for _, name := range []string{"keys", "values", "entries", "assign"} {
		objObj.set(name, value{kind: kFunc, fn: &function{builtin: "glob:Object." + name}})
	}
	e.set("Object", value{kind: kObj, obj: objObj})
	arr := &obj{}
	arr.set("isArray", value{kind: kFunc, fn: &function{builtin: "glob:Array.isArray"}})
	e.set("Array", value{kind: kObj, obj: arr})
	e.set("Number", value{kind: kFunc, fn: &function{builtin: "glob:Number"}})
	e.set("String", value{kind: kFunc, fn: &function{builtin: "glob:String"}})
	e.set("Boolean", value{kind: kFunc, fn: &function{builtin: "glob:Boolean"}})
	jsonObj := &obj{}
	jsonObj.set("stringify", value{kind: kFunc, fn: &function{builtin: "glob:JSON.stringify"}})
	e.set("JSON", value{kind: kObj, obj: jsonObj})
}
