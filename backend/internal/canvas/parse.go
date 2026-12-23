package canvas

import (
	"fmt"
	"strings"
)

type parseError struct{ msg string }

func (e parseError) Error() string { return e.msg }

type parser struct {
	lex *lexer
	src string
	tok token
}

func parseSource(src string) (file *sourceFile, err error) {
	defer func() {
		if r := recover(); r != nil {
			if pe, ok := r.(parseError); ok {
				err = pe
				return
			}
			panic(r)
		}
	}()
	p := &parser{lex: &lexer{src: src}, src: src}
	if strings.HasPrefix(src, "#!") {
		if i := strings.IndexByte(src, '\n'); i >= 0 {
			p.lex.i = i + 1
		}
	}
	p.next()
	file = p.parseFile()
	return file, nil
}

func (p *parser) next() { p.tok = p.lex.next() }

func (p *parser) fail(msg string) {
	pos := p.tok.pos
	if pos > len(p.src) {
		pos = len(p.src)
	}
	if pos < 0 {
		pos = 0
	}
	line := 1 + strings.Count(p.src[:pos], "\n")
	panic(parseError{fmt.Sprintf("第 %d 行：%s", line, msg)})
}

func (p *parser) expect(kind tokenKind, what string) {
	if p.tok.kind != kind {
		p.fail("期望 " + what)
	}
	p.next()
}

func (p *parser) expectIdent() string {
	if p.tok.kind != tIdent {
		p.fail("期望标识符")
	}
	name := p.tok.val
	p.next()
	return name
}

func (p *parser) endStmt() {
	if p.tok.kind == tSemi {
		p.next()
	}
}

func (p *parser) isWord(words ...string) bool {
	if p.tok.kind != tIdent {
		return false
	}
	for _, w := range words {
		if p.tok.val == w {
			return true
		}
	}
	return false
}

func (p *parser) parseFile() *sourceFile {
	f := &sourceFile{}
	for p.tok.kind != tEOF {
		switch {
		case p.isWord("import"):
			p.parseImport(f)
		case p.isWord("export"):
			p.parseExport(f)
		case p.isWord("function"):
			f.funcs = append(f.funcs, p.parseFunction())
		case p.isWord("const", "let", "var"):
			f.stmts = append(f.stmts, p.parseConst())
		case p.isWord("type", "interface", "enum", "declare", "namespace"):
			p.skipDecl()
		case p.tok.kind == tSemi:
			p.next()
		default:
			f.stmts = append(f.stmts, &exprStmt{p.parseExpr()})
			p.endStmt()
		}
	}
	return f
}

func (p *parser) parseImport(f *sourceFile) {
	p.next()
	if p.tok.kind == tString {
		p.next()
		if p.isWord("assert", "with") {
			p.next()
			if p.tok.kind == tLBrace {
				p.skipBalanced(tLBrace, tRBrace)
			}
		}
		p.endStmt()
		return
	}
	typeOnly := false
	if p.isWord("type") {
		typeOnly = true
		p.next()
	}
	var binds []importBind
	if p.tok.kind == tStar {
		p.next()
		if !p.isWord("as") {
			p.fail("import * 需要 as")
		}
		p.next()
		local := p.expectIdent()
		binds = append(binds, importBind{local: local, star: true})
	} else if p.tok.kind == tIdent {
		local := p.tok.val
		p.next()
		binds = append(binds, importBind{local: local, remote: "default"})
		if p.tok.kind == tComma {
			p.next()
		} else {
			binds = p.finishImport(f, binds, typeOnly)
			return
		}
	}
	if p.tok.kind == tLBrace {
		p.next()
		for p.tok.kind != tRBrace && p.tok.kind != tEOF {
			skip := false
			if p.isWord("type") {
				skip = true
				p.next()
			}
			remote := p.expectIdent()
			local := remote
			if p.isWord("as") {
				p.next()
				local = p.expectIdent()
			}
			if !skip && !typeOnly {
				binds = append(binds, importBind{local: local, remote: remote})
			}
			if p.tok.kind == tComma {
				p.next()
			}
		}
		p.expect(tRBrace, "}")
	}
	p.finishImport(f, binds, typeOnly)
}

func (p *parser) finishImport(f *sourceFile, binds []importBind, typeOnly bool) []importBind {
	if !p.isWord("from") {
		p.fail("import 缺少 from")
	}
	p.next()
	if p.tok.kind != tString {
		p.fail("import 缺少模块名")
	}
	mod := p.tok.val
	p.next()
	p.endStmt()
	if typeOnly {
		return nil
	}
	for i := range binds {
		binds[i].module = mod
	}
	f.imports = append(f.imports, binds...)
	return binds
}

func (p *parser) parseExport(f *sourceFile) {
	p.next()
	if p.isWord("type", "interface", "enum") {
		p.skipDecl()
		return
	}
	if p.isWord("default") {
		p.next()
		switch {
		case p.isWord("function"):
			fn := p.parseFunction()
			f.funcs = append(f.funcs, fn)
			f.defName = fn.name
			if fn.name == "" {
				fn.name = "default"
				f.defName = fn.name
			}
		case p.isWord("class"):
			p.fail("不支持 class")
		default:
			f.defExpr = p.parseExpr()
			p.endStmt()
		}
		return
	}
	if p.isWord("function") {
		f.funcs = append(f.funcs, p.parseFunction())
		return
	}
	if p.isWord("const", "let", "var") {
		f.stmts = append(f.stmts, p.parseConst())
		return
	}
	if p.tok.kind == tStar {
		for p.tok.kind != tSemi && p.tok.kind != tEOF && !p.tok.nl {
			p.next()
		}
		p.endStmt()
		return
	}
	if p.tok.kind == tLBrace {
		p.next()
		for p.tok.kind != tRBrace && p.tok.kind != tEOF {
			if p.isWord("type") {
				p.next()
			}
			name := p.expectIdent()
			local := name
			if p.isWord("as") {
				p.next()
				local = p.expectIdent()
			}
			if local == "default" {
				f.defName = name
			}
			if p.tok.kind == tComma {
				p.next()
			}
		}
		p.expect(tRBrace, "}")
		if p.isWord("from") {
			p.next()
			if p.tok.kind == tString {
				p.next()
			}
		}
		p.endStmt()
		return
	}
	p.fail("无法识别的 export")
}

func (p *parser) parseFunction() *function {
	p.next()
	fn := &function{}
	if p.tok.kind == tIdent {
		fn.name = p.tok.val
		p.next()
	}
	if p.tok.kind == tLT && !p.tok.spaceBefore {
		p.skipGeneric()
	}
	fn.params = p.parseParams()
	if p.tok.kind == tColon {
		p.next()
		p.skipType()
	}
	fn.body = p.parseBlock()
	return fn
}

func (p *parser) parseParams() []pattern {
	p.expect(tLParen, "(")
	var ps []pattern
	for p.tok.kind != tRParen && p.tok.kind != tEOF {
		pat := p.parsePattern()
		if p.tok.kind == tQuestion {
			p.next()
		}
		if p.tok.kind == tColon {
			p.next()
			p.skipType()
		}
		if p.tok.kind == tEq {
			p.next()
			pat.deflt = p.parseExpr()
		}
		ps = append(ps, pat)
		if p.tok.kind == tComma {
			p.next()
		}
	}
	p.expect(tRParen, ")")
	return ps
}

func (p *parser) parseConst() stmt {
	p.next()
	pat := p.parsePattern()
	if p.tok.kind == tColon {
		p.next()
		p.skipType()
	}
	var val expr
	if p.tok.kind == tEq {
		p.next()
		val = p.parseExpr()
	} else {
		val = &litExpr{v: undef()}
	}
	p.endStmt()
	return &constStmt{pat: pat, val: val}
}

func (p *parser) parsePattern() pattern {
	if p.tok.kind == tLBrace {
		return p.parseObjPattern()
	}
	if p.tok.kind == tLBrack {
		return p.parseArrPattern()
	}
	if p.tok.kind == tEllipsis {
		p.next()
		return pattern{kind: "rest", name: p.expectIdent()}
	}
	return pattern{kind: "name", name: p.expectIdent()}
}

func (p *parser) parseObjPattern() pattern {
	p.expect(tLBrace, "{")
	pat := pattern{kind: "object"}
	for p.tok.kind != tRBrace && p.tok.kind != tEOF {
		if p.tok.kind == tEllipsis {
			p.next()
			pat.props = append(pat.props, pattern{kind: "rest", name: p.expectIdent()})
		} else {
			key := p.expectIdent()
			field := pattern{kind: "name", name: key, key: key}
			if p.tok.kind == tColon {
				p.next()
				inner := p.parsePattern()
				inner.key = key
				if inner.kind == "name" && inner.key == "" {
					inner.key = key
				}
				field = inner
				field.key = key
			}
			if p.tok.kind == tEq {
				p.next()
				field.deflt = p.parseExpr()
			}
			pat.props = append(pat.props, field)
		}
		if p.tok.kind == tComma {
			p.next()
		}
	}
	p.expect(tRBrace, "}")
	return pat
}

func (p *parser) parseArrPattern() pattern {
	p.expect(tLBrack, "[")
	pat := pattern{kind: "array"}
	for p.tok.kind != tRBrack && p.tok.kind != tEOF {
		if p.tok.kind == tComma {
			pat.items = append(pat.items, pattern{kind: "skip"})
			p.next()
			continue
		}
		item := p.parsePattern()
		if p.tok.kind == tEq {
			p.next()
			item.deflt = p.parseExpr()
		}
		pat.items = append(pat.items, item)
		if p.tok.kind == tComma {
			p.next()
		}
	}
	p.expect(tRBrack, "]")
	return pat
}

func (p *parser) parseBlock() *blockStmt {
	p.expect(tLBrace, "{")
	b := &blockStmt{}
	for p.tok.kind != tRBrace && p.tok.kind != tEOF {
		b.list = append(b.list, p.parseStmt())
	}
	p.expect(tRBrace, "}")
	return b
}

func (p *parser) parseStmt() stmt {
	switch {
	case p.isWord("const", "let", "var"):
		return p.parseConst()
	case p.isWord("return"):
		return p.parseReturn()
	case p.isWord("if"):
		return p.parseIf()
	case p.isWord("for"):
		return p.parseFor()
	case p.isWord("function"):
		fn := p.parseFunction()
		return &constStmt{pat: pattern{kind: "name", name: fn.name}, val: &funcExpr{fn: fn}}
	case p.tok.kind == tLBrace:
		return p.parseBlock()
	case p.tok.kind == tSemi:
		p.next()
		return &emptyStmt{}
	case p.isWord("type", "interface", "enum"):
		p.skipDecl()
		return &emptyStmt{}
	default:
		e := p.parseExpr()
		p.endStmt()
		return &exprStmt{e}
	}
}

func (p *parser) parseReturn() stmt {
	nl := false
	p.next()
	if p.tok.nl {
		nl = true
	}
	if p.tok.kind == tSemi || p.tok.kind == tRBrace || p.tok.kind == tEOF || nl {
		p.endStmt()
		return &returnStmt{}
	}
	e := p.parseExpr()
	p.endStmt()
	return &returnStmt{e}
}

func (p *parser) parseIf() stmt {
	p.next()
	p.expect(tLParen, "(")
	test := p.parseExpr()
	p.expect(tRParen, ")")
	yes := p.parseStmt()
	var no stmt
	if p.isWord("else") {
		p.next()
		no = p.parseStmt()
	}
	return &ifStmt{test: test, yes: yes, no: no}
}

func (p *parser) parseFor() stmt {
	p.next()
	p.expect(tLParen, "(")
	if p.isWord("const", "let", "var") {
		p.next()
	}
	pat := p.parsePattern()
	in := false
	if p.isWord("of") {
		p.next()
	} else if p.isWord("in") {
		in = true
		p.next()
	} else {
		p.fail("只支持 for...of 和 for...in")
	}
	src := p.parseExpr()
	p.expect(tRParen, ")")
	body := p.parseStmt()
	return &forOfStmt{pat: pat, in: in, src: src, body: body}
}

func (p *parser) parseExpr() expr { return p.parseCond() }

func (p *parser) parseCond() expr {
	left := p.parseNullish()
	if p.tok.kind != tQuestion {
		return left
	}
	p.next()
	yes := p.parseExpr()
	p.expect(tColon, ":")
	no := p.parseExpr()
	return &condExpr{left, yes, no}
}

func (p *parser) parseNullish() expr { return p.parseBin(p.parseOr, tNullish) }
func (p *parser) parseOr() expr      { return p.parseBin(p.parseAnd, tOrOr) }
func (p *parser) parseAnd() expr     { return p.parseBin(p.parseBitOr, tAndAnd) }
func (p *parser) parseBitOr() expr   { return p.parseBin(p.parseBitXor, tPipe) }
func (p *parser) parseBitXor() expr  { return p.parseBin(p.parseBitAnd, tCaret) }
func (p *parser) parseBitAnd() expr  { return p.parseBin(p.parseEq, tAmp) }

func (p *parser) parseEq() expr {
	left := p.parseRel()
	for p.tok.kind == tEqEq || p.tok.kind == tNotEq || p.tok.kind == tEqEqEq || p.tok.kind == tNotEqEq {
		op := p.tok.val
		p.next()
		right := p.parseRel()
		left = &binaryExpr{op, left, right}
	}
	return left
}

func (p *parser) parseRel() expr {
	left := p.parseAdd()
	for {
		op := ""
		switch p.tok.kind {
		case tLT, tGT, tLe, tGe:
			op = p.tok.val
		default:
			if p.isWord("in", "instanceof") && !p.tok.nl {
				op = p.tok.val
			} else {
				return left
			}
		}
		p.next()
		right := p.parseAdd()
		left = &binaryExpr{op, left, right}
	}
}

func (p *parser) parseAdd() expr { return p.parseBin(p.parseMul, tPlus, tMinus) }
func (p *parser) parseMul() expr { return p.parseBin(p.parseUnary, tStar, tSlash, tPercent) }

func (p *parser) parseBin(next func() expr, ops ...tokenKind) expr {
	left := next()
	for {
		matched := false
		for _, op := range ops {
			if p.tok.kind == op {
				matched = true
				break
			}
		}
		if !matched {
			return left
		}
		op := p.tok.val
		p.next()
		right := next()
		left = &binaryExpr{op, left, right}
	}
}

func (p *parser) parseUnary() expr {
	if p.tok.kind == tBang || p.tok.kind == tMinus || p.tok.kind == tPlus || p.tok.kind == tInc || p.tok.kind == tDec {
		op := p.tok.val
		p.next()
		return &unaryExpr{op, p.parseUnary()}
	}
	if p.isWord("typeof", "void", "await", "delete") {
		op := p.tok.val
		p.next()
		return &unaryExpr{op, p.parseUnary()}
	}
	return p.parsePostfix(p.parseAtom())
}

func (p *parser) parseAtom() expr {
	switch p.tok.kind {
	case tNumber:
		n := parseNum(p.tok.val)
		p.next()
		return &litExpr{v: num(n)}
	case tString:
		s := p.tok.val
		p.next()
		return &litExpr{v: str(s)}
	case tTpl:
		return p.parseTemplate()
	case tLParen:
		if p.looksLikeArrow() {
			return p.parseArrow()
		}
		p.next()
		e := p.parseExpr()
		p.expect(tRParen, ")")
		return e
	case tLBrack:
		return p.parseArray()
	case tLBrace:
		return p.parseObject()
	case tLT:
		return p.parseJSX(false)
	case tIdent:
		switch p.tok.val {
		case "true":
			p.next()
			return &litExpr{v: boolean(true)}
		case "false":
			p.next()
			return &litExpr{v: boolean(false)}
		case "null":
			p.next()
			return &litExpr{v: nullv()}
		case "undefined":
			p.next()
			return &litExpr{v: undef()}
		case "function":
			return &funcExpr{fn: p.parseFunction()}
		case "async":
			s := p.lex.snapshot()
			tok := p.tok
			p.next()
			if (p.tok.kind == tIdent || p.tok.kind == tLParen) && p.looksLikeArrow() {
				return p.parseArrow()
			}
			p.lex.restore(s)
			p.tok = tok
			fallthrough
		case "new":
			if p.tok.val == "new" {
				return p.parseNew()
			}
			fallthrough
		default:
			if p.looksLikeArrow() {
				return p.parseArrow()
			}
			name := p.tok.val
			p.next()
			return &identExpr{name}
		}
	default:
		p.fail("无法解析表达式")
		return nil
	}
}

func (p *parser) parseNew() expr {
	p.next()
	callee := p.parseAtom()
	for p.tok.kind == tDot {
		p.next()
		callee = &memberExpr{obj: callee, name: p.expectIdent()}
	}
	var args []argExpr
	if p.tok.kind == tLParen {
		args = p.parseArgList()
	}
	return &newExpr{callee: callee, args: args}
}

func (p *parser) parsePostfix(left expr) expr {
	for {
		switch {
		case p.tok.kind == tLParen:
			left = &callExpr{callee: left, args: p.parseArgList()}
		case p.tok.kind == tDot || p.tok.kind == tOptDot:
			opt := p.tok.kind == tOptDot
			p.next()
			name := p.expectIdent()
			left = &memberExpr{obj: left, name: name, optional: opt}
		case p.tok.kind == tLBrack:
			p.next()
			idx := p.parseExpr()
			p.expect(tRBrack, "]")
			left = &memberExpr{obj: left, index: idx}
		case p.tok.kind == tBang:
			p.next()
		case p.tok.kind == tIdent && (p.tok.val == "as" || p.tok.val == "satisfies"):
			p.next()
			if p.isWord("const") {
				p.next()
			} else {
				p.skipType()
			}
		case p.tok.kind == tLT && !p.tok.spaceBefore && p.looksLikeGeneric():
			p.skipGeneric()
		default:
			return left
		}
	}
}

func (p *parser) parseArgList() []argExpr {
	p.expect(tLParen, "(")
	var args []argExpr
	for p.tok.kind != tRParen && p.tok.kind != tEOF {
		spread := false
		if p.tok.kind == tEllipsis {
			spread = true
			p.next()
		}
		args = append(args, argExpr{spread: spread, expr: p.parseExpr()})
		if p.tok.kind == tComma {
			p.next()
		}
	}
	p.expect(tRParen, ")")
	return args
}

func (p *parser) parseArrow() expr {
	var params []pattern
	if p.tok.kind == tIdent {
		params = []pattern{{kind: "name", name: p.tok.val}}
		p.next()
	} else {
		params = p.parseParams()
		if p.tok.kind == tColon {
			p.next()
			p.skipType()
		}
	}
	p.expect(tArrow, "=>")
	fn := &function{params: params}
	if p.tok.kind == tLBrace {
		fn.body = p.parseBlock()
	} else {
		fn.expr = p.parseExpr()
	}
	return &funcExpr{fn: fn}
}

func (p *parser) looksLikeArrow() bool {
	if p.tok.kind == tIdent {
		s := p.lex.snapshot()
		tok := p.tok
		p.next()
		ok := p.tok.kind == tArrow
		p.lex.restore(s)
		p.tok = tok
		return ok
	}
	if p.tok.kind != tLParen {
		return false
	}
	s := p.lex.snapshot()
	tok := p.tok
	defer func() {
		p.lex.restore(s)
		p.tok = tok
	}()
	depth := 0
	for p.tok.kind != tEOF {
		if p.tok.kind == tLParen {
			depth++
		}
		if p.tok.kind == tRParen {
			depth--
			p.next()
			if depth == 0 {
				break
			}
			continue
		}
		p.next()
	}
	if p.tok.kind == tColon {
		p.skipType()
	}
	return p.tok.kind == tArrow
}

func (p *parser) looksLikeGeneric() bool {
	s := p.lex.snapshot()
	tok := p.tok
	ok := false
	func() {
		defer func() { _ = recover() }()
		if p.scanGeneric() && p.tok.kind == tLParen {
			ok = true
		}
	}()
	p.lex.restore(s)
	p.tok = tok
	return ok
}

func (p *parser) scanGeneric() bool {
	if p.tok.kind != tLT {
		return false
	}
	p.next()
	depth := 1
	for p.tok.kind != tEOF && depth > 0 {
		switch p.tok.kind {
		case tAndAnd, tOrOr, tPlus, tMinus, tStar, tSlash, tEqEq, tNotEq, tEqEqEq, tNotEqEq, tSemi, tEq:
			return false
		case tLT:
			depth++
		case tGT:
			depth--
			if depth == 0 {
				p.next()
				return true
			}
		}
		p.next()
	}
	return false
}

func (p *parser) parseArray() expr {
	p.expect(tLBrack, "[")
	arr := &arrayExpr{}
	for p.tok.kind != tRBrack && p.tok.kind != tEOF {
		if p.tok.kind == tComma {
			arr.elems = append(arr.elems, argExpr{expr: &litExpr{v: undef()}})
			p.next()
			continue
		}
		spread := false
		if p.tok.kind == tEllipsis {
			spread = true
			p.next()
		}
		arr.elems = append(arr.elems, argExpr{spread: spread, expr: p.parseExpr()})
		if p.tok.kind == tComma {
			p.next()
		}
	}
	p.expect(tRBrack, "]")
	return arr
}

func (p *parser) parseObject() expr {
	p.expect(tLBrace, "{")
	o := &objExpr{}
	for p.tok.kind != tRBrace && p.tok.kind != tEOF {
		if p.tok.kind == tEllipsis {
			p.next()
			o.fields = append(o.fields, objField{spread: p.parseExpr()})
		} else if p.tok.kind == tLBrack {
			p.next()
			key := p.parseExpr()
			p.expect(tRBrack, "]")
			p.expect(tColon, ":")
			o.fields = append(o.fields, objField{computed: key, value: p.parseExpr()})
		} else if p.tok.kind == tIdent || p.tok.kind == tString || p.tok.kind == tNumber {
			key := p.tok.val
			if p.tok.kind == tNumber {
				key = p.tok.val
			}
			p.next()
			if p.tok.kind == tLParen {
				params := p.parseParams()
				if p.tok.kind == tColon {
					p.next()
					p.skipType()
				}
				body := p.parseBlock()
				o.fields = append(o.fields, objField{key: key, value: &funcExpr{fn: &function{params: params, body: body}}})
			} else if p.tok.kind == tColon {
				p.next()
				o.fields = append(o.fields, objField{key: key, value: p.parseExpr()})
			} else {
				o.fields = append(o.fields, objField{key: key, short: true, value: &identExpr{key}})
			}
		} else {
			p.fail("对象字段无效")
		}
		if p.tok.kind == tComma {
			p.next()
		}
	}
	p.expect(tRBrace, "}")
	return o
}

func (p *parser) parseTemplate() expr {
	tpl := &tplExpr{}
	for {
		if p.tok.kind != tTpl {
			p.fail("模板字符串不完整")
		}
		tpl.parts = append(tpl.parts, p.tok.val)
		cont := p.tok.cont
		p.next()
		if !cont {
			break
		}
		tpl.exprs = append(tpl.exprs, p.parseExpr())
		if p.tok.kind != tRBrace {
			p.fail("模板表达式缺少 }")
		}
		p.lex.tplResume = true
		p.next()
	}
	if len(tpl.exprs) == 0 {
		return &litExpr{v: str(strings.Join(tpl.parts, ""))}
	}
	return tpl
}

func (p *parser) finishGT(resumeText bool) {
	if p.tok.kind != tGT {
		p.fail("期望 >")
	}
	if resumeText {
		p.lex.jsxText = true
	}
	p.next()
}

func (p *parser) parseJSX(resumeText bool) expr {
	p.expect(tLT, "<")
	if p.tok.kind == tGT {
		p.finishGT(true)
		kids := p.parseJSXChildren()
		p.expect(tLT, "</")
		p.expect(tSlash, "/")
		p.finishGT(resumeText)
		return &jsxExpr{fragment: true, children: kids}
	}
	name := p.parseJSXName()
	var attrs []jsxAttr
	for p.tok.kind != tGT && p.tok.kind != tSlash && p.tok.kind != tEOF {
		if p.tok.kind == tLBrace {
			p.next()
			p.expect(tEllipsis, "...")
			attrs = append(attrs, jsxAttr{spread: p.parseExpr()})
			p.expect(tRBrace, "}")
			continue
		}
		attr := p.parseJSXAttrName()
		var val expr = &litExpr{v: boolean(true)}
		if p.tok.kind == tEq {
			p.next()
			switch p.tok.kind {
			case tString:
				val = &litExpr{v: str(p.tok.val)}
				p.next()
			case tLBrace:
				p.next()
				val = p.parseExpr()
				p.expect(tRBrace, "}")
			case tLT:
				val = p.parseJSX(false)
			default:
				p.fail("JSX 属性值无效")
			}
		}
		attrs = append(attrs, jsxAttr{name: attr, value: val})
	}
	if p.tok.kind == tSlash {
		p.next()
		p.finishGT(resumeText)
		return &jsxExpr{name: name, attrs: attrs}
	}
	p.finishGT(true)
	kids := p.parseJSXChildren()
	p.expect(tLT, "</")
	p.expect(tSlash, "/")
	if p.tok.kind != tGT {
		closeName := p.parseJSXName()
		if closeName != name {
			p.fail("JSX 结束标签与 <" + name + "> 不一致")
		}
	}
	p.finishGT(resumeText)
	return &jsxExpr{name: name, attrs: attrs, children: kids}
}

func (p *parser) parseJSXName() string {
	name := p.expectIdent()
	for p.tok.kind == tDot {
		p.next()
		name += "." + p.expectIdent()
	}
	return name
}

func (p *parser) parseJSXAttrName() string {
	name := p.expectIdent()
	for p.tok.kind == tMinus {
		p.next()
		name += "-" + p.expectIdent()
	}
	if p.tok.kind == tColon {
		p.next()
		name += ":" + p.parseJSXAttrName()
	}
	return name
}

func (p *parser) parseJSXChildren() []expr {
	var kids []expr
	for {
		switch p.tok.kind {
		case tJSXText:
			if strings.TrimSpace(p.tok.val) != "" {
				kids = append(kids, &litExpr{v: str(p.tok.val)})
			}
			p.lex.jsxText = true
			p.next()
		case tLBrace:
			p.next()
			if p.tok.kind != tRBrace {
				kids = append(kids, p.parseExpr())
			}
			if p.tok.kind != tRBrace {
				p.fail("JSX 表达式缺少 }")
			}
			p.lex.jsxText = true
			p.next()
		case tLT:
			if p.closingJSX() {
				return kids
			}
			kids = append(kids, p.parseJSX(true))
		default:
			return kids
		}
	}
}

func (p *parser) closingJSX() bool {
	s := p.lex.snapshot()
	tok := p.tok
	p.next()
	ok := p.tok.kind == tSlash
	p.lex.restore(s)
	p.tok = tok
	return ok
}

func (p *parser) skipDecl() {
	kind := ""
	if p.tok.kind == tIdent {
		kind = p.tok.val
	}
	p.next()
	if kind == "declare" && p.isWord("type", "interface", "enum", "function", "const", "class") {
		p.skipDecl()
		return
	}
	if p.tok.kind == tIdent {
		p.next()
	}
	if p.tok.kind == tLT && !p.tok.spaceBefore {
		p.skipGeneric()
	}
	if kind == "interface" || kind == "enum" || kind == "namespace" {
		for p.tok.kind != tLBrace && p.tok.kind != tEOF && p.tok.kind != tSemi {
			if p.tok.kind == tLBrace {
				break
			}
			p.next()
		}
		if p.tok.kind == tLBrace {
			p.skipBalanced(tLBrace, tRBrace)
		}
		p.endStmt()
		return
	}
	if p.tok.kind == tEq {
		p.next()
	}
	p.skipType()
	p.endStmt()
}

func (p *parser) skipGeneric() {
	if p.tok.kind != tLT {
		return
	}
	depth := 0
	for p.tok.kind != tEOF {
		switch p.tok.kind {
		case tLT:
			depth++
		case tGT:
			depth--
			p.next()
			if depth == 0 {
				return
			}
			continue
		}
		p.next()
	}
}

func (p *parser) skipType() {
	p.skipTypePart()
	for p.tok.kind == tPipe || p.tok.kind == tAmp {
		p.next()
		p.skipTypePart()
	}
	for p.tok.kind == tLBrack {
		p.next()
		if p.tok.kind != tRBrack {
			p.skipType()
		}
		if p.tok.kind == tRBrack {
			p.next()
		}
	}
}

func (p *parser) skipTypePart() {
	if p.tok.kind == tLParen {
		p.skipBalanced(tLParen, tRParen)
		if p.tok.kind == tArrow {
			p.next()
			p.skipType()
		}
		return
	}
	if p.tok.kind == tLBrace {
		p.skipBalanced(tLBrace, tRBrace)
		return
	}
	if p.tok.kind == tLT {
		return
	}
	started := false
	depth := 0
	for p.tok.kind != tEOF {
		if depth == 0 && started && p.typeStop() {
			return
		}
		if depth == 0 && !started && p.tok.kind == tLBrace {
			return
		}
		started = true
		switch p.tok.kind {
		case tLParen, tLBrack, tLT:
			depth++
		case tRParen, tRBrack, tGT:
			if depth == 0 {
				return
			}
			depth--
		case tLBrace:
			depth++
		case tRBrace:
			if depth == 0 {
				return
			}
			depth--
		case tEq, tComma, tSemi, tArrow:
			if depth == 0 {
				return
			}
		}
		if depth == 0 && started && p.tok.kind == tIdent && p.declWord(p.tok.val) && p.tok.nl {
			return
		}
		p.next()
		if depth == 0 && p.typeStop() {
			return
		}
	}
}

func (p *parser) typeStop() bool {
	if p.tok.kind == tEq || p.tok.kind == tComma || p.tok.kind == tRParen || p.tok.kind == tSemi || p.tok.kind == tLBrace || p.tok.kind == tArrow {
		return true
	}
	return p.tok.kind == tIdent && p.declWord(p.tok.val) && p.tok.nl
}

func (p *parser) declWord(w string) bool {
	switch w {
	case "function", "const", "let", "var", "export", "import", "type", "interface", "enum", "return", "if", "for", "declare":
		return true
	default:
		return false
	}
}

func (p *parser) skipBalanced(open, close tokenKind) {
	if p.tok.kind != open {
		return
	}
	depth := 0
	for p.tok.kind != tEOF {
		if p.tok.kind == open {
			depth++
		} else if p.tok.kind == close {
			depth--
			p.next()
			if depth == 0 {
				return
			}
			continue
		}
		p.next()
	}
}
