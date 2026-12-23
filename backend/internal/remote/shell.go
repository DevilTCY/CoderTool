package remote

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"sync"

	"golang.org/x/crypto/ssh"
)

var (
	realANSI = regexp.MustCompile(`\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)`)
	textANSI = regexp.MustCompile(`\\033\[[0-9;?]*[A-Za-z]`)
)

// CleanTerminalLine removes color codes from a build log line.
// Makefiles in this project print either a real ESC sequence or the literal text "\033[32m".
func CleanTerminalLine(line string) string {
	line = strings.TrimRight(line, "\r")
	line = realANSI.ReplaceAllString(line, "")
	line = textANSI.ReplaceAllString(line, "")
	return strings.TrimSpace(line)
}

// RunShell runs a script with sh -c and reports each output line.
// The script is quoted as one argument, so the caller composes it.
func RunShell(ctx context.Context, client *ssh.Client, script string, onLine func(string)) error {
	session, err := client.NewSession()
	if err != nil {
		return err
	}
	defer session.Close()
	stdout, err := session.StdoutPipe()
	if err != nil {
		return err
	}
	stderr, err := session.StderrPipe()
	if err != nil {
		return err
	}
	if err := session.Start("sh -c " + shellQuote(script)); err != nil {
		return err
	}
	var (
		wg      sync.WaitGroup
		scanErr error
		scanMu  sync.Mutex
	)
	scan := func(reader io.Reader) {
		defer wg.Done()
		scanner := bufio.NewScanner(reader)
		scanner.Buffer(make([]byte, 64*1024), 1024*1024)
		for scanner.Scan() {
			if onLine == nil {
				continue
			}
			line := CleanTerminalLine(scanner.Text())
			if line == "" {
				continue
			}
			onLine(line)
		}
		if err := scanner.Err(); err != nil && !errors.Is(err, io.EOF) {
			scanMu.Lock()
			if scanErr == nil {
				scanErr = err
			}
			scanMu.Unlock()
		}
	}
	wg.Add(2)
	go scan(stdout)
	go scan(stderr)
	waited := make(chan error, 1)
	go func() { waited <- session.Wait() }()
	select {
	case <-ctx.Done():
		_ = session.Close()
		<-waited
		wg.Wait()
		return ctx.Err()
	case waitErr := <-waited:
		wg.Wait()
		if waitErr != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return waitErr
		}
		scanMu.Lock()
		defer scanMu.Unlock()
		return scanErr
	}
}

// Upload writes r to dest on the remote host, replacing any existing file only after the copy finishes.
// The published program is marked executable. cat would otherwise create it as a normal file.
func Upload(ctx context.Context, client *ssh.Client, dest string, r io.Reader) error {
	session, err := client.NewSession()
	if err != nil {
		return err
	}
	defer session.Close()
	session.Stdin = r
	tmp := dest + ".uploading"
	script := "mkdir -p -- " + shellQuote(dirOf(dest)) + " && cat > " + shellQuote(tmp) + " && mv -f -- " + shellQuote(tmp) + " " + shellQuote(dest) + " && chmod 755 -- " + shellQuote(dest)
	finished := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = session.Close()
		case <-finished:
		}
	}()
	defer close(finished)
	if err := session.Run("sh -c " + shellQuote(script)); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("写入 %s 失败: %w", dest, err)
	}
	return nil
}

func dirOf(file string) string {
	slash := strings.LastIndex(file, "/")
	if slash <= 0 {
		return "/"
	}
	return file[:slash]
}
