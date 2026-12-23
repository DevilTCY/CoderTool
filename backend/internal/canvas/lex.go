package canvas

import (
	"unicode"
	"unicode/utf8"
)

type tokenKind int

const (
	tEOF tokenKind = iota
	tIdent
	tNumber
	tString
	tTpl
	tJSXText
	tLParen
	tRParen
	tLBrace
	tRBrace
	tLBrack
	tRBrack
	tLT
	tGT
	tSlash
	tPlus
	tMinus
	tStar
	tPercent
	tEq
	tEqEq
	tEqEqEq
	tNotEq
	tNotEqEq
	tLe
	tGe
	tAndAnd
	tOrOr
	tNullish
	tAmp
	tPipe
	tCaret
	tBang
	tQuestion
	tColon
	tSemi
	tComma
	tDot
	tOptDot
	tEllipsis
	tArrow
	tInc
	tDec
)

type token struct {
	kind        tokenKind
	val         string
	pos         int
	nl          bool
	spaceBefore bool
	cont        bool
}

type lexer struct {
	src       string
	i         int
	tok       token
	tplResume bool
	jsxText   bool
}

type lexSnap struct {
	i         int
	tok       token
	tplResume bool
	jsxText   bool
}

func (l *lexer) snapshot() lexSnap {
	return lexSnap{l.i, l.tok, l.tplResume, l.jsxText}
}

func (l *lexer) restore(s lexSnap) {
	l.i = s.i
	l.tok = s.tok
	l.tplResume = s.tplResume
	l.jsxText = s.jsxText
}

func (l *lexer) next() token {
	if l.jsxText {
		l.jsxText = false
		if text, pos, ok := l.readJSXText(); ok {
			return token{kind: tJSXText, val: text, pos: pos}
		}
	}
	if l.tplResume {
		l.tplResume = false
		return l.scanTplPart()
	}
	nl, space := l.skipSpace()
	if l.i >= len(l.src) {
		return token{kind: tEOF, pos: l.i, nl: nl, spaceBefore: space}
	}
	pos := l.i
	r, w := utf8.DecodeRuneInString(l.src[l.i:])
	if r == '`' {
		l.i += w
		tok := l.scanTplPart()
		tok.nl = nl
		tok.spaceBefore = space
		tok.pos = pos
		return tok
	}
	if r == '"' || r == '\'' {
		return l.withLead(l.scanString(r), nl, space)
	}
	if r == '.' && l.i+1 < len(l.src) && l.src[l.i+1] >= '0' && l.src[l.i+1] <= '9' {
		return l.withLead(l.scanNumber(), nl, space)
	}
	if r >= '0' && r <= '9' {
		return l.withLead(l.scanNumber(), nl, space)
	}
	if isIdentStart(r) {
		return l.withLead(l.scanIdent(), nl, space)
	}
	tok := l.scanOp()
	tok.nl = nl
	tok.spaceBefore = space
	return tok
}

func (l *lexer) withLead(tok token, nl, space bool) token {
	tok.nl = nl
	tok.spaceBefore = space
	return tok
}

func (l *lexer) skipSpace() (nl, space bool) {
	for l.i < len(l.src) {
		r, w := utf8.DecodeRuneInString(l.src[l.i:])
		if r == '/' && l.i+1 < len(l.src) && (l.src[l.i+1] == '/' || l.src[l.i+1] == '*') {
			space = true
			if l.src[l.i+1] == '/' {
				l.i += 2
				for l.i < len(l.src) && l.src[l.i] != '\n' {
					l.i++
				}
				continue
			}
			l.i += 2
			for l.i+1 < len(l.src) && !(l.src[l.i] == '*' && l.src[l.i+1] == '/') {
				if l.src[l.i] == '\n' {
					nl = true
				}
				l.i++
			}
			if l.i+1 < len(l.src) {
				l.i += 2
			}
			continue
		}
		if r == '\n' {
			nl = true
			space = true
			l.i += w
			continue
		}
		if unicode.IsSpace(r) {
			space = true
			l.i += w
			continue
		}
		break
	}
	return nl, space
}

func (l *lexer) scanIdent() token {
	pos := l.i
	for l.i < len(l.src) {
		r, w := utf8.DecodeRuneInString(l.src[l.i:])
		if !isIdentCont(r) {
			break
		}
		l.i += w
	}
	return token{kind: tIdent, val: l.src[pos:l.i], pos: pos}
}

func (l *lexer) scanNumber() token {
	pos := l.i
	if l.i+1 < len(l.src) && l.src[l.i] == '0' && (l.src[l.i+1] == 'x' || l.src[l.i+1] == 'X') {
		l.i += 2
		for l.i < len(l.src) {
			c := l.src[l.i]
			if c == '_' || isHex(c) {
				l.i++
				continue
			}
			break
		}
		return token{kind: tNumber, val: l.src[pos:l.i], pos: pos}
	}
	for l.i < len(l.src) {
		c := l.src[l.i]
		if c == '_' || (c >= '0' && c <= '9') {
			l.i++
			continue
		}
		break
	}
	if l.i < len(l.src) && l.src[l.i] == '.' {
		l.i++
		for l.i < len(l.src) {
			c := l.src[l.i]
			if c == '_' || (c >= '0' && c <= '9') {
				l.i++
				continue
			}
			break
		}
	}
	if l.i < len(l.src) && (l.src[l.i] == 'e' || l.src[l.i] == 'E') {
		l.i++
		if l.i < len(l.src) && (l.src[l.i] == '+' || l.src[l.i] == '-') {
			l.i++
		}
		for l.i < len(l.src) && l.src[l.i] >= '0' && l.src[l.i] <= '9' {
			l.i++
		}
	}
	return token{kind: tNumber, val: l.src[pos:l.i], pos: pos}
}

func (l *lexer) scanString(quote rune) token {
	pos := l.i
	l.i += utf8.RuneLen(quote)
	var b []byte
	for l.i < len(l.src) {
		c := l.src[l.i]
		if c == byte(quote) {
			l.i++
			return token{kind: tString, val: string(b), pos: pos}
		}
		if c == '\\' {
			l.i++
			if l.i >= len(l.src) {
				break
			}
			esc := l.src[l.i]
			l.i++
			switch esc {
			case 'n':
				b = append(b, '\n')
			case 'r':
				b = append(b, '\r')
			case 't':
				b = append(b, '\t')
			case 'u':
				if l.i+4 <= len(l.src) {
					var r rune
					ok := true
					for k := 0; k < 4; k++ {
						h := unhex(l.src[l.i+k])
						if h < 0 {
							ok = false
							break
						}
						r = r<<4 | rune(h)
					}
					if ok {
						b = append(b, string(r)...)
						l.i += 4
						continue
					}
				}
				b = append(b, esc)
			default:
				b = append(b, esc)
			}
			continue
		}
		if c == '\n' {
			break
		}
		b = append(b, c)
		l.i++
	}
	return token{kind: tString, val: string(b), pos: pos}
}

func (l *lexer) scanTplPart() token {
	pos := l.i
	var b []byte
	for l.i < len(l.src) {
		c := l.src[l.i]
		if c == '`' {
			l.i++
			return token{kind: tTpl, val: string(b), pos: pos}
		}
		if c == '$' && l.i+1 < len(l.src) && l.src[l.i+1] == '{' {
			l.i += 2
			return token{kind: tTpl, val: string(b), pos: pos, cont: true}
		}
		if c == '\\' {
			l.i++
			if l.i >= len(l.src) {
				break
			}
			esc := l.src[l.i]
			l.i++
			switch esc {
			case 'n':
				b = append(b, '\n')
			case 'r':
				b = append(b, '\r')
			case 't':
				b = append(b, '\t')
			case '`', '\\', '$':
				b = append(b, esc)
			default:
				b = append(b, esc)
			}
			continue
		}
		b = append(b, c)
		l.i++
	}
	return token{kind: tTpl, val: string(b), pos: pos}
}

func (l *lexer) readJSXText() (string, int, bool) {
	if l.i >= len(l.src) {
		return "", l.i, false
	}
	if l.src[l.i] == '<' || l.src[l.i] == '{' {
		return "", l.i, false
	}
	pos := l.i
	for l.i < len(l.src) && l.src[l.i] != '<' && l.src[l.i] != '{' {
		l.i++
	}
	return l.src[pos:l.i], pos, true
}

func (l *lexer) scanOp() token {
	pos := l.i
	rest := l.src[l.i:]
	two := ""
	three := ""
	if len(rest) >= 2 {
		two = rest[:2]
	}
	if len(rest) >= 3 {
		three = rest[:3]
	}
	switch three {
	case "===":
		l.i += 3
		return token{kind: tEqEqEq, val: "===", pos: pos}
	case "!==":
		l.i += 3
		return token{kind: tNotEqEq, val: "!==", pos: pos}
	case "...":
		l.i += 3
		return token{kind: tEllipsis, val: "...", pos: pos}
	}
	switch two {
	case "=>":
		l.i += 2
		return token{kind: tArrow, val: "=>", pos: pos}
	case "==":
		l.i += 2
		return token{kind: tEqEq, val: "==", pos: pos}
	case "!=":
		l.i += 2
		return token{kind: tNotEq, val: "!=", pos: pos}
	case "<=":
		l.i += 2
		return token{kind: tLe, val: "<=", pos: pos}
	case ">=":
		l.i += 2
		return token{kind: tGe, val: ">=", pos: pos}
	case "&&":
		l.i += 2
		return token{kind: tAndAnd, val: "&&", pos: pos}
	case "||":
		l.i += 2
		return token{kind: tOrOr, val: "||", pos: pos}
	case "??":
		l.i += 2
		return token{kind: tNullish, val: "??", pos: pos}
	case "?.":
		l.i += 2
		return token{kind: tOptDot, val: "?.", pos: pos}
	case "++":
		l.i += 2
		return token{kind: tInc, val: "++", pos: pos}
	case "--":
		l.i += 2
		return token{kind: tDec, val: "--", pos: pos}
	}
	l.i++
	switch rest[:1] {
	case "(":
		return token{kind: tLParen, val: "(", pos: pos}
	case ")":
		return token{kind: tRParen, val: ")", pos: pos}
	case "{":
		return token{kind: tLBrace, val: "{", pos: pos}
	case "}":
		return token{kind: tRBrace, val: "}", pos: pos}
	case "[":
		return token{kind: tLBrack, val: "[", pos: pos}
	case "]":
		return token{kind: tRBrack, val: "]", pos: pos}
	case "<":
		return token{kind: tLT, val: "<", pos: pos}
	case ">":
		return token{kind: tGT, val: ">", pos: pos}
	case "/":
		return token{kind: tSlash, val: "/", pos: pos}
	case "+":
		return token{kind: tPlus, val: "+", pos: pos}
	case "-":
		return token{kind: tMinus, val: "-", pos: pos}
	case "*":
		return token{kind: tStar, val: "*", pos: pos}
	case "%":
		return token{kind: tPercent, val: "%", pos: pos}
	case "=":
		return token{kind: tEq, val: "=", pos: pos}
	case "!":
		return token{kind: tBang, val: "!", pos: pos}
	case "?":
		return token{kind: tQuestion, val: "?", pos: pos}
	case ":":
		return token{kind: tColon, val: ":", pos: pos}
	case ";":
		return token{kind: tSemi, val: ";", pos: pos}
	case ",":
		return token{kind: tComma, val: ",", pos: pos}
	case ".":
		return token{kind: tDot, val: ".", pos: pos}
	case "&":
		return token{kind: tAmp, val: "&", pos: pos}
	case "|":
		return token{kind: tPipe, val: "|", pos: pos}
	case "^":
		return token{kind: tCaret, val: "^", pos: pos}
	default:
		return token{kind: tIdent, val: rest[:1], pos: pos}
	}
}

func isIdentStart(r rune) bool {
	return r == '_' || r == '$' || unicode.IsLetter(r)
}

func isIdentCont(r rune) bool {
	return isIdentStart(r) || unicode.IsDigit(r)
}

func isHex(c byte) bool {
	return c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

func unhex(c byte) int {
	switch {
	case c >= '0' && c <= '9':
		return int(c - '0')
	case c >= 'a' && c <= 'f':
		return int(c-'a') + 10
	case c >= 'A' && c <= 'F':
		return int(c-'A') + 10
	default:
		return -1
	}
}
