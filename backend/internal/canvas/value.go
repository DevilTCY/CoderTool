package canvas

import (
	"math"
	"strconv"
	"strings"
)

const (
	kUndef byte = iota
	kNull
	kBool
	kNum
	kStr
	kList
	kObj
	kFunc
	kJSX
	kComp
)

type value struct {
	kind byte
	b    bool
	n    float64
	s    string
	list []value
	obj  *obj
	fn   *function
	jsx  *jsxEl
	recv *value
}

type obj struct {
	keys []string
	vals []value
}

type jsxEl struct {
	name     string
	fragment bool
	props    *obj
	children []value
	text     string
	isText   bool
}

func undef() value { return value{kind: kUndef} }
func nullv() value { return value{kind: kNull} }
func boolean(b bool) value {
	return value{kind: kBool, b: b}
}
func num(n float64) value { return value{kind: kNum, n: n} }
func str(s string) value  { return value{kind: kStr, s: s} }

func (o *obj) get(k string) (value, bool) {
	if o == nil {
		return undef(), false
	}
	for i, key := range o.keys {
		if key == k {
			return o.vals[i], true
		}
	}
	return undef(), false
}

func (o *obj) set(k string, v value) {
	for i, key := range o.keys {
		if key == k {
			o.vals[i] = v
			return
		}
	}
	o.keys = append(o.keys, k)
	o.vals = append(o.vals, v)
}

func (o *obj) clone() *obj {
	if o == nil {
		return &obj{}
	}
	n := &obj{keys: append([]string(nil), o.keys...), vals: append([]value(nil), o.vals...)}
	return n
}

func isNil(v value) bool { return v.kind == kUndef || v.kind == kNull }

func truthy(v value) bool {
	switch v.kind {
	case kUndef, kNull:
		return false
	case kBool:
		return v.b
	case kNum:
		return v.n != 0 && !math.IsNaN(v.n)
	case kStr:
		return v.s != ""
	default:
		return true
	}
}

func (v value) display() string {
	switch v.kind {
	case kUndef:
		return "undefined"
	case kNull:
		return "null"
	case kBool:
		if v.b {
			return "true"
		}
		return "false"
	case kNum:
		if math.IsNaN(v.n) {
			return "NaN"
		}
		if math.IsInf(v.n, 0) {
			if v.n > 0 {
				return "Infinity"
			}
			return "-Infinity"
		}
		if v.n == math.Trunc(v.n) && !math.IsInf(v.n, 0) {
			return strconv.FormatInt(int64(v.n), 10)
		}
		return strconv.FormatFloat(v.n, 'f', -1, 64)
	case kStr:
		return v.s
	case kList:
		parts := make([]string, len(v.list))
		for i, item := range v.list {
			parts[i] = item.display()
		}
		return strings.Join(parts, ",")
	default:
		return ""
	}
}

func parseNum(raw string) float64 {
	raw = strings.ReplaceAll(raw, "_", "")
	if strings.HasPrefix(raw, "0x") || strings.HasPrefix(raw, "0X") {
		n, err := strconv.ParseInt(raw[2:], 16, 64)
		if err != nil {
			return math.NaN()
		}
		return float64(n)
	}
	n, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return math.NaN()
	}
	return n
}

func asNumber(v value) float64 {
	switch v.kind {
	case kNum:
		return v.n
	case kBool:
		if v.b {
			return 1
		}
		return 0
	case kNull, kUndef:
		return 0
	case kStr:
		return parseNum(strings.TrimSpace(v.s))
	default:
		return math.NaN()
	}
}
