package canvas

type expr interface{ expr() }
type stmt interface{ stmt() }

type identExpr struct{ name string }
type litExpr struct{ v value }
type unaryExpr struct {
	op string
	x  expr
}
type binaryExpr struct {
	op          string
	left, right expr
}
type condExpr struct{ test, yes, no expr }
type callExpr struct {
	callee expr
	args   []argExpr
}
type argExpr struct {
	spread bool
	expr   expr
}
type memberExpr struct {
	obj      expr
	name     string
	index    expr
	optional bool
}
type arrayExpr struct{ elems []argExpr }
type objExpr struct{ fields []objField }
type objField struct {
	key      string
	computed expr
	value    expr
	spread   expr
	short    bool
}
type tplExpr struct {
	parts []string
	exprs []expr
}
type jsxExpr struct {
	name     string
	fragment bool
	attrs    []jsxAttr
	children []expr
}
type jsxAttr struct {
	name   string
	value  expr
	spread expr
}
type funcExpr struct{ fn *function }
type newExpr struct {
	callee expr
	args   []argExpr
}

func (*identExpr) expr()  {}
func (*litExpr) expr()    {}
func (*unaryExpr) expr()  {}
func (*binaryExpr) expr() {}
func (*condExpr) expr()   {}
func (*callExpr) expr()   {}
func (*memberExpr) expr() {}
func (*arrayExpr) expr()  {}
func (*objExpr) expr()    {}
func (*tplExpr) expr()    {}
func (*jsxExpr) expr()    {}
func (*funcExpr) expr()   {}
func (*newExpr) expr()    {}

type pattern struct {
	kind  string
	name  string
	key   string
	rest  bool
	deflt expr
	items []pattern
	props []pattern
}

type constStmt struct {
	pat pattern
	val expr
}
type returnStmt struct{ val expr }
type exprStmt struct{ val expr }
type ifStmt struct {
	test    expr
	yes, no stmt
}
type forOfStmt struct {
	pat  pattern
	in   bool
	src  expr
	body stmt
}
type blockStmt struct{ list []stmt }
type emptyStmt struct{}

func (*constStmt) stmt()  {}
func (*returnStmt) stmt() {}
func (*exprStmt) stmt()   {}
func (*ifStmt) stmt()     {}
func (*forOfStmt) stmt()  {}
func (*blockStmt) stmt()  {}
func (*emptyStmt) stmt()  {}

type function struct {
	name    string
	params  []pattern
	body    *blockStmt
	expr    expr
	env     *env
	builtin string
}

type importBind struct {
	local  string
	remote string
	module string
	star   bool
}

type sourceFile struct {
	imports []importBind
	funcs   []*function
	stmts   []stmt
	defExpr expr
	defName string
}
