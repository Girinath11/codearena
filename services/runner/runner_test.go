package main

import (
	"bufio"
	"strings"
	"testing"
)

func TestNormalize(t *testing.T) {
	if normalize("1 2  \r\n3\n\n") != "1 2\n3" {
		t.Fatal("normalize should drop trailing spaces, CRs and blank lines")
	}
}

func TestRespParsing(t *testing.T) {
	in := "*2\r\n$14\r\ncodearena:jobs\r\n$5\r\nhello\r\n"
	v, err := readReply(bufio.NewReader(strings.NewReader(in)))
	if err != nil {
		t.Fatal(err)
	}
	arr := v.([]any)
	if arr[1].(string) != "hello" {
		t.Fatalf("got %v", arr)
	}
	if _, err := readReply(bufio.NewReader(strings.NewReader("*-1\r\n"))); err != ErrNil {
		t.Fatal("null array should be ErrNil")
	}
	if _, err := readReply(bufio.NewReader(strings.NewReader("-ERR bad\r\n"))); err == nil {
		t.Fatal("error reply should return an error")
	}
}

func job(lang, code string, tests ...Test) *Job {
	return &Job{ID: "t", Language: lang, Code: code, Tests: tests, TimeLimitMs: 2000, MemoryMb: 256}
}

func TestLocalJudge(t *testing.T) {
	sb := &LocalSandbox{MemoryMb: 256}
	add := Test{Input: "2 3\n", Expected: "5"}

	cases := []struct {
		name, lang, code, want string
	}{
		{"python ok", "python", "a,b=map(int,input().split())\nprint(a+b)", "accepted"},
		{"python wrong", "python", "print(0)", "wrong_answer"},
		{"python crash", "python", "raise Exception('boom')", "runtime_error"},
		{"python loop", "python", "while True: pass", "time_limit"},
		{"js ok", "javascript", "const [a,b]=require('fs').readFileSync(0,'utf8').trim().split(' ').map(Number);console.log(a+b)", "accepted"},
		{"cpp ok", "cpp", "#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}", "accepted"},
		{"cpp compile error", "cpp", "int main(){ return x; }", "compile_error"},
		{"java ok", "java", "import java.util.*;public class Main{public static void main(String[] a){Scanner s=new Scanner(System.in);System.out.println(s.nextInt()+s.nextInt());}}", "accepted"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			j := job(c.lang, c.code, add)
			// The JVM and Node start slowly on shared CI machines; give them room.
			if c.lang == "java" || c.lang == "javascript" {
				j.TimeLimitMs = 6000
			}
			r := Judge(sb, j)
			if r.Status != c.want {
				t.Fatalf("want %s, got %s (%+v)", c.want, r.Status, r)
			}
		})
	}
}

func TestProfileMode(t *testing.T) {
	sb := &LocalSandbox{MemoryMb: 256}
	j := job("python", "import sys\nn=int(sys.stdin.read())\ns=0\nfor i in range(n): s+=i\nprint(s)",
		Test{Input: "1000", Size: 1000}, Test{Input: "2000", Size: 2000})
	j.Mode = "profile"
	r := Judge(sb, j)
	if r.Status != "ok" || len(r.Results) != 2 || r.Results[1].Size != 2000 {
		t.Fatalf("profile run failed: %+v", r)
	}
}

func TestTraceModeReturnsFullOutput(t *testing.T) {
	sb := &LocalSandbox{MemoryMb: 256}
	j := job("python", "print('x'*5000)", Test{Input: ""})
	j.Mode = "trace"
	r := Judge(sb, j)
	if r.Status != "ok" || len(r.Results[0].Stdout) < 5000 {
		t.Fatalf("trace mode should keep full stdout: %s len=%d", r.Status, len(r.Results[0].Stdout))
	}
}
