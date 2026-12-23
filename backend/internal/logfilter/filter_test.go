package logfilter

import (
	"bytes"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestTimestampRangeAndMultiline(t *testing.T) {
	e, err := NewExtractor("Asia/Shanghai", "", "")
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 10, 27, 16, 51, 0, 0, time.FixedZone("CST", 8*3600))
	end := time.Date(2026, 10, 27, 16, 53, 0, 0, time.FixedZone("CST", 8*3600))
	input := "header\n2026-10-27 16:50:59 old\nold stack\n[2026-10-27 16:51:00.003] start\nstack line\n2026-10-27T08:53:00Z end\n2026/10/27 16:53:01 new\n"
	var buf bytes.Buffer
	_, err = CopyRange(&buf, strings.NewReader(input), e, &start, &end)
	if err != nil {
		t.Fatal(err)
	}
	want := "[2026-10-27 16:51:00.003] start\nstack line\n2026-10-27T08:53:00Z end\n"
	if buf.String() != want {
		t.Fatalf("got %q, want %q", buf.String(), want)
	}
}

func TestFilterRangeStopsAfterEnd(t *testing.T) {
	e, err := NewExtractor("Asia/Shanghai", "", "")
	if err != nil {
		t.Fatal(err)
	}
	end := time.Date(2026, 10, 29, 17, 40, 0, 0, time.FixedZone("CST", 8*3600))
	input := "2026-10-29 17:39:59 keep\nstack\n2026-10-29 17:40:00 last\nmore\n2026-10-29 17:40:01 stop\nrest\n"
	var buf bytes.Buffer
	_, _, err = FilterRange(&buf, strings.NewReader(input), e, nil, &end)
	if !errors.Is(err, ErrRangeDone) {
		t.Fatalf("%v", err)
	}
	want := "2026-10-29 17:39:59 keep\nstack\n2026-10-29 17:40:00 last\nmore\n"
	if buf.String() != want {
		t.Fatalf("%q", buf.String())
	}
}

func TestObservedLogLineTimestamps(t *testing.T) {
	e, err := NewExtractor("Asia/Shanghai", "", "")
	if err != nil {
		t.Fatal(err)
	}
	ipplus, ok := e.Parse([]byte("2026-10-28 10:19:27 [DEBUG] [43e42ecf-80a6-4109-9795-9fc2977f7ff3] database"))
	if !ok || ipplus.Format("2006-01-02 15:04:05") != "2026-10-28 10:19:27" {
		t.Fatalf("ipplus %v %v", ipplus, ok)
	}
	worker, ok := e.Parse([]byte("2026-10-28 08:01:01\tc5cfbce6-4462-4ec2-a208-40d40346388a\tINFO\t\"[cold backup]\""))
	if !ok || worker.Format("2006-01-02 15:04:05") != "2026-10-28 08:01:01" {
		t.Fatalf("worker %v %v", worker, ok)
	}
}

func TestCustomTimestamp(t *testing.T) {
	e, err := NewExtractor("Asia/Shanghai", `"ts":"(?P<ts>[^"]+)"`, "2006-01-02 15:04:05")
	if err != nil {
		t.Fatal(err)
	}
	got, ok := e.Parse([]byte(`{"level":"info","ts":"2026-10-27 16:51:02"}`))
	if !ok || got.Hour() != 16 {
		t.Fatalf("failed to parse: %v %v", got, ok)
	}
}

func TestInvalidRegex(t *testing.T) {
	if _, err := NewExtractor("Local", `([0-9]+)`, "2006"); err == nil {
		t.Fatal("expected named-group error")
	}
}
