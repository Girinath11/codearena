package main

// LocalSandbox runs code directly on the machine with only time and memory limits.
// It is NOT secure and exists for local development and tests without Docker.
// Production must use RUNNER_MODE=docker.

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type LocalSandbox struct{ MemoryMb int }

type localSession struct {
	dir      string
	lang     Lang
	memoryMb int
}

func (l *LocalSandbox) Prepare(job *Job) (SandboxSession, string, bool, error) {
	dir, err := os.MkdirTemp("", "codearena-")
	if err != nil {
		return nil, "", false, err
	}
	lang := Languages[job.Language]
	if err := os.WriteFile(filepath.Join(dir, lang.File), []byte(job.Code), 0o600); err != nil {
		os.RemoveAll(dir)
		return nil, "", false, err
	}
	s := &localSession{dir: dir, lang: lang, memoryMb: l.MemoryMb}
	if len(lang.Compile) > 0 {
		ex := s.exec(lang.Compile, "", 30*time.Second, false)
		if ex.TimedOut {
			return s, "Compilation timed out", false, nil
		}
		if ex.ExitCode != 0 {
			return s, ex.Stderr + ex.Stdout, false, nil
		}
	}
	return s, "", true, nil
}

func (s *localSession) exec(cmd []string, stdin string, limit time.Duration, limitMemory bool) Exec {
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	script := `exec "$@"`
	// The JVM and V8 reserve large virtual memory, so the address-space limit is skipped for them.
	if limitMemory && cmd[0] != "java" && cmd[0] != "node" {
		script = "ulimit -v " + itoa(int64(s.memoryMb)*1024*2) + "; " + script
	}
	c := exec.CommandContext(ctx, "sh", append([]string{"-c", script, "sh"}, cmd...)...)
	c.Dir = s.dir
	c.Stdin = strings.NewReader(stdin)
	c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	c.Cancel = func() error { return syscall.Kill(-c.Process.Pid, syscall.SIGKILL) } // kill the whole group
	var stdout, stderr limitedBuffer
	stdout.max, stderr.max = 8<<20, 64<<10
	c.Stdout, c.Stderr = &stdout, &stderr
	start := time.Now()
	err := c.Run()
	ex := Exec{Stdout: stdout.String(), Stderr: stderr.String(), Elapsed: time.Since(start)}
	if ctx.Err() == context.DeadlineExceeded {
		ex.TimedOut = true
		return ex
	}
	if exitErr, ok := err.(*exec.ExitError); ok {
		ex.ExitCode = exitErr.ExitCode()
		if ex.ExitCode < 0 {
			ex.ExitCode = 137
		}
	} else if err != nil {
		ex.ExitCode = 1
		ex.Stderr += err.Error()
	}
	return ex
}

func (s *localSession) Run(input string, limit time.Duration) (Exec, error) {
	return s.exec(s.lang.Run, input, limit, true), nil
}

func (s *localSession) Close() { os.RemoveAll(s.dir) }

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
