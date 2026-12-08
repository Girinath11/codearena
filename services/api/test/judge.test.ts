import { describe, it, expect } from "vitest";
import { judgeReported } from "../src/lib/judge.js";

describe("browser judging", () => {
  it("accepts matching output, ignoring trailing spaces", () => {
    const r = judgeReported("s", ["0 1", "1 2"], [
      { index: 0, status: "ok", stdout: "0 1  \n", timeMs: 5 },
      { index: 1, status: "ok", stdout: "1 2", timeMs: 7 },
    ]);
    expect(r.status).toBe("accepted");
    expect(r.passed).toBe(2);
  });
  it("first failure decides the verdict and hides nothing it should not", () => {
    const r = judgeReported("s", ["5", "6", "7"], [
      { index: 0, status: "ok", stdout: "5", timeMs: 1 },
      { index: 1, status: "ok", stdout: "9", timeMs: 1 },
      { index: 2, status: "runtime_error", stderr: "boom", timeMs: 1 },
    ]);
    expect(r.status).toBe("wrong_answer");
    expect(r.passed).toBe(1);
  });
  it("skips the rest after a timeout, and a missing report is not a pass", () => {
    const r = judgeReported("s", ["1", "2", "3"], [{ index: 0, status: "time_limit", timeMs: 5000 }]);
    expect(r.status).toBe("time_limit");
    expect(r.results.map((x) => x.status)).toEqual(["time_limit", "skipped", "skipped"]);
    expect(judgeReported("s", ["1"], []).passed).toBe(0);
  });
});
