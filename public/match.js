// Does a notice apply to this student? Shared by the page and the tests.
export function fit(notice, p) {
  const { departments, years, minCgpa } = notice.eligibility;
  const reasons = [], unknown = [];
  let ok = true;
  if (departments.length) {
    const yes = departments.some((d) => d.toUpperCase() === p.department);
    reasons.push(yes ? p.department : `for ${departments.join(", ")}`);
    ok &&= yes;
  }
  if (years.length) {
    const yes = years.includes(+p.year);
    reasons.push(yes ? `year ${p.year}` : `for year ${years.join(", ")}`);
    ok &&= yes;
  }
  if (minCgpa !== null) {
    if (p.cgpa === "" || p.cgpa == null) unknown.push(`needs CGPA ${minCgpa}`);
    else {
      const yes = +p.cgpa >= minCgpa;
      reasons.push(yes ? `CGPA ${minCgpa} or above` : `needs CGPA ${minCgpa}`);
      ok &&= yes;
    }
  }
  return { ok, reasons, unknown };
}

export function dueAt(n) { return n.deadline ? new Date(`${n.deadline}T${n.time || "23:59"}:00`) : null; }

export function daysLeft(deadline, now = new Date()) {
  const [y, m, d] = deadline.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
}

const esc = (s) => s.replace(/[\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
export function calendar(n, now = new Date()) {
  const stamp = (d) => `${d.getFullYear()}${[d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, "0")).join("")}T${[d.getHours(), d.getMinutes()].map((x) => String(x).padStart(2, "0")).join("")}00`;
  const due = dueAt(n);
  const alarm = (t) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(n.title)}`, `TRIGGER:${t}`, "END:VALARM"];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Notice Radar//EN", "BEGIN:VEVENT", `UID:${n.id}@notice-radar`, `SEQUENCE:${n.rev}`,
    `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d+/g, "")}`, `DTSTART:${stamp(new Date(due - 30 * 60e3))}`, `DTEND:${stamp(due)}`,
    `SUMMARY:${esc("Due: " + n.title)}`, `DESCRIPTION:${esc([n.documents.length ? "Bring: " + n.documents.join(", ") : "", n.link].filter(Boolean).join("\n"))}`,
    ...alarm("-P3D"), ...alarm("-P1D"), ...alarm("-PT3H"), "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
}
