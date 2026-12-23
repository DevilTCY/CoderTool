package remote

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"math"
	"net"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
	"remote-log-collector/internal/config"
)

type Status struct {
	Alias       string `json:"alias"`
	State       string `json:"state"`
	Message     string `json:"message"`
	Fingerprint string `json:"fingerprint,omitempty"`
}

type pendingKey struct {
	addr        string
	key         ssh.PublicKey
	fingerprint string
}

type Manager struct {
	privatePath    string
	knownHostsPath string
	signer         ssh.Signer
	pubkey         string
	mu             sync.Mutex
	pending        map[string]pendingKey
}

func NewManager(dir string) (*Manager, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	m := &Manager{privatePath: filepath.Join(dir, "id_ed25519"), knownHostsPath: filepath.Join(dir, "known_hosts"), pending: make(map[string]pendingKey)}
	if _, err := os.Stat(m.privatePath); errors.Is(err, os.ErrNotExist) {
		_, private, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return nil, err
		}
		der, err := x509.MarshalPKCS8PrivateKey(private)
		if err != nil {
			return nil, err
		}
		b := pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
		f, err := os.OpenFile(m.privatePath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return nil, err
		}
		_, writeErr := f.Write(b)
		closeErr := f.Close()
		if writeErr != nil {
			return nil, writeErr
		}
		if closeErr != nil {
			return nil, closeErr
		}
	} else if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(m.privatePath)
	if err != nil {
		return nil, err
	}
	m.signer, err = ssh.ParsePrivateKey(b)
	if err != nil {
		return nil, fmt.Errorf("读取本地 SSH 私钥: %w", err)
	}
	m.pubkey = strings.TrimSpace(string(ssh.MarshalAuthorizedKey(m.signer.PublicKey())))
	if f, err := os.OpenFile(m.knownHostsPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600); err != nil {
		return nil, err
	} else {
		_ = f.Close()
	}
	return m, nil
}

func address(n config.Node) string { return net.JoinHostPort(n.Host, strconv.Itoa(n.Port)) }

func (m *Manager) hostCallback(n config.Node) (ssh.HostKeyCallback, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cb, err := knownhosts.New(m.knownHostsPath)
	if err != nil {
		return nil, err
	}
	return func(hostname string, remoteAddr net.Addr, key ssh.PublicKey) error {
		err := cb(hostname, remoteAddr, key)
		if err == nil {
			return nil
		}
		var keyErr *knownhosts.KeyError
		if errors.As(err, &keyErr) && len(keyErr.Want) == 0 {
			fingerprint := ssh.FingerprintSHA256(key)
			m.mu.Lock()
			m.pending[n.Alias] = pendingKey{addr: address(n), key: key, fingerprint: fingerprint}
			m.mu.Unlock()
			return fmt.Errorf("UNTRUSTED_HOST %s", fingerprint)
		}
		return fmt.Errorf("主机密钥验证失败（可能被更换或遭遇中间人攻击）: %w", err)
	}, nil
}

func (m *Manager) dial(n config.Node, auth ssh.AuthMethod) (*ssh.Client, error) {
	callback, err := m.hostCallback(n)
	if err != nil {
		return nil, err
	}
	return ssh.Dial("tcp", address(n), &ssh.ClientConfig{
		User: n.User, Auth: []ssh.AuthMethod{auth}, HostKeyCallback: callback, Timeout: 8 * time.Second,
	})
}

func (m *Manager) Probe(n config.Node) Status {
	status := Status{Alias: n.Alias}
	client, err := m.dial(n, ssh.PublicKeys(m.signer))
	if err == nil {
		_ = client.Close()
		status.State = "ready"
		status.Message = "SSH 公钥登录正常"
		return status
	}
	// Do not mask host key mismatch as an authentication failure.
	if strings.Contains(err.Error(), "主机密钥验证失败") {
		status.State = "error"
		status.Message = err.Error()
		return status
	}
	m.mu.Lock()
	p, pending := m.pending[n.Alias]
	m.mu.Unlock()
	if pending {
		status.State = "untrusted"
		status.Fingerprint = p.fingerprint
		status.Message = "首次连接，请核对服务器指纹"
		return status
	}
	// SSH authentication failures may be resolved with an initial password.
	if strings.Contains(err.Error(), "unable to authenticate") || strings.Contains(err.Error(), "no supported methods remain") {
		status.State = "needs_setup"
		status.Message = "密钥尚未安装，请提供一次 root SSH 密码"
		if n.BootstrapPasswordEnv != "" {
			if secret := os.Getenv(n.BootstrapPasswordEnv); secret != "" {
				if setupErr := m.InstallKey(n, secret); setupErr == nil {
					return m.Probe(n)
				}
				status.Message = "自动初始化未成功，请检查环境变量中的密码或手动输入"
			}
		}
		return status
	}
	status.State = "error"
	status.Message = err.Error()
	return status
}

func (m *Manager) TrustHost(n config.Node, fingerprint string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	p, ok := m.pending[n.Alias]
	if !ok || p.addr != address(n) || p.fingerprint != fingerprint {
		return errors.New("没有匹配的待确认主机指纹，请重新检测")
	}
	f, err := os.OpenFile(m.knownHostsPath, os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	line := knownhosts.Line([]string{knownhosts.Normalize(p.addr)}, p.key) + "\n"
	_, err = f.WriteString(line)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	delete(m.pending, n.Alias)
	return nil
}

func (m *Manager) InstallKey(n config.Node, password string) error {
	if password == "" {
		return errors.New("请输入 root 密码")
	}
	client, err := m.dial(n, ssh.Password(password))
	if err != nil {
		return err
	}
	defer client.Close()
	session, err := client.NewSession()
	if err != nil {
		return err
	}
	defer session.Close()
	// The generated public key contains no user-supplied shell metacharacters;
	// quote it anyway. grep -Fqx makes the operation idempotent.
	key := shellQuote(m.pubkey)
	cmd := "umask 077; mkdir -p \"$HOME/.ssh\" && chmod 700 \"$HOME/.ssh\" && touch \"$HOME/.ssh/authorized_keys\" && chmod 600 \"$HOME/.ssh/authorized_keys\" && (grep -Fqx -- " + key + " \"$HOME/.ssh/authorized_keys\" || printf '%s\\n' " + key + " >> \"$HOME/.ssh/authorized_keys\")"
	if output, err := session.CombinedOutput(cmd); err != nil {
		return fmt.Errorf("安装公钥失败: %v: %s", err, strings.TrimSpace(string(output)))
	}
	return nil
}

func shellQuote(s string) string { return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'" }

// ShellQuote quotes a string for a remote POSIX shell.
func ShellQuote(s string) string { return shellQuote(s) }

func (m *Manager) Connect(n config.Node) (*ssh.Client, error) {
	return m.dial(n, ssh.PublicKeys(m.signer))
}

// RemoteFile is one log file in a remote directory. ModTime is the file mtime.
type RemoteFile struct {
	Path    string
	ModTime time.Time
}

func ListFiles(ctx context.Context, client *ssh.Client, source config.LogSource) ([]RemoteFile, string, error) {
	session, err := client.NewSession()
	if err != nil {
		return nil, "", err
	}
	defer session.Close()
	dir := path.Clean(source.Directory)
	script := "dir=" + shellQuote(dir) + "\n" +
		"if [ ! -e \"$dir\" ]; then echo \"目录不存在: $dir\" >&2; exit 2; fi\n" +
		"if [ ! -d \"$dir\" ]; then echo \"不是目录: $dir\" >&2; exit 2; fi\n" +
		"if [ ! -r \"$dir\" ] || [ ! -x \"$dir\" ]; then echo \"没有读取权限: $dir\" >&2; exit 2; fi\n" +
		"LC_ALL=C find \"$dir\" -maxdepth 1 -type f -printf '%T@ %p\\0'\n"
	cmd := "sh -c " + shellQuote(script)
	var stdout, stderr bytes.Buffer
	session.Stdout = &stdout
	session.Stderr = &stderr
	finished := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = session.Close()
		case <-finished:
		}
	}()
	defer close(finished)
	runErr := session.Run(cmd)
	if runErr != nil && ctx.Err() != nil {
		return nil, "", ctx.Err()
	}
	return interpretFind(source, cmd, stdout.Bytes(), stderr.Bytes(), runErr)
}

func interpretFind(source config.LogSource, command string, stdout, stderr []byte, runErr error) ([]RemoteFile, string, error) {
	dir := path.Clean(source.Directory)
	var result []RemoteFile
	for _, record := range strings.Split(string(stdout), "\x00") {
		if record == "" {
			continue
		}
		stamp, full, ok := strings.Cut(record, " ")
		if !ok || path.Dir(path.Clean(full)) != dir {
			continue
		}
		name := path.Base(full)
		if config.IsBuiltinLogType(source.Type) {
			if !config.MatchLogFile(source.Type, name) {
				continue
			}
		} else if !config.MatchCustomLogFile(source.Type, name) {
			continue
		}
		mod, err := parseFindStamp(stamp)
		if err != nil {
			continue
		}
		result = append(result, RemoteFile{Path: full, ModTime: mod})
	}
	detail := strings.TrimSpace(string(stderr))
	if runErr != nil && len(result) == 0 {
		if detail == "" {
			detail = runErr.Error()
		}
		return nil, "", fmt.Errorf("扫描远端目录 %s 失败: %s。命令: %s", source.Directory, detail, command)
	}
	return result, detail, nil
}

func parseFindStamp(field string) (time.Time, error) {
	value, err := strconv.ParseFloat(field, 64)
	if err != nil {
		return time.Time{}, err
	}
	sec, frac := math.Modf(value)
	nsec := int64(frac * 1e9)
	if nsec < 0 {
		sec--
		nsec += 1e9
	}
	return time.Unix(int64(sec), nsec), nil
}
