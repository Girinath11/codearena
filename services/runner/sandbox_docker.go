package main

// DockerSandbox runs every job inside a fresh, locked-down container:
//   --network none        no internet, no access to our servers
//   --read-only           root file system cannot be changed
//   --tmpfs /tmp          small writable scratch space (64 MB)
//   --memory, --cpus      hard memory and CPU limits
//   --pids-limit          stops fork bombs
//   --cap-drop ALL, no-new-privileges, user 65534 (nobody)
// A warm pool keeps containers pre-started per language so a run does not pay
// container start-up time. A container is used for ONE job and then destroyed.

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

type DockerSandbox struct {
	MemoryMb int
	PoolSize int
	pools    map[string]chan string
	mu       sync.Mutex
}

func NewDockerSandbox(memoryMb, poolSize int) *DockerSandbox {
	d := &DockerSandbox{MemoryMb: memoryMb, PoolSize: poolSize, pools: map[string]chan string{}}
	for name := range Languages {
		d.pools[name] = make(chan string, poolSize)
		for i := 0; i < poolSize; i++ {
			go d.refill(name)
		}
	}
	return d
}

func (d *DockerSandbox) startContainer(lang string) (string, error) {
	l := Languages[lang]
	pids := "64"
	if lang == "java" {
		pids = "256" // the JVM needs many threads
	}
	args := []string{"run", "-d", "--rm",
		"--network", "none",
		"--read-only",
		"--tmpfs", "/tmp:rw,exec,nosuid,size=64m,mode=1777",
		"--memory", fmt.Sprintf("%dm", d.MemoryMb), "--memory-swap", fmt.Sprintf("%dm", d.MemoryMb),
		"--cpus", "1",
		"--pids-limit", pids,
		"--cap-drop", "ALL",
		"--security-opt", "no-new-privileges",
		"--user", "65534:65534",
		"--workdir", "/tmp",
		"--label", "codearena=sandbox",
		l.Image, "sh", "-c", "mkdir -p /tmp/box && exec sleep 600"}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "docker", args...).CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("docker run: %v: %s", err, out)
	}
	return strings.TrimSpace(string(out)), nil
}

func (d *DockerSandbox) refill(lang string) {
	for attempt := 0; attempt < 5; attempt++ {
		id, err := d.startContainer(lang)
		if err == nil {
			d.pools[lang] <- id
			return
		}
		log.Printf("warm pool %s: %v", lang, err)
		time.Sleep(time.Duration(attempt+1) * time.Second)
	}
}

// take returns a warm container if one is ready, else starts one (cold start).
func (d *DockerSandbox) take(lang string) (string, bool, error) {
	select {
	case id := <-d.pools[lang]:
		go d.refill(lang)
		return id, true, nil
	default:
		id, err := d.startContainer(lang)
		return id, false, err
	}
}

type dockerSession struct {
	id   string
	lang Lang
}

func (d *DockerSandbox) Prepare(job *Job) (SandboxSession, string, bool, error) {
	id, warm, err := d.take(job.Language)
	if err != nil {
		return nil, "", false, err
	}
	metrics.add("containers_warm_total", boolToInt(warm))
	metrics.add("containers_cold_total", boolToInt(!warm))
	s := &dockerSession{id: id, lang: Languages[job.Language]}
	// Copy the code in through stdin: no host folders are ever mounted.
	if ex, err := s.exec([]string{"sh", "-c", "mkdir -p /tmp/box && cat > /tmp/box/" + s.lang.File}, job.Code, 10*time.Second); err != nil || ex.ExitCode != 0 {
		s.Close()
		return nil, "", false, fmt.Errorf("copy code: %v %s", err, ex.Stderr)
	}
	if len(s.lang.Compile) > 0 {
		ex, err := s.exec(append([]string{"sh", "-c", `cd /tmp/box && exec "$@"`, "sh"}, s.lang.Compile...), "", 30*time.Second)
		if err != nil {
			s.Close()
			return nil, "", false, err
		}
		if ex.TimedOut {
			return s, "Compilation timed out", false, nil
		}
		if ex.ExitCode != 0 {
			return s, ex.Stderr + ex.Stdout, false, nil
		}
	}
	return s, "", true, nil
}

// exec runs a command in the container. `timeout -s KILL` inside the container
// enforces the limit even if the docker client is slow; the Go context is a backstop.
func (s *dockerSession) exec(cmd []string, stdin string, limit time.Duration) (Exec, error) {
	secs := strconv.FormatFloat(limit.Seconds(), 'f', 2, 64)
	args := append([]string{"exec", "-i", "-w", "/tmp", s.id, "timeout", "-s", "KILL", secs}, cmd...)
	ctx, cancel := context.WithTimeout(context.Background(), limit+5*time.Second)
	defer cancel()
	c := exec.CommandContext(ctx, "docker", args...)
	c.Stdin = strings.NewReader(stdin)
	var stdout, stderr limitedBuffer
	stdout.max, stderr.max = 8<<20, 64<<10
	c.Stdout, c.Stderr = &stdout, &stderr
	start := time.Now()
	err := c.Run()
	ex := Exec{Stdout: stdout.String(), Stderr: stderr.String(), Elapsed: time.Since(start)}
	if exitErr, ok := err.(*exec.ExitError); ok {
		ex.ExitCode = exitErr.ExitCode()
		err = nil
	}
	// timeout(1) exits 137 after SIGKILL; if we used the whole limit, it was a timeout, not memory.
	if ex.ExitCode == 137 && ex.Elapsed >= limit-50*time.Millisecond {
		ex.TimedOut = true
	}
	if ctx.Err() == context.DeadlineExceeded {
		ex.TimedOut = true
		err = nil
	}
	return ex, err
}

func (s *dockerSession) Run(input string, limit time.Duration) (Exec, error) {
	return s.exec(append([]string{"sh", "-c", `cd /tmp/box && exec "$@"`, "sh"}, s.lang.Run...), input, limit)
}

func (s *dockerSession) Close() {
	go exec.Command("docker", "rm", "-f", s.id).Run()
}

// limitedBuffer stops collecting output after max bytes, so a program that prints
// forever cannot use up the runner's memory.
type limitedBuffer struct {
	bytes.Buffer
	max int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if room := b.max - b.Len(); room > 0 {
		if len(p) > room {
			b.Buffer.Write(p[:room])
		} else {
			b.Buffer.Write(p)
		}
	}
	return len(p), nil
}

func boolToInt(b bool) int64 {
	if b {
		return 1
	}
	return 0
}
