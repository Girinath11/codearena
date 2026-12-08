// Browser copy of the X-Ray tracer harness (services/api/src/ml/tracer.ts): keep both in sync.
export const MAX_STEPS = 600;

export function tracerHarness(userCode: string) {
  // The user's code travels as a JSON string literal, so no quoting can break the harness.
  return `import sys, json, io, types
SRC = json.loads(${JSON.stringify(JSON.stringify(userCode))})
MAX = ${MAX_STEPS}
steps = []
out = io.StringIO()
class _Stop(Exception):
    pass

def _safe(v, depth=0):
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, (int, float)):
        return v if abs(v) < 2**53 else repr(v)
    if isinstance(v, str):
        return v if len(v) <= 80 else v[:77] + "..."
    if depth >= 2:
        return {"__repr__": repr(v)[:60]}
    if isinstance(v, (list, tuple)):
        items = [_safe(x, depth + 1) for x in list(v)[:40]]
        return {"__list__": items, "len": len(v), "tuple": isinstance(v, tuple)}
    if isinstance(v, (set, frozenset)):
        items = [_safe(x, depth + 1) for x in list(v)[:40]]
        return {"__set__": items, "len": len(v)}
    if isinstance(v, dict):
        pairs = [[_safe(k, depth + 1), _safe(x, depth + 1)] for k, x in list(v.items())[:30]]
        return {"__dict__": pairs, "len": len(v)}
    return {"__repr__": repr(v)[:60]}

def _locals(frame):
    res = {}
    for k, v in frame.f_locals.items():
        if k.startswith("__") or isinstance(v, (types.ModuleType, types.FunctionType, type)) or callable(v):
            continue
        res[k] = _safe(v)
    return res

def _tracer(frame, event, arg):
    if frame.f_code.co_filename != "<solution>":
        return _tracer
    if event in ("line", "return", "exception"):
        steps.append({"line": frame.f_lineno, "event": event, "func": frame.f_code.co_name,
                      "vars": _locals(frame), "out": len(out.getvalue())})
        if len(steps) >= MAX:
            raise _Stop()
    return _tracer

error = None
truncated = False
real_stdout = sys.stdout
sys.stdout = out
sys.settrace(_tracer)
try:
    exec(compile(SRC, "<solution>", "exec"), {"__name__": "__main__"})
except _Stop:
    truncated = True
except SystemExit:
    pass
except BaseException as e:
    error = type(e).__name__ + ": " + str(e)
finally:
    sys.settrace(None)
    sys.stdout = real_stdout
print(json.dumps({"steps": steps, "stdout": out.getvalue()[:20000], "error": error, "truncated": truncated}))
`;
}

