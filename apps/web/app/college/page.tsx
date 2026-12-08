"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useRequireAuth } from "../../lib/auth";

type Student = {
  id: string; name: string; email: string; interviews: number; avg_overall: number | null; last_interview: string | null;
  readiness: { readiness: number; level: string; confidence: string } | null;
};

export default function College() {
  const { user } = useRequireAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (user) api("/college/readiness").then((d) => setStudents(d.students)).catch((e) => setError(e.message));
  }, [user]);

  function exportCsv() {
    const rows = [["Name", "Email", "Interviews", "Average score", "Readiness %", "Level"],
      ...students.map((s) => [s.name, s.email, s.interviews, s.avg_overall ?? "", s.readiness?.readiness ?? "", s.readiness?.level ?? ""])];
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "readiness.csv";
    a.click();
  }

  if (!user) return null;
  return (
    <main className="container">
      <div className="row"><h1 style={{ flex: 1 }}>Placement readiness</h1><button className="btn" onClick={exportCsv}>Export CSV</button></div>
      <p className="muted">Readiness comes from an Item Response Theory model learned from every interview: the chance of clearing a typical medium interview problem.</p>
      {error && <div className="error">{error}</div>}
      <div className="card" style={{ padding: 0 }}>
        <table className="table">
          <thead><tr><th>Student</th><th>Interviews</th><th>Average</th><th>Readiness</th><th>Confidence</th></tr></thead>
          <tbody>
            {students.map((s) => (
              <tr key={s.id}>
                <td>{s.name}<div className="muted" style={{ fontSize: 12 }}>{s.email}</div></td>
                <td>{s.interviews}</td>
                <td>{s.avg_overall ?? "–"}</td>
                <td>{s.readiness ? <><strong>{s.readiness.readiness}%</strong> <span className="muted">{s.readiness.level}</span></> : "–"}</td>
                <td className="muted">{s.readiness?.confidence ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
