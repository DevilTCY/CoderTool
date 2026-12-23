package remote

import "testing"

func TestCleanTerminalLineKeepsMakeStdout(t *testing.T) {
	literal := `\033[32m >> dhcp复制配置已完成 \033[0m`
	if got := CleanTerminalLine(literal); got != ">> dhcp复制配置已完成" {
		t.Fatalf("literal color: %q", got)
	}
	real := "\x1b[32m >> 编译成功 \x1b[0m"
	if got := CleanTerminalLine(real); got != ">> 编译成功" {
		t.Fatalf("real color: %q", got)
	}
	plain := "2026/11/02 14:06:00 Generating response.DHCPLeaseResp"
	if got := CleanTerminalLine(plain); got != plain {
		t.Fatalf("plain: %q", got)
	}
	if got := CleanTerminalLine("  Packed 1 file.\r"); got != "Packed 1 file." {
		t.Fatalf("cr: %q", got)
	}
}
