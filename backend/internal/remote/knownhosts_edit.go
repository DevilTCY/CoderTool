package remote

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
	"remote-log-collector/internal/config"
)

// HostTrust is the known_hosts evidence for one device address.
// HashedEntries counts host tokens this process cannot attribute.
type HostTrust struct {
	Address       string `json:"address"`
	Path          string `json:"path"`
	Line          string `json:"line,omitempty"`
	Fingerprint   string `json:"fingerprint,omitempty"`
	HashedEntries int    `json:"hashedEntries"`
}

// LookupKnownHost reads known_hosts for n and does not modify it.
func (m *Manager) LookupKnownHost(n config.Node) (HostTrust, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.lookupKnownHostLocked(n)
}

// ForgetKnownHost removes plaintext known_hosts lines for n.
// Hashed host tokens are left in place. The private key file is not opened for writing.
func (m *Manager) ForgetKnownHost(n config.Node) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	removed, err := m.forgetKnownHostLocked(n)
	if err != nil {
		return false, err
	}
	delete(m.pending, n.Alias)
	return removed, nil
}

func (m *Manager) lookupKnownHostLocked(n config.Node) (HostTrust, error) {
	addr := knownhosts.Normalize(address(n))
	trust := HostTrust{Address: addr, Path: m.knownHostsPath}
	lines, err := readKnownLines(m.knownHostsPath)
	if err != nil {
		return trust, err
	}
	for _, line := range lines {
		parsed, ok := inspectKnownLine(line.text, addr)
		if !ok {
			continue
		}
		trust.HashedEntries += parsed.hashed
		if parsed.matched && trust.Line == "" {
			trust.Line = strings.TrimSpace(line.text)
			trust.Fingerprint = ssh.FingerprintSHA256(parsed.key)
		}
	}
	return trust, nil
}

func (m *Manager) forgetKnownHostLocked(n config.Node) (bool, error) {
	addr := knownhosts.Normalize(address(n))
	lines, err := readKnownLines(m.knownHostsPath)
	if err != nil {
		return false, err
	}
	removed := false
	next := make([]string, 0, len(lines))
	for _, line := range lines {
		parsed, ok := inspectKnownLine(line.text, addr)
		if !ok || !parsed.matched {
			next = append(next, line.raw)
			continue
		}
		removed = true
		if len(parsed.kept) == 0 {
			continue
		}
		rebuilt := strings.Join(parsed.kept, ",") + " " + parsed.tail
		if parsed.marker != "" {
			rebuilt = parsed.marker + " " + rebuilt
		}
		next = append(next, rebuilt+line.ending)
	}
	if !removed {
		return false, nil
	}
	if err := writeKnownLines(m.knownHostsPath, strings.Join(next, "")); err != nil {
		return false, err
	}
	return true, nil
}

type knownLine struct {
	raw    string
	text   string
	ending string
}

func readKnownLines(path string) ([]knownLine, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return nil, nil
	}
	text := string(data)
	var lines []knownLine
	for len(text) > 0 {
		cut := strings.IndexAny(text, "\r\n")
		if cut < 0 {
			lines = append(lines, knownLine{raw: text, text: text})
			break
		}
		ending := text[cut : cut+1]
		if ending == "\r" && cut+1 < len(text) && text[cut+1] == '\n' {
			ending = "\r\n"
		}
		lines = append(lines, knownLine{raw: text[:cut] + ending, text: text[:cut], ending: ending})
		text = text[cut+len(ending):]
	}
	return lines, nil
}

func writeKnownLines(path, body string) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".tmp-known-hosts-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	ok := false
	defer func() {
		if !ok {
			_ = os.Remove(tmpName)
		}
	}()
	if err := tmp.Chmod(0600); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.WriteString(body); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return err
	}
	ok = true
	return nil
}

type parsedKnown struct {
	marker  string
	matched bool
	hashed  int
	kept    []string
	key     ssh.PublicKey
	tail    string
}

func inspectKnownLine(text, addr string) (parsedKnown, bool) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" || strings.HasPrefix(trimmed, "#") {
		return parsedKnown{}, false
	}
	marker, hosts, tail, key, err := parseKnownHostLine(trimmed)
	if err != nil {
		return parsedKnown{}, false
	}
	parsed := parsedKnown{marker: marker, key: key, tail: tail}
	for _, token := range strings.Split(hosts, ",") {
		token = strings.TrimSpace(token)
		if token == "" {
			continue
		}
		if strings.HasPrefix(token, "|") {
			parsed.hashed++
			parsed.kept = append(parsed.kept, token)
			continue
		}
		if exactHost(token, addr) {
			parsed.matched = true
			continue
		}
		parsed.kept = append(parsed.kept, token)
	}
	return parsed, true
}

func exactHost(token, addr string) bool {
	if strings.ContainsAny(token, "*?!") {
		return false
	}
	return token == addr || knownhosts.Normalize(token) == addr
}

func parseKnownHostLine(line string) (marker, hosts, tail string, key ssh.PublicKey, err error) {
	fields := strings.Fields(line)
	if len(fields) == 0 {
		return "", "", "", nil, errors.New("empty known_hosts line")
	}
	i := 0
	if fields[0] == "@cert-authority" || fields[0] == "@revoked" {
		marker = fields[0]
		i = 1
	}
	if len(fields) < i+3 {
		return "", "", "", nil, fmt.Errorf("known_hosts 行无效")
	}
	blob, err := base64.StdEncoding.DecodeString(fields[i+2])
	if err != nil {
		return "", "", "", nil, err
	}
	key, err = ssh.ParsePublicKey(blob)
	if err != nil {
		return "", "", "", nil, err
	}
	return marker, fields[i], strings.Join(fields[i+1:], " "), key, nil
}
