package legacy

import (
	"path"
	"sort"
	"strings"
	"time"

	"remote-log-collector/internal/config"
	"remote-log-collector/internal/remote"
)

type logSegment struct {
	path       string
	start      time.Time
	end        time.Time
	startKnown bool
	endKnown   bool
	active     bool
}

// logsToRead returns remote paths to open, oldest first.
// With no time bounds it returns only the active 类型.log.
// Size-rotation names carry a UTC end time. Daily files end at ModTime.
// Each later segment starts at the previous end, truncated to one second so
// records written in that same second are not dropped.
func logsToRead(typ string, files []remote.RemoteFile, start, end *time.Time) []string {
	if start == nil && end == nil {
		for _, file := range files {
			if path.Base(file.Path) == typ+".log" {
				return []string{file.Path}
			}
		}
		return nil
	}
	var timed []logSegment
	var untimed []string
	for _, file := range files {
		name := path.Base(file.Path)
		if !config.MatchLogFile(typ, name) {
			continue
		}
		if name == typ+".log" {
			timed = append(timed, logSegment{path: file.Path, active: true})
			continue
		}
		ended, ok := rolledEnd(typ, name, file.ModTime)
		if !ok {
			untimed = append(untimed, file.Path)
			continue
		}
		timed = append(timed, logSegment{path: file.Path, end: ended, endKnown: true})
	}
	sort.Strings(untimed)
	sort.Slice(timed, func(i, j int) bool {
		if timed[i].active != timed[j].active {
			return !timed[i].active
		}
		return timed[i].end.Before(timed[j].end)
	})
	for i := 1; i < len(timed); i++ {
		if timed[i-1].endKnown {
			timed[i].start = timed[i-1].end.Truncate(time.Second)
			timed[i].startKnown = true
		}
	}
	out := append([]string{}, untimed...)
	for _, seg := range timed {
		if segmentOverlaps(seg, start, end) {
			out = append(out, seg.path)
		}
	}
	return out
}

func segmentOverlaps(seg logSegment, start, end *time.Time) bool {
	if start != nil && seg.endKnown && seg.end.Before(*start) {
		return false
	}
	if end != nil && seg.startKnown && seg.start.After(*end) {
		return false
	}
	return true
}

func rolledEnd(typ, name string, mod time.Time) (time.Time, bool) {
	if strings.HasPrefix(name, typ+"-") {
		body := strings.TrimSuffix(strings.TrimSuffix(strings.TrimPrefix(name, typ+"-"), ".gz"), ".log")
		parsed, err := time.Parse("2006-01-02T15-04-05.999", body)
		if err != nil {
			parsed, err = time.Parse("2006-01-02T15-04-05", body)
		}
		if err != nil {
			return time.Time{}, false
		}
		return parsed, true
	}
	if strings.HasPrefix(name, typ+".log-") && !mod.IsZero() {
		return mod, true
	}
	return time.Time{}, false
}
