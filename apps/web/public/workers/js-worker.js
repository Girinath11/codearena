// Runs JavaScript solutions in a Web Worker, with the small part of Node.js that
// interview code uses: require("fs").readFileSync(0) for input, console.log and
// process.stdout.write for output. No network or page access is given to the code.
function fmt(x) {
  if (typeof x === "string") return x;
  if (typeof x === "number" || typeof x === "boolean" || x == null) return String(x);
  try { return JSON.stringify(x); } catch { return String(x); }
}

self.onmessage = (e) => {
  const { id, code, stdin } = e.data;
  let out = "";
  let err = "";
  const fsShim = { readFileSync: () => stdin };
  const lines = stdin.split("\n");
  let li = 0;
  const require = (m) => {
    if (m === "fs") return fsShim;
    if (m === "readline") {
      return {
        createInterface: () => ({
          on(ev, cb) {
            if (ev === "line") { while (li < lines.length) cb(lines[li++]); }
            if (ev === "close") cb();
            return this;
          },
          close() {},
          [Symbol.asyncIterator]: async function* () { while (li < lines.length) yield lines[li++]; },
        }),
      };
    }
    throw new Error("Module not available here: " + m);
  };
  const con = {
    log: (...a) => { out += a.map(fmt).join(" ") + "\n"; },
    error: (...a) => { err += a.map(fmt).join(" ") + "\n"; },
    warn: (...a) => { err += a.map(fmt).join(" ") + "\n"; },
    info: (...a) => { out += a.map(fmt).join(" ") + "\n"; },
  };
  const proc = {
    stdout: { write: (s) => { out += String(s); return true; } },
    stderr: { write: (s) => { err += String(s); return true; } },
    argv: ["node", "main.js"], env: {},
    exit: (c) => { throw { __exit: c ?? 0 }; },
  };
  const module = { exports: {} };
  let ok = true;
  const t0 = performance.now();
  try {
    new Function("require", "console", "process", "module", "exports", "self", "postMessage", "fetch", "importScripts", "XMLHttpRequest", code)(
      require, con, proc, module, module.exports, undefined, undefined, undefined, undefined, undefined,
    );
  } catch (x) {
    if (!x || x.__exit === undefined) { ok = false; err += (x && x.stack) || String(x); }
    else if (x.__exit !== 0) ok = false;
  }
  const ms = performance.now() - t0;
  self.postMessage({ id, stdout: out.slice(0, 8000000), stderr: err.slice(-20000), ok, ms });
};
self.postMessage({ type: "ready" });
