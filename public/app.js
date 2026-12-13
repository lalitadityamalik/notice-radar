import { calendar, daysLeft, dueAt, fit } from "./match.js";

const $ = (s, el = document) => el.querySelector(s);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
let profile = load("profile", null), done = load("done", []), notices = [], revs = null, needsCode = false, painted = "";

// Builds elements with textContent, so notice text can never run as HTML.
function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.flat().filter((k) => k !== null && k !== false && k !== undefined && k !== ""));
  return el;
}
const fmt = (iso, opts = { day: "numeric", month: "short" }) => iso ? new Date(iso + "T00:00").toLocaleDateString("en-IN", opts) : "no date";
const clock = (t) => t ? new Date(`2000-01-01T${t}`).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "";
const list = (a) => a.length ? a.join(", ") : "none";
const who = (e) => [e.departments.length ? e.departments.join(", ") : "All branches", e.years.length ? "year " + e.years.join(", ") : "all years", e.minCgpa !== null ? `CGPA ${e.minCgpa}+` : ""].filter(Boolean).join(" · ");
const show = { deadline: fmt, time: (t) => clock(t) || "no time", documents: list, link: (l) => l || "none", eligibility: who };
const NAMES = { deadline: "Deadline", time: "Time", documents: "Documents", link: "Link", eligibility: "Who can apply" };
const changeLine = (c) => h("div", {}, `${NAMES[c.field]}: `, h("s", {}, show[c.field](c.from)), " → ", show[c.field](c.to));

function card(n, { muted } = {}) {
  const left = n.deadline ? daysLeft(n.deadline) : null;
  const past = n.deadline && dueAt(n) < new Date();
  const f = fit(n, profile), isDone = done.includes(n.id);
  const leftText = past ? "Closed" : left === 0 ? "Today" : left === 1 ? "Tomorrow" : `${left} days left`;
  const lastChange = [...n.versions].reverse().find((v) => v.kind === "change");
  // Only mention a mismatch until the office posts again.
  const conflictAt = n.versions.findLastIndex((v) => v.kind === "conflict");
  const conflict = conflictAt > n.versions.findLastIndex((v) => v.office) ? n.versions[conflictAt] : null;
  const used = (v) => v.kind !== "older" && v.kind !== "conflict";
  const latest = n.versions.findLast((v) => used(v) && v.quote) || n.versions.at(-1);
  const fileAt = n.versions.findLastIndex((v) => v.hasFile && used(v));
  const el = h("article", { className: (muted ? "muted " : "") + (!past && !isDone && left !== null && left <= 2 ? "urgent" : "") },
    h("div", { className: "when" }, n.deadline
      ? [h("div", { className: "day" }, String(+n.deadline.slice(8))), h("div", {}, fmt(n.deadline, { month: "short" })), h("div", { className: "left" }, leftText), n.time && h("small", {}, clock(n.time))]
      : h("div", { className: "left" }, "No deadline stated")),
    h("div", {},
      h("h3", {}, n.title),
      h("p", { className: "soft" }, f.ok ? (f.reasons.length ? `For you: ${f.reasons.join(", ")}` : "Open to everyone") : `Not for you: ${f.reasons.filter((r) => /^(for|needs)/.test(r)).join(", ")}`, f.unknown.length ? ` (${f.unknown.join(", ")}. Add yours to check.)` : ""),
      n.confirmed ? h("p", { className: "trust ok" }, "✓ Confirmed by the college office")
        : n.signs?.length ? h("div", { className: "trust bad" }, h("b", {}, "Possible fake. Check with the college before you act."), h("ul", {}, n.signs.map((s) => h("li", {}, s))))
        : h("p", { className: "trust soft" }, "Not confirmed by the college office"),
      conflict && h("div", { className: "trust bad" }, h("b", {}, "Another copy doesn't match this notice. Don't rely on that copy."), conflict.changes.map((c) => h("div", {}, `${NAMES[c.field]} on the other copy: ${show[c.field](c.to)}`))),
      lastChange && h("div", { className: "moved" }, lastChange.changes.map(changeLine)),
      n.documents.length > 0 && h("p", {}, h("b", {}, "Bring: "), n.documents.join(", ")),
      h("div", { className: "actions" },
        f.ok && !past && h("button", { type: "button", onclick: () => { done = isDone ? done.filter((x) => x !== n.id) : [...done, n.id]; save("done", done); render(true); } }, isDone ? "Mark not done" : "Mark done"),
        n.deadline && !past && !isDone && h("button", { type: "button", onclick: () => download(n) }, "Add to calendar"),
        /^https?:/i.test(n.link) && h("a", { href: n.link, target: "_blank", rel: "noopener noreferrer" }, `Open ${new URL(n.link).hostname}`)),
      h("details", {}, h("summary", {}, "Where this came from"),
        latest.quote && h("blockquote", {}, latest.quote),
        fileAt >= 0 && h("a", { href: `/api/notices/${n.id}/file/${fileAt}`, target: "_blank" }, "See the original"),
        h("ol", {}, n.versions.map((v) => h("li", {}, `${new Date(v.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}: ${{ new: "first posted", change: "updated", duplicate: "posted again, nothing changed", older: "older copy posted, ignored", conflict: "copy that doesn't match, not applied" }[v.kind]}${v.office ? " by the college office" : ""}`))))));
  return el;
}

function download(n) {
  const url = URL.createObjectURL(new Blob([calendar(n)], { type: "text/calendar" }));
  h("a", { href: url, download: "deadline.ics" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function render(force) {
  if (!profile) return;
  $("#profile-btn").textContent = `${profile.department}, year ${profile.year}${profile.cgpa ? `, CGPA ${profile.cgpa}` : ""}`;
  // Skip unchanged polls so open details and keyboard focus survive.
  const key = JSON.stringify([notices.map((n) => [n.id, n.rev]), new Date().toISOString().slice(0, 16)]);
  if (!force && key === painted) return;
  const open = new Set([...document.querySelectorAll("details[open]")].map((d) => d.dataset.id));
  painted = key;
  const now = new Date(), g = { soon: [], later: [], none: [], done: [], other: [], past: [] };
  for (const n of [...notices].sort((a, b) => (a.deadline ? +dueAt(a) : Infinity) - (b.deadline ? +dueAt(b) : Infinity) || 0)) {
    const key = n.deadline && dueAt(n) < now ? "past" : !fit(n, profile).ok ? "other" : done.includes(n.id) ? "done" : !n.deadline ? "none" : daysLeft(n.deadline) <= 7 ? "soon" : "later";
    g[key].push(n);
  }
  const block = (title, items, opts) => items.length > 0 && h("section", {}, h("h2", {}, `${title} (${items.length})`), items.map((n) => {
    const el = card(n, opts), d = $("details", el);
    d.dataset.id = n.id; d.open = open.has(n.id);
    return el;
  }));
  const sections = [block("Due within a week", g.soon), block("Later", g.later), block("No deadline", g.none), block("Done", g.done, { muted: true }), block("Not for you", g.other, { muted: true }), block("Closed", g.past, { muted: true })].filter(Boolean);
  $("#list").replaceChildren(...(sections.length ? sections : [h("div", { className: "empty" }, h("h2", {}, "No notices yet"), h("p", {}, "Add a photo, PDF or forwarded message to start the list."))]));
}

let toastTimer;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 7000); }

async function refresh() {
  try {
    const r = await fetch("/api/notices");
    if (!r.ok) throw new Error();
    const data = await r.json();
    notices = data.notices; needsCode = data.needsCode;
    $("#offline").hidden = true;
    for (const el of document.querySelectorAll(".code")) el.hidden = !needsCode;
    if (revs && profile) for (const n of notices) {
      const v = n.versions.at(-1);
      if (!fit(n, profile).ok || revs.get(n.id) === n.rev) continue;
      if (!revs.has(n.id)) toast(`New: ${n.title}`);
      else if (v.kind === "conflict") toast(`${n.title}: a copy that doesn't match was posted`);
      else if (v.kind === "change") { const c = v.changes[0]; toast(`${n.title}: ${NAMES[c.field].toLowerCase()} is now ${show[c.field](c.to)}`); }
    }
    revs = new Map(notices.map((n) => [n.id, n.rev]));
    render();
  } catch { $("#offline").hidden = false; }
}

// Profile
const pf = $("#profile form");
function openProfile() { for (const k of ["department", "year", "cgpa"]) pf.elements[k].value = profile?.[k] ?? ""; $("#profile").showModal(); }
$("#profile-btn").onclick = openProfile;
$("#profile").addEventListener("cancel", (e) => { if (!profile) e.preventDefault(); });
pf.onsubmit = () => { profile = Object.fromEntries(new FormData(pf)); save("profile", profile); render(true); };

// Add a notice
let file = null, result = null;
const add = $("#add"), readForm = $("#read-form"), review = $("#review-form");
const step = (two) => { readForm.hidden = two; review.hidden = !two; };
const error = (form, msg = "") => { $(".error", form).textContent = msg; };
function setFile(f) { file = f || null; $("#drop-label").textContent = file ? file.name : "Choose a photo or PDF, or drop it here"; }
$("#add-btn").onclick = () => { readForm.reset(); setFile(null); error(readForm); step(false); $(".code-input").value = sessionStorage.getItem("code") || ""; add.showModal(); };
for (const b of document.querySelectorAll("[data-close]")) b.onclick = () => add.close();
$("#back").onclick = () => step(false);
$("#file").onchange = (e) => setFile(e.target.files[0]);
const drop = $("#drop");
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); setFile(e.dataTransfer.files[0]); };

async function encode(f) {
  let blob = f;
  if (f.type !== "application/pdf") {
    // Phone photos are large; shrink to a size that still reads well.
    const bmp = await createImageBitmap(f).catch(() => { throw new Error("That image can't be opened here. Try a JPG or PNG."); });
    const k = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
    const c = h("canvas", { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
    blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.88));
  }
  if (blob.size > 4 * 1024 * 1024) throw new Error("That file is over 4 MB.");
  const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.onerror = no; r.readAsDataURL(blob); });
  return { type: blob.type, data };
}
async function send(url, body) {
  const code = $(".code-input").value;
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(code && { "x-upload-code": code }) }, body: JSON.stringify(body) })
    .catch(() => { throw new Error("Can't reach the server. Check your connection and try again."); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Something went wrong. Try again.");
  if (code) sessionStorage.setItem("code", code);
  return data;
}
async function busy(form, btn, label, fn) {
  const was = btn.textContent;
  error(form); btn.disabled = true; btn.textContent = label;
  try { await fn(); } catch (e) { error(form, e.message); } finally { btn.disabled = false; btn.textContent = was; }
}

readForm.onsubmit = (e) => { e.preventDefault(); busy(readForm, $("#read"), "Reading…", async () => {
  const text = $("#text").value.trim();
  if (!file && !text) throw new Error("Add a photo, a PDF, or paste the notice text.");
  const payload = file ? { file: await encode(file) } : { text };
  result = { ...(await send("/api/extract", payload)), file: payload.file };
  const d = result.draft, f = review.elements;
  f.title.value = d.title; f.deadline.value = d.deadline || ""; f.time.value = d.time || "";
  f.departments.value = d.eligibility.departments.join(", "); f.years.value = d.eligibility.years.join(", "); f.minCgpa.value = d.eligibility.minCgpa ?? "";
  f.documents.value = d.documents.join(", "); f.link.value = d.link;
  $("#quote").textContent = d.quote;
  $("#warnings").replaceChildren(...result.warnings.map((w) => h("p", { className: "warn" }, w)));
  $("#engine").textContent = { bedrock: "Read by Amazon Bedrock.", textract: "Read by Amazon Textract, with rules to pick out the details.", rules: "Details picked out by rules, without AI." }[result.engine];
  const m = result.match;
  $("#match").replaceChildren(...(m ? [h("div", { className: "moved" }, { change: "This updates ", duplicate: "Nothing new compared with ", older: "This looks older than ", conflict: "This doesn't match the confirmed notice " }[m.kind] + `"${m.title}"`, m.changes.map(changeLine)),
    h("label", { className: "check" }, h("input", { type: "checkbox", id: "separate" }), "It's a different notice, post it separately")] : []));
  if (result.office) $("#warnings").append(h("p", { className: "trust ok" }, "✓ You're posting as the college office. This will be marked as confirmed."));
  if (result.signs.length) $("#warnings").append(h("div", { className: "trust bad" }, h("b", {}, "Possible fake. Check with the college before posting."), h("ul", {}, result.signs.map((s) => h("li", {}, s)))));
  if (m?.kind === "conflict") $("#match").append(h("p", { className: "warn" }, "The confirmed notice will not change. Students will see that this copy doesn't match."));
  error(review); step(true);
}); };

review.onsubmit = (e) => { e.preventDefault(); busy(review, $("#post"), "Posting…", async () => {
  const v = Object.fromEntries(new FormData(review)), split = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const years = split(v.years).map(Number);
  if (years.some((y) => !(y >= 1 && y <= 5))) throw new Error("Years should be numbers, such as 2, 3.");
  const draft = { ...result.draft, title: v.title, deadline: v.deadline || null, time: v.time ? v.time.slice(0, 5) : null, documents: split(v.documents), link: v.link,
    eligibility: { departments: split(v.departments).map((d) => d.toUpperCase()).filter((d) => d !== "ALL"), years, minCgpa: v.minCgpa === "" ? null : +v.minCgpa } };
  await send("/api/notices", { draft, engine: result.engine, file: result.file, mergeInto: result.match && !$("#separate").checked ? result.match.id : null });
  add.close();
  await refresh();
}); };

if (!profile) openProfile();
refresh();
setInterval(refresh, 4000);
