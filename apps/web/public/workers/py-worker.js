// Runs Python in the browser with Pyodide (CPython compiled to WebAssembly).
// The page sends {id, code, stdin}; the worker replies {id, stdout, stderr, ok, ms}.
// It runs in a (module) Web Worker: separate from the page, so a stuck program can be
// killed by terminating the worker, and it cannot touch the page or the user's data.
import { loadPyodide } from "/pyodide/pyodide.mjs";

const ready = loadPyodide({ indexURL: "/pyodide/" }).then((py) => {
  py.runPython(`
import sys, io, time, traceback

def __codearena_run(src, stdin):
    out, err = io.StringIO(), io.StringIO()
    old = sys.stdin, sys.stdout, sys.stderr
    sys.stdin, sys.stdout, sys.stderr = io.StringIO(stdin), out, err
    ok = True
    t0 = time.perf_counter()
    try:
        exec(compile(src, "main.py", "exec"), {"__name__": "__main__"})
    except SystemExit:
        pass
    except BaseException:
        ok = False
        traceback.print_exc()
    finally:
        ms = (time.perf_counter() - t0) * 1000
        sys.stdin, sys.stdout, sys.stderr = old
    return out.getvalue()[:8000000], err.getvalue()[-20000:], ok, ms
`);
  self.postMessage({ type: "ready" });
  return py;
}).catch((e) => self.postMessage({ type: "load-error", error: String(e) }));

self.onmessage = async (e) => {
  const { id, code, stdin } = e.data;
  const py = await ready;
  try {
    const fn = py.globals.get("__codearena_run");
    const r = fn(code, stdin);
    const [stdout, stderr, ok, ms] = r.toJs();
    r.destroy();
    fn.destroy();
    self.postMessage({ id, stdout, stderr, ok, ms });
  } catch (err) {
    self.postMessage({ id, stdout: "", stderr: String(err), ok: false, ms: 0 });
  }
};
