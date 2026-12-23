package legacy

import (
	"strings"
	"testing"
	"time"

	"remote-log-collector/internal/remote"
)

func cstTime(y int, m time.Month, d, hh, mm, ss int) time.Time {
	return time.Date(y, m, d, hh, mm, ss, 0, time.FixedZone("CST", 8*3600))
}

func dhcpFiles() []remote.RemoteFile {
	at := func(y int, m time.Month, d, hh, mm int) time.Time {
		return cstTime(y, m, d, hh, mm, 0)
	}
	return []remote.RemoteFile{
		{Path: "/log/ipplus_dhcp-2026-10-27T11-02-40.856.log.gz", ModTime: at(2026, 10, 27, 19, 2)},
		{Path: "/log/ipplus_dhcp.log-20261028.gz", ModTime: at(2026, 10, 28, 0, 1)},
		{Path: "/log/ipplus_dhcp-2026-10-27T16-33-09.819.log.gz", ModTime: at(2026, 10, 28, 0, 33)},
		{Path: "/log/ipplus_dhcp-2026-10-27T22-00-20.294.log.gz", ModTime: at(2026, 10, 28, 6, 0)},
		{Path: "/log/ipplus_dhcp-2026-10-28T03-12-09.260.log.gz", ModTime: at(2026, 10, 28, 11, 12)},
		{Path: "/log/ipplus_dhcp-2026-10-28T10-32-26.242.log.gz", ModTime: at(2026, 10, 28, 18, 32)},
		{Path: "/log/ipplus_dhcp.log-20261029.gz", ModTime: at(2026, 10, 29, 1, 1)},
		{Path: "/log/ipplus_dhcp-2026-10-28T21-40-37.069.log.gz", ModTime: at(2026, 10, 29, 5, 40)},
		{Path: "/log/ipplus_dhcp-2026-10-29T05-31-51.945.log.gz", ModTime: at(2026, 10, 29, 13, 31)},
		{Path: "/log/ipplus_dhcp-2026-10-29T10-57-37.885.log.gz", ModTime: at(2026, 10, 29, 18, 57)},
		{Path: "/log/ipplus_dhcp.log-20261030.gz", ModTime: at(2026, 10, 30, 0, 1)},
		{Path: "/log/ipplus_dhcp-2026-10-29T16-48-08.565.log.gz", ModTime: at(2026, 10, 30, 0, 48)},
		{Path: "/log/ipplus_dhcp-2026-10-29T22-32-40.316.log.gz", ModTime: at(2026, 10, 30, 6, 32)},
		{Path: "/log/ipplus_dhcp.log", ModTime: at(2026, 10, 30, 9, 34)},
	}
}

func TestLogsToReadDHCPScenarios(t *testing.T) {
	files := dhcpFiles()
	cases := []struct {
		name  string
		start time.Time
		end   time.Time
		want  []string
	}{
		{
			name:  "ten minutes",
			start: cstTime(2026, 10, 29, 17, 30, 0),
			end:   cstTime(2026, 10, 29, 17, 40, 0),
			want:  []string{"/log/ipplus_dhcp-2026-10-29T10-57-37.885.log.gz"},
		},
		{
			name:  "four hours",
			start: cstTime(2026, 10, 29, 10, 0, 0),
			end:   cstTime(2026, 10, 29, 14, 0, 0),
			want: []string{
				"/log/ipplus_dhcp-2026-10-29T05-31-51.945.log.gz",
				"/log/ipplus_dhcp-2026-10-29T10-57-37.885.log.gz",
			},
		},
		{
			name:  "across days",
			start: cstTime(2026, 10, 28, 14, 0, 0),
			end:   cstTime(2026, 10, 30, 1, 0, 0),
			want: []string{
				"/log/ipplus_dhcp-2026-10-28T10-32-26.242.log.gz",
				"/log/ipplus_dhcp.log-20261029.gz",
				"/log/ipplus_dhcp-2026-10-28T21-40-37.069.log.gz",
				"/log/ipplus_dhcp-2026-10-29T05-31-51.945.log.gz",
				"/log/ipplus_dhcp-2026-10-29T10-57-37.885.log.gz",
				"/log/ipplus_dhcp.log-20261030.gz",
				"/log/ipplus_dhcp-2026-10-29T16-48-08.565.log.gz",
				"/log/ipplus_dhcp-2026-10-29T22-32-40.316.log.gz",
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := logsToRead("ipplus_dhcp", files, &tc.start, &tc.end)
			if strings.Join(got, ",") != strings.Join(tc.want, ",") {
				t.Fatalf("got %v", got)
			}
		})
	}
}

func TestLogsToReadSameSecondAndUntyped(t *testing.T) {
	files := append(dhcpFiles(), remote.RemoteFile{Path: "/log/ipplus_dhcp.log.1"})
	instant := cstTime(2026, 10, 29, 18, 57, 37)
	got := logsToRead("ipplus_dhcp", files, &instant, &instant)
	want := []string{
		"/log/ipplus_dhcp.log.1",
		"/log/ipplus_dhcp-2026-10-29T10-57-37.885.log.gz",
		"/log/ipplus_dhcp.log-20261030.gz",
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("got %v", got)
	}
	if unlimited := logsToRead("ipplus_dhcp", dhcpFiles(), nil, nil); len(unlimited) != 1 || unlimited[0] != "/log/ipplus_dhcp.log" {
		t.Fatalf("unlimited %v", unlimited)
	}
}
