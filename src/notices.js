// Validation, duplicate matching and change detection.
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { warningSigns } from "./trust.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const d = new Date(v + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === v;
}, "Not a real date");

export const Draft = z.object({
  title: z.string().trim().min(1).max(160),
  issuer: z.string().max(120).default(""),
  ref: z.string().max(60).default(""),
  issuedOn: date.nullable().default(null),
  deadline: date.nullable(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  eligibility: z.object({
    departments: z.array(z.string().max(40)).max(20).default([]),
    years: z.array(z.number().int().min(1).max(5)).max(5).default([]),
    minCgpa: z.number().min(0).max(10).nullable().default(null),
  }),
  documents: z.array(z.string().max(160)).max(20).default([]),
  link: z.string().max(500).refine((v) => !v || /^https?:\/\//i.test(v), "Link must start with http").default(""),
  quote: z.string().max(500).default(""),
  sourceText: z.string().max(20000).default(""),
});

const NOISE = new Set(("a an the of for to and or in on at by with from is are notice circular regarding about reg last date dates deadline "
  + "revised revision extended extension updated update corrigendum amendment changed reminder important urgent final registration register apply application applications").split(" "));
const words = (t) => new Set(t.toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !NOISE.has(w)) || []);
const numbers = (s) => [...s].filter((w) => /^\d+$/.test(w)).sort().join();

export function findMatch(draft, all) {
  // Confirmed notices win, so a fake posted separately cannot attract the real update.
  const notices = [...all].sort((x, y) => !!y.confirmed - !!x.confirmed);
  // A quoted reference number is the strongest signal.
  const text = draft.sourceText.toUpperCase();
  const tokens = new Set(text.match(/[A-Z0-9]+(?:[/.-][A-Z0-9]+)+/g) || []);
  const byRef = notices.find((n) => n.versions.some((v) => v.ref && tokens.has(v.ref.toUpperCase())));
  if (byRef) return byRef;

  const a = words(draft.title);
  let best = null, bestScore = 0.6;
  for (const n of notices) {
    const b = words(n.title);
    const [na, nb] = [numbers(a), numbers(b)];
    if (na && nb && na !== nb) continue; // "Semester 3 form" is not "Semester 5 form"
    const shared = [...a].filter((w) => b.has(w)).length;
    const score = shared / (a.size + b.size - shared || 1);
    if (shared >= 2 && (best ? score > bestScore : score >= bestScore)) { best = n; bestScore = score; }
  }
  return best;
}

const same = isDeepStrictEqual; // ignores key order, which DynamoDB does not keep
const blank = (v) => v === null || v === "" || (Array.isArray(v) && !v.length);

// `office` means the post came from the college office, not from a student.
export function compare(draft, notice, office = false) {
  if (draft.issuedOn && notice.issuedOn && draft.issuedOn < notice.issuedOn) return { kind: "older", changes: [] };
  const changes = [];
  // The office's first post replaces everything, so nothing a student typed is shown as confirmed.
  if (office && !notice.confirmed) {
    for (const field of ["deadline", "time", "link", "documents", "eligibility"]) {
      if (!same(draft[field], notice[field])) changes.push({ field, from: notice[field], to: draft[field] });
    }
    return { kind: changes.length ? "change" : "duplicate", changes };
  }
  for (const field of ["deadline", "time", "link", "documents"]) {
    // A revision that leaves something out does not cancel it.
    if (!blank(draft[field]) && !same(draft[field], notice[field])) changes.push({ field, from: notice[field], to: draft[field] });
  }
  const merged = mergeEligibility(notice.eligibility, draft.eligibility);
  if (!same(merged, notice.eligibility)) changes.push({ field: "eligibility", from: notice.eligibility, to: merged });
  if (changes.length && notice.confirmed && !office) return { kind: "conflict", changes };
  return { kind: changes.length ? "change" : "duplicate", changes };
}

function mergeEligibility(old, next) {
  return {
    departments: blank(next.departments) ? old.departments : next.departments,
    years: blank(next.years) ? old.years : next.years,
    minCgpa: next.minCgpa ?? old.minCgpa,
  };
}

const version = (d, meta) => ({
  at: meta.at, engine: meta.engine, fileKey: meta.fileKey || null, ref: d.ref, issuedOn: d.issuedOn,
  deadline: d.deadline, time: d.time, quote: d.quote, sourceText: d.sourceText, changes: meta.changes || [], kind: meta.kind, office: !!meta.office,
});

export function createNotice(draft, meta) {
  const { quote, sourceText, ...fields } = draft;
  return { id: meta.id, rev: 1, createdAt: meta.at, updatedAt: meta.at, ...fields, confirmed: !!meta.office, signs: meta.office ? [] : [...warningSigns(draft), ...(meta.signs || [])], versions: [version(draft, { ...meta, kind: "new" })] };
}

export function applyUpdate(notice, draft, meta) {
  const result = compare(draft, notice, meta.office);
  const next = { ...notice, rev: notice.rev + 1 };
  if (result.kind === "change" || result.kind === "duplicate") {
    if (meta.office) {
      if (!notice.confirmed) Object.assign(next, { title: draft.title, issuer: draft.issuer, ref: draft.ref });
      Object.assign(next, { confirmed: true, signs: [] });
    } else if (!notice.confirmed) next.signs = [...new Set([...(notice.signs || []), ...warningSigns(draft)])];
    for (const c of result.changes) next[c.field] = c.to;
    if (draft.issuedOn) next.issuedOn = draft.issuedOn;
    if (result.changes.length) next.updatedAt = meta.at;
  }
  next.versions = [...notice.versions, version(draft, { ...meta, ...result })].slice(-12);
  return { notice: next, ...result };
}
