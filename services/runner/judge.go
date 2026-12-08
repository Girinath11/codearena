package main

import (
	"strings"
	"time"
)

// Job is what the API pushes onto the Redis queue.
type Job struct {
	ID          string `json:"id"`
	Mode        string `json:"mode"` // "judge" (default), "profile" (timing only) or "trace" (return full output)
	Language    string `json:"language"`
	Code        string `json:"code"`
	Tests       []Test `json:"tests"`
	TimeLimitMs int    `json:"timeLimitMs"`
	MemoryMb    int    `json:"memoryMb"`
}

type Test struct {
	Input    string `json:"input"`
	Expected string `json:"expected"`
	Size     int    `json:"size,omitempty"` // input size n, used in profile mode
}

type TestResult struct {
	Index  int    `json:"index"`
	Status string `json:"status"`
	Stdout string `json:"stdout,omitempty"`
	Stderr string `json:"stderr,omitempty"`
	TimeMs int64  `json:"timeMs"`
	Size   int    `json:"size,omitempty"`
}

type Result struct {
	ID            string       `json:"id"`
	Mode          string       `json:"mode"`
	Status        string       `json:"status"`
	Passed        int          `json:"passed"`
	Total         int          `json:"total"`
	RuntimeMs     int64        `json:"runtimeMs"`
	CompileOutput string       `json:"compileOutput,omitempty"`
	Results       []TestResult `json:"results"`
}

// Exec is the output of running one program once.
type Exec struct {
	Stdout   string
	Stderr   string
	ExitCode int
	Elapsed  time.Duration
	TimedOut bool
}

// Sandbox runs code. DockerSandbox is the secure one; LocalSandbox is for development only.
type Sandbox interface {
	// Prepare writes the code and compiles it. It returns compile output and ok=false on compile error.
	Prepare(job *Job) (session SandboxSession, compileOut string, ok bool, err error)
}

type SandboxSession interface {
	Run(input string, limit time.Duration) (Exec, error)
	Close()
}

// Lang describes how to build and run each language inside /tmp/box.
type Lang struct {
	File    string
	Compile []string // empty = interpreted
	Run     []string
	Image   string
}

var Languages = map[string]Lang{
	"python":     {File: "main.py", Run: []string{"python3", "main.py"}, Image: "codearena-python"},
	"javascript": {File: "main.js", Run: []string{"node", "--max-old-space-size=200", "main.js"}, Image: "codearena-javascript"},
	"cpp":        {File: "main.cpp", Compile: []string{"g++", "-O2", "-std=c++17", "-o", "main", "main.cpp"}, Run: []string{"./main"}, Image: "codearena-cpp"},
	"java":       {File: "Main.java", Compile: []string{"javac", "-J-Xmx256m", "Main.java"}, Run: []string{"java", "-Xmx200m", "-Xss64m", "-XX:+UseSerialGC", "Main"}, Image: "codearena-java"},
}

const maxShownOutput = 2000

// normalize makes comparison forgiving about trailing spaces and blank lines at the end,
// the same way most online judges do.
func normalize(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimRight(l, " \t")
	}
	return strings.TrimRight(strings.Join(lines, "\n"), "\n")
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "\n…(truncated)"
}

// Judge runs every test and builds the verdict.
func Judge(sb Sandbox, job *Job) Result {
	res := Result{ID: job.ID, Mode: job.Mode, Total: len(job.Tests), Results: []TestResult{}}
	if res.Mode == "" {
		res.Mode = "judge"
	}
	if _, ok := Languages[job.Language]; !ok {
		res.Status = "internal_error"
		res.CompileOutput = "unsupported language"
		return res
	}
	session, compileOut, ok, err := sb.Prepare(job)
	if err != nil {
		res.Status = "internal_error"
		res.CompileOutput = truncate(err.Error(), maxShownOutput)
		return res
	}
	defer session.Close()
	if !ok {
		res.Status = "compile_error"
		res.CompileOutput = truncate(compileOut, 8000)
		return res
	}

	limit := time.Duration(job.TimeLimitMs) * time.Millisecond
	if limit <= 0 {
		limit = 2 * time.Second
	}
	res.Status = "accepted"
	for i, t := range job.Tests {
		ex, err := session.Run(t.Input, limit)
		tr := TestResult{Index: i, TimeMs: ex.Elapsed.Milliseconds(), Size: t.Size}
		switch {
		case err != nil:
			tr.Status = "internal_error"
			tr.Stderr = truncate(err.Error(), maxShownOutput)
		case ex.TimedOut:
			tr.Status = "time_limit"
		case ex.ExitCode != 0:
			tr.Status = "runtime_error"
			tr.Stderr = truncate(ex.Stderr, maxShownOutput)
			if ex.ExitCode == 137 {
				tr.Stderr = "Process killed (memory limit exceeded?)\n" + tr.Stderr
			}
		case job.Mode == "profile" || job.Mode == "trace":
			tr.Status = "ok"
		case normalize(ex.Stdout) == normalize(t.Expected):
			tr.Status = "passed"
		default:
			tr.Status = "wrong_answer"
		}
		if job.Mode == "trace" {
			tr.Stdout = truncate(ex.Stdout, 1<<20) // step-by-step trace for the visualiser
			tr.Stderr = truncate(ex.Stderr, maxShownOutput)
		} else if tr.Status != "passed" && tr.Status != "ok" {
			tr.Stdout = truncate(ex.Stdout, maxShownOutput)
		}
		if tr.Status == "passed" || tr.Status == "ok" {
			res.Passed++
		} else if res.Status == "accepted" {
			res.Status = tr.Status // first failure decides the verdict
		}
		if tr.TimeMs > res.RuntimeMs {
			res.RuntimeMs = tr.TimeMs
		}
		res.Results = append(res.Results, tr)
		// After a timeout, stop: more slow tests would only waste worker time.
		if tr.Status == "time_limit" || tr.Status == "internal_error" {
			for j := i + 1; j < len(job.Tests); j++ {
				res.Results = append(res.Results, TestResult{Index: j, Status: "skipped", Size: job.Tests[j].Size})
			}
			break
		}
	}
	if (job.Mode == "profile" || job.Mode == "trace") && res.Status == "accepted" {
		res.Status = "ok"
	}
	return res
}
