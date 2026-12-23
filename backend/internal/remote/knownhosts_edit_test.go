package remote

import (
	"crypto/ed25519"
	"crypto/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
	"remote-log-collector/internal/config"
)

func TestForgetKnownHostRemovesOnlyTheMatchingLine(t *testing.T) {
	dir := t.TempDir()
	mgr, err := NewManager(dir)
	if err != nil {
		t.Fatal(err)
	}
	keyPath := filepath.Join(dir, "id_ed25519")
	before, err := os.ReadFile(keyPath)
	if err != nil || len(before) == 0 {
		t.Fatal(err)
	}
	lab := config.Node{Alias: "lab", Host: "192.0.2.20", Port: 22, User: "root"}
	edge := config.Node{Alias: "edge", Host: "192.0.2.2", Port: 2222, User: "root"}
	other := config.Node{Alias: "other", Host: "192.0.2.21", Port: 22, User: "root"}
	real := strings.TrimSpace(hostLine(t, config.Node{Alias: "hashed", Host: "192.0.2.30", Port: 22, User: "root"}))
	parts := strings.SplitN(real, " ", 2)
	hashed := "|1|saltvalue|hashvalue " + parts[1] + "\n"
	body := hostLine(t, lab) + hostLine(t, edge) + hashed + hostLine(t, other)
	if err := os.WriteFile(mgr.knownHostsPath, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	found, err := mgr.LookupKnownHost(lab)
	if err != nil || !strings.HasPrefix(found.Fingerprint, "SHA256:") || !strings.Contains(found.Line, "192.0.2.20") || found.HashedEntries != 1 {
		t.Fatalf("%+v %v", found, err)
	}
	removed, err := mgr.ForgetKnownHost(lab)
	if err != nil || !removed {
		t.Fatalf("removed %v err %v", removed, err)
	}
	left, err := os.ReadFile(mgr.knownHostsPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(left)
	if strings.Contains(text, "192.0.2.20") {
		t.Fatalf("lab line remained:\n%s", text)
	}
	if !strings.Contains(text, "[192.0.2.2]:2222") || !strings.Contains(text, "192.0.2.21") || !strings.Contains(text, "|1|") {
		t.Fatalf("unrelated lines changed:\n%s", text)
	}
	after, err := os.ReadFile(keyPath)
	if err != nil || string(after) != string(before) {
		t.Fatal("private key changed")
	}
	again, err := mgr.LookupKnownHost(lab)
	if err != nil || again.Line != "" {
		t.Fatalf("lookup after forget: %+v %v", again, err)
	}
	miss, err := mgr.ForgetKnownHost(lab)
	if err != nil || miss {
		t.Fatalf("second forget removed=%v err=%v", miss, err)
	}
}

func TestForgetKnownHostRewritesSharedLineAndKeepsComments(t *testing.T) {
	dir := t.TempDir()
	mgr, err := NewManager(dir)
	if err != nil {
		t.Fatal(err)
	}
	lab := config.Node{Alias: "lab", Host: "192.0.2.20", Port: 22, User: "root"}
	full := strings.TrimSpace(hostLine(t, lab))
	rest := strings.SplitN(full, " ", 2)[1]
	body := "# keep me\n192.0.2.20,192.0.2.21 " + rest + "\n*.example.com " + rest + "\n"
	if err := os.WriteFile(mgr.knownHostsPath, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	removed, err := mgr.ForgetKnownHost(lab)
	if err != nil || !removed {
		t.Fatalf("removed %v err %v", removed, err)
	}
	left, err := os.ReadFile(mgr.knownHostsPath)
	if err != nil {
		t.Fatal(err)
	}
	text := string(left)
	if !strings.HasPrefix(text, "# keep me\n") || strings.Contains(text, "192.0.2.20") || !strings.Contains(text, "192.0.2.21 ") || !strings.Contains(text, "*.example.com ") {
		t.Fatalf("shared line rewrite:\n%s", text)
	}
}

func hostLine(t *testing.T, n config.Node) string {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	return knownhosts.Line([]string{address(n)}, signer.PublicKey()) + "\n"
}
