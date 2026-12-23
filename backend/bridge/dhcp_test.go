package bridge

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func dhcpCall(t *testing.T, e *Engine, method string, params any) Response {
	t.Helper()
	raw, _ := json.Marshal(map[string]any{"method": method, "params": params})
	return e.Call(string(raw))
}

func TestDHCPInterfacesAndValidation(t *testing.T) {
	e := readyEngine(t)
	if r := dhcpCall(t, e, "dhcp.interfaces", map[string]any{}); !r.OK {
		t.Fatal(r.Error)
	}
	r := dhcpCall(t, e, "dhcp.start", map[string]any{"protocol": "ipv4"})
	if r.OK || r.Error.Code != "INVALID_REQUEST" || !strings.Contains(r.Error.Message, "客户端") {
		t.Fatalf("empty plan: %+v", r)
	}
	if r := dhcpCall(t, e, "dhcp.status", map[string]any{"taskId": "nope"}); r.OK || r.Error.Code != "NOT_FOUND" {
		t.Fatalf("unknown task: %+v", r)
	}
}

func TestDHCPStartReportsSocketFailureAsTerminal(t *testing.T) {
	e := readyEngine(t)
	plan := map[string]any{
		"protocol": "ipv4", "iface": "no-such-nic", "timeoutMs": 200,
		"clients": []any{map[string]any{"ip": "192.0.2.10", "mac": "00:11:22:00:00:01", "steps": []any{map[string]any{
			"msg": "DISCOVER", "expect": "OFFER",
			"packet": map[string]any{"xid": "01020304", "flags": 32768, "chaddr": "00:11:22:00:00:01", "opts": []any{map[string]any{"code": 53, "hex": "01"}}},
		}}}},
	}
	r := dhcpCall(t, e, "dhcp.start", plan)
	if !r.OK {
		t.Fatal(r.Error)
	}
	id := r.Data.(map[string]any)["taskId"].(string)
	deadline := time.Now().Add(5 * time.Second)
	for {
		s := dhcpCall(t, e, "dhcp.status", map[string]any{"taskId": id})
		if !s.OK {
			t.Fatal(s.Error)
		}
		data := s.Data.(map[string]any)
		if data["status"] == "failed" {
			if !strings.Contains(data["message"].(string), "no-such-nic") {
				t.Fatalf("message %v", data["message"])
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("still %v", data["status"])
		}
		time.Sleep(20 * time.Millisecond)
	}
	if r := dhcpCall(t, e, "dhcp.cancel", map[string]any{"taskId": id}); !r.OK || r.Data.(map[string]any)["accepted"] != false {
		t.Fatalf("cancel after finish: %+v", r)
	}
}
