package remote

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"
)

// StreamFile reads from a remote regular file without persisting an intermediate
// copy. Closing the session interrupts a blocked read on cancellation.
func StreamFile(ctx context.Context, client *ssh.Client, file string, consume func(io.Reader) (int64, error)) (int64, error) {
	session, err := client.NewSession()
	if err != nil {
		return 0, err
	}
	defer session.Close()
	var stderr bytes.Buffer
	session.Stderr = &stderr
	stdout, err := session.StdoutPipe()
	if err != nil {
		return 0, err
	}
	finished := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = session.Close()
		case <-finished:
		}
	}()
	defer close(finished)
	if err := session.Start("cat -- " + shellQuote(file)); err != nil {
		return 0, err
	}
	n, copyErr := consume(stdout)
	if errors.Is(copyErr, ErrStop) {
		// cat is still writing. Waiting for it blocks once the pipe fills.
		_ = session.Close()
		return n, nil
	}
	if copyErr != nil {
		_ = session.Close()
		if ctx.Err() != nil {
			return n, ctx.Err()
		}
		return n, copyErr
	}
	if waitErr := session.Wait(); waitErr != nil {
		if ctx.Err() != nil {
			return n, ctx.Err()
		}
		message := strings.TrimSpace(stderr.String())
		if message != "" {
			return n, fmt.Errorf("远端读取失败: %s: %w", message, waitErr)
		}
		return n, waitErr
	}
	if err := ctx.Err(); err != nil {
		return n, err
	}
	return n, nil
}

// RunUntilDone runs a long-lived script that stops when its stdin reaches EOF.
// stdout is handed over as a byte stream; stderr is reported line by line.
// Cancelling ctx closes stdin first so the script can clean up its children.
func RunUntilDone(ctx context.Context, client *ssh.Client, script string, stdout func(io.Reader) error, stderr func(string)) error {
	session, err := client.NewSession()
	if err != nil {
		return err
	}
	defer session.Close()
	stdin, err := session.StdinPipe()
	if err != nil {
		return err
	}
	out, err := session.StdoutPipe()
	if err != nil {
		return err
	}
	errPipe, err := session.StderrPipe()
	if err != nil {
		return err
	}
	if err := session.Start("sh -c " + shellQuote(script)); err != nil {
		return err
	}
	finished := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = stdin.Close()
			select {
			case <-finished:
			case <-time.After(3 * time.Second):
				_ = session.Close()
			}
		case <-finished:
		}
	}()
	defer close(finished)
	lines := make(chan struct{})
	go func() {
		defer close(lines)
		scanner := bufio.NewScanner(errPipe)
		for scanner.Scan() {
			if line := strings.TrimSpace(scanner.Text()); line != "" && stderr != nil {
				stderr(line)
			}
		}
	}()
	consumeErr := stdout(out)
	if consumeErr != nil {
		_ = session.Close()
	}
	waitErr := session.Wait()
	<-lines
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if consumeErr != nil {
		return consumeErr
	}
	return waitErr
}

var ErrNoFiles = errors.New("未找到匹配的日志文件")

// ErrStop tells StreamFile the caller has the bytes it needs. The session is
// closed so the remote cat does not keep filling the pipe.
var ErrStop = errors.New("stop reading")
