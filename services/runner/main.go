package main

// CodeArena runner: a pool of workers that pop jobs from Redis, run them in a
// sandbox and publish the results back. Scale out by running more runner
// processes or raising WORKERS: jobs are shared through the queue.

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const (
	jobQueue      = "codearena:jobs"
	resultChannel = "codearena:results"
)

// ---- tiny Prometheus-style metrics, no libraries ----

type Metrics struct {
	mu       sync.Mutex
	counters map[string]int64
	runMs    []int64 // recent run durations for percentiles
}

var metrics = &Metrics{counters: map[string]int64{}}

func (m *Metrics) add(name string, v int64) {
	m.mu.Lock()
	m.counters[name] += v
	m.mu.Unlock()
}

func (m *Metrics) observe(ms int64) {
	m.mu.Lock()
	m.runMs = append(m.runMs, ms)
	if len(m.runMs) > 2000 {
		m.runMs = m.runMs[len(m.runMs)-2000:]
	}
	m.mu.Unlock()
}

func (m *Metrics) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	m.mu.Lock()
	defer m.mu.Unlock()
	names := make([]string, 0, len(m.counters))
	for k := range m.counters {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		fmt.Fprintf(w, "codearena_runner_%s %d\n", k, m.counters[k])
	}
	if len(m.runMs) > 0 {
		s := append([]int64(nil), m.runMs...)
		sort.Slice(s, func(i, j int) bool { return s[i] < s[j] })
		for _, q := range []float64{0.5, 0.95, 0.99} {
			fmt.Fprintf(w, "codearena_runner_job_ms{quantile=\"%.2f\"} %d\n", q, s[int(q*float64(len(s)-1))])
		}
	}
}

// ---- worker ----

func worker(id int, addr string, sb Sandbox, stop <-chan struct{}) {
	var c *RespClient
	for {
		select {
		case <-stop:
			return
		default:
		}
		if c == nil {
			var err error
			if c, err = DialRedis(addr); err != nil {
				log.Printf("worker %d: redis: %v", id, err)
				time.Sleep(2 * time.Second)
				continue
			}
		}
		raw, err := c.BRPop(jobQueue, 5*time.Second)
		if err == ErrNil {
			continue
		}
		if err != nil {
			log.Printf("worker %d: brpop: %v", id, err)
			c.Close()
			c = nil
			continue
		}
		res := handle(raw, sb)
		out, _ := json.Marshal(res)
		if err := c.Publish(resultChannel, string(out)); err != nil {
			log.Printf("worker %d: publish: %v", id, err)
			c.Close()
			c = nil
		}
	}
}

func handle(raw string, sb Sandbox) (res Result) {
	start := time.Now()
	var job Job
	if err := json.Unmarshal([]byte(raw), &job); err != nil {
		metrics.add("jobs_invalid_total", 1)
		return Result{Status: "internal_error", CompileOutput: "invalid job"}
	}
	defer func() {
		if r := recover(); r != nil { // one bad job must never kill the worker
			log.Printf("job %s panicked: %v", job.ID, r)
			res = Result{ID: job.ID, Mode: job.Mode, Status: "internal_error", Total: len(job.Tests)}
		}
		ms := time.Since(start).Milliseconds()
		metrics.observe(ms)
		metrics.add("jobs_total", 1)
		metrics.add("jobs_"+res.Status+"_total", 1)
		log.Printf("job %s %s %s %d/%d in %dms", job.ID, job.Language, res.Status, res.Passed, res.Total, ms)
	}()
	return Judge(sb, &job)
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	redisAddr := strings.TrimPrefix(env("REDIS_ADDR", "localhost:6379"), "redis://")
	workers, _ := strconv.Atoi(env("WORKERS", "4"))
	memMb, _ := strconv.Atoi(env("MEMORY_MB", "256"))
	pool, _ := strconv.Atoi(env("WARM_POOL", "2"))
	mode := env("RUNNER_MODE", "docker")

	var sb Sandbox
	if mode == "local" {
		log.Println("WARNING: RUNNER_MODE=local runs code without isolation. Use only for development.")
		sb = &LocalSandbox{MemoryMb: memMb}
	} else {
		sb = NewDockerSandbox(memMb, pool)
	}

	http.Handle("/metrics", metrics)
	http.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	go func() { log.Println(http.ListenAndServe(env("METRICS_ADDR", ":9100"), nil)) }()

	stop := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(i int) { defer wg.Done(); worker(i, redisAddr, sb, stop) }(i)
	}
	log.Printf("runner started: mode=%s workers=%d redis=%s", mode, workers, redisAddr)

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	log.Println("shutting down, finishing current jobs…")
	close(stop)
	wg.Wait()
}
