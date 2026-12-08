// Copies the Pyodide runtime (Python compiled to WebAssembly) into public/ so the
// site serves it itself. Runs automatically before dev and build.
import { cpSync, mkdirSync, existsSync } from "node:fs";
const src = "node_modules/pyodide";
const dst = "public/pyodide";
mkdirSync(dst, { recursive: true });
for (const f of ["pyodide.js", "pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) {
  if (existsSync(`${src}/${f}`)) cpSync(`${src}/${f}`, `${dst}/${f}`);
}
console.log("Pyodide copied to public/pyodide");
