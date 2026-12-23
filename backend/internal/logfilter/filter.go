package logfilter

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
)

// ErrRangeDone means a timestamp later than the query end was seen. Bytes
// already written stay valid. Callers stop reading the rest of the file.
var ErrRangeDone = errors.New("log range complete")

// FrameExtractor supports normal textual logs and user-defined timestamp formats.
type FrameExtractor struct {
	custom *regexp.Regexp
	layout string
	zone   *time.Location
}

var commonTimestamp = regexp.MustCompile(`^\s*\[?(\d{4}[-/]\d{1,2}[-/]\d{1,2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?)`)

func NewExtractor(zone, pattern, layout string) (*FrameExtractor, error) {
	loc := time.Local
	if zone != "" && zone != "Local" {
		var err error
		loc, err = time.LoadLocation(zone)
		if err != nil {
			return nil, fmt.Errorf("日志时区无效: %w", err)
		}
	}
	e := &FrameExtractor{zone: loc, layout: layout}
	if pattern != "" {
		var err error
		e.custom, err = regexp.Compile(pattern)
		if err != nil {
			return nil, fmt.Errorf("时间戳正则错误: %w", err)
		}
		if e.custom.SubexpIndex("ts") < 0 {
			return nil, fmt.Errorf("时间戳正则必须包含 (?P<ts>...) 命名分组")
		}
		if layout == "" {
			return nil, fmt.Errorf("自定义时间正则需要 timestamp_layout")
		}
	}
	return e, nil
}

func (e *FrameExtractor) Parse(line []byte) (time.Time, bool) {
	var str string
	if e.custom != nil {
		m := e.custom.FindSubmatch(line)
		if m == nil {
			return time.Time{}, false
		}
		str = string(m[e.custom.SubexpIndex("ts")])
		v, err := time.ParseInLocation(e.layout, str, e.zone)
		return v, err == nil
	}
	m := commonTimestamp.FindSubmatch(line)
	if m == nil {
		return time.Time{}, false
	}
	str = string(m[1])
	str = strings.Replace(str, ",", ".", 1)
	layouts := []string{
		time.RFC3339Nano, "2006-01-02T15:04:05.999999999-0700",
		"2006-01-02 15:04:05.999999999Z07:00", "2006-01-02 15:04:05.999999999-0700",
		"2006-01-02 15:04:05.999999999", "2006/01/02 15:04:05.999999999",
		"2006-1-2 15:04:05.999999999", "2006/1/2 15:04:05.999999999",
	}
	for _, layout := range layouts {
		v, err := time.ParseInLocation(layout, str, e.zone)
		if err == nil {
			return v, true
		}
	}
	return time.Time{}, false
}

// TimeSpan is the earliest and latest timestamp seen while scanning a file.
type TimeSpan struct {
	First time.Time
	Last  time.Time
	Seen  bool
}

// CopyRange streams only matching log records. Lines without a timestamp belong
// to the most recent timestamped record (stack traces). No time bounds means
// callers should use io.Copy instead, which preserves bytes exactly.
func CopyRange(dst io.Writer, src io.Reader, e *FrameExtractor, start, end *time.Time) (int64, error) {
	n, _, err := FilterRange(dst, src, e, start, end)
	if errors.Is(err, ErrRangeDone) {
		return n, nil
	}
	return n, err
}

// FilterRange is CopyRange plus the timestamp span of the source, including
// lines that fall outside the requested window.
func FilterRange(dst io.Writer, src io.Reader, e *FrameExtractor, start, end *time.Time) (int64, TimeSpan, error) {
	reader := bufio.NewReaderSize(src, 128*1024)
	var total int64
	var span TimeSpan
	include := false
	for {
		line, err := reader.ReadBytes('\n')
		if len(line) != 0 {
			if ts, ok := e.Parse(bytes.TrimSuffix(line, []byte{'\n'})); ok {
				if !span.Seen || ts.Before(span.First) {
					span.First = ts
				}
				if !span.Seen || ts.After(span.Last) {
					span.Last = ts
				}
				span.Seen = true
				if end != nil && ts.After(*end) {
					return total, span, ErrRangeDone
				}
				include = start == nil || !ts.Before(*start)
			}
			if include {
				n, writeErr := dst.Write(line)
				total += int64(n)
				if writeErr != nil {
					return total, span, writeErr
				}
				if n != len(line) {
					return total, span, io.ErrShortWrite
				}
			}
		}
		if err == io.EOF {
			return total, span, nil
		}
		if err != nil {
			return total, span, err
		}
	}
}
