package main

// Sandbox security tests against real Docker containers.
// Run with: DOCKER_TEST=1 go test -run Docker -v
// They need the codearena-* images (see runner-images/).

import (
	"os"
	"testing"
)

func TestDockerSandbox(t *testing.T) {
	if os.Getenv("DOCKER_TEST") != "1" {
		t.Skip("set DOCKER_TEST=1 to run Docker sandbox tests")
	}
	sb := NewDockerSandbox(256, 1)
	add := Test{Input: "2 3\n", Expected: "5"}
	cases := []struct {
		name, lang, code, want string
		limitMs           int
	}{
		{"python ok", "python", "a,b=map(int,input().split())\nprint(a+b)", "accepted", 2000},
		{"javascript ok", "javascript", "const [a,b]=require('fs').readFileSync(0,'utf8').trim().split(' ').map(Number);console.log(a+b)", "accepted", 2000},
		{"cpp ok", "cpp", "#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}", "accepted", 2000},
		{"java ok", "java", "import java.util.*;public class Main{public static void main(String[] a){Scanner s=new Scanner(System.in);System.out.println(s.nextInt()+s.nextInt());}}", "accepted", 5000},
		{"infinite loop is killed", "python", "while True: pass", "time_limit", 1000},
		// Security: each of these must FAIL inside the sandbox.
		{"no network", "python", "import urllib.request\nurllib.request.urlopen('http://1.1.1.1', timeout=2)\nprint(5)", "runtime_error", 3000},
		{"root fs is read-only", "python", "open('/etc/hacked','w').write('x')\nprint(5)", "runtime_error", 2000},
		{"memory bomb is killed", "python", "x=bytearray(1024*1024*1024)\nprint(5)", "runtime_error", 3000},
		{"fork bomb is contained", "python", "import os\nwhile True:\n    os.fork()", "", 2000},
		{"runs as nobody", "python", "import os\nprint(5 if os.getuid()==65534 else 0)", "accepted", 2000},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			j := job(c.lang, c.code, add)
			j.TimeLimitMs = c.limitMs
			r := Judge(sb, j)
			if c.want == "" {
				if r.Status == "accepted" {
					t.Fatalf("fork bomb should not pass: %+v", r)
				}
				t.Logf("fork bomb ended with %s", r.Status)
				return
			}
			if r.Status != c.want {
				t.Fatalf("want %s, got %s (%+v)", c.want, r.Status, r)
			}
		})
	}
}
