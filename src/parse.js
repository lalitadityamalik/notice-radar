// Rules-based notice parser. Used when no Bedrock model is available.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_RES = [
  [/\b(\d{4})-(\d{2})-(\d{2})\b/gi, (m) => [+m[1], +m[2], +m[3]]],
  [/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/gi, (m) => [+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]]], // day first
  [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?[\\s-]+${MONTH_RE}\\b\\.?(?:[\\s,-]+(\\d{4}))?`, "gi"), (m) => [m[3] ? +m[3] : null, month(m[2]), +m[1]]],
  [new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, "gi"), (m) => [m[3] ? +m[3] : null, month(m[1]), +m[2]]],
];
const CUE = /last date|dead\s?line|closing date|due date|due by|due on|on or before|no later than|latest by|submit(?:ted)? by|register by|apply by|before|extended (?:to|till|until)|\bby\b|closes on/i;
export const REVISED = /\b(revis\w+|extend\w*|extension|prepone\w*|postpone\w*|reschedul\w+|corrigendum|amend\w+|changed|updated)\b/i;

function month(s) { return MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1; }
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function findDates(text, today) {
  const found = [];
  for (const [re, read] of DATE_RES) {
    for (const m of text.matchAll(re)) {
      let [y, mo, d] = read(m);
      if (!y) {
        // No year printed: use this year, or next year if that is more than 60 days ago.
        y = +today.slice(0, 4);
        if (Date.parse(today) - Date.parse(iso(y, mo, d)) > 60 * 864e5) y++;
      }
      const value = iso(y, mo, d);
      const real = new Date(value + "T00:00:00Z");
      if (isNaN(real) || real.toISOString().slice(0, 10) !== value) continue;
      if (found.some((f) => m.index < f.end && m.index + m[0].length > f.index)) continue;
      found.push({ value, index: m.index, end: m.index + m[0].length });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

function findTime(text) {
  let m = text.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s?m\b/i);
  if (m && +m[1] >= 1 && +m[1] <= 12 && +(m[2] || 0) < 60) {
    const h = (+m[1] % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
    return `${String(h).padStart(2, "0")}:${m[2] || "00"}`;
  }
  m = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

// A line that stops mid-phrase, or a date split before its month, carries on below.
const UNFINISHED = /(,|\b(a|an|and|at|before|by|for|from|in|is|of|on|or|the|till|to|until|with))$/i;
const MONTH_START = new RegExp(`^${MONTH_RE}\\b`, "i");
const LABEL = /^[A-Z][\w /&-]{1,30}:/;
function lines(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const prev = out.at(-1);
    const wrapped = prev && prev.length > 45 && !/[.:!?]$/.test(prev) && !LABEL.test(line) && !/^(\d+[.)]|[-*•])\s/.test(line)
      && (/^[a-z0-9(]/.test(line) || UNFINISHED.test(prev) || (/\d(st|nd|rd|th)?$/.test(prev) && MONTH_START.test(line)) || (/^sub(ject)?\s*:/i.test(prev) && line.length < 45 && !/[.:]$/.test(line)));
    if (wrapped) out[out.length - 1] += " " + line;
    else out.push(line);
  }
  return out;
}

const DEPTS = [
  ["CSE", /\bCSE\b|\bcomputer science\b/], ["IT", /\bIT\b|\b[Ii]nformation [Tt]echnology\b/],
  ["ECE", /\bECE\b|\b[Ee]lectronics\b/], ["EEE", /\bEEE\b|\bEE\b|\b[Ee]lectrical\b/],
  ["ME", /\bME\b|\b[Mm]echanical\b/], ["CE", /\bCE\b|\b[Cc]ivil\b/],
];
const YEARS = [[1, "1st|first"], [2, "2nd|second"], [3, "3rd|third|pre-?final"], [4, "4th|fourth|final"]];

function eligibility(sentences) {
  const departments = new Set(), years = new Set();
  let minCgpa = null;
  for (const s of sentences) {
    const c = s.match(/\bC?GPA\b\D{0,30}?(\d{1,2}(?:\.\d+)?)/i) || s.match(/(\d(?:\.\d+)?)\s*(?:and above\s*)?C?GPA\b/i);
    if (c && +c[1] <= 10) minCgpa = +c[1];
    if (!/eligib|open to|students? of|only for|branch|year|for all/i.test(s)) continue;
    if (!/all (branches|departments|streams)/i.test(s)) {
      for (const [d, re] of DEPTS) if (re.test(s) || (d === "CSE" && /computer science/i.test(s))) departments.add(d);
    }
    if (/\byears?\b/i.test(s) && !/all years/i.test(s)) {
      for (const [n, words] of YEARS) {
        if (new RegExp(`\\b(${words})\\b(?:[\\s,&]*(?:and|or|1st|2nd|3rd|4th|first|second|third|fourth|final|pre-?final))*[\\s-]+years?\\b`, "i").test(s)) years.add(n);
      }
    }
  }
  return { departments: [...departments], years: [...years].sort(), minCgpa };
}

function title(ls) {
  const subject = ls.find((l) => /^sub(ject)?\s*[:-]/i.test(l));
  if (subject) return subject.replace(/^sub(ject)?\s*[:-]\s*/i, "");
  const skip = /^(notice|circular|ref\b|date\b|dated|from\b|to\b|dear\b|important|urgent|attention)|\b(college|university|institute|department|cell|office)\b/i;
  return ls.find((l) => l.length > 8 && !skip.test(l)) || ls[0] || "Untitled notice";
}

export function parseNotice(text, today) {
  const ls = lines(text);
  const sentences = ls.flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-Z])/));
  let deadline = null, time = null, quote = "";
  for (const s of sentences) {
    const cue = s.match(CUE);
    const dates = cue ? findDates(s, today) : [];
    if (!dates.length) continue;
    // "revised from 18 Dec to 15 Dec": the new date comes last.
    const pick = REVISED.test(s) ? dates.at(-1) : dates.find((d) => d.index >= cue.index) || dates[0];
    deadline = pick.value;
    time = findTime(s);
    quote = s;
    break;
  }
  const header = ls.find((l) => /\b(date|dated)\s*:/i.test(l) && !/last|due|closing/i.test(l));
  const docsAt = ls.findIndex((l) => /documents?\b.*:/i.test(l));
  let documents = [];
  if (docsAt >= 0) {
    const inline = ls[docsAt].split(":").slice(1).join(":").trim();
    documents = inline ? inline.split(/,|;|\band\b/) : [];
    if (!inline) for (const l of ls.slice(docsAt + 1)) {
      if (!/^(\d+[.)]|[-*•])\s/.test(l)) break;
      documents.push(l.replace(/^(\d+[.)]|[-*•])\s+/, ""));
    }
    documents = documents.map((d) => d.trim().replace(/\.$/, "")).filter(Boolean).slice(0, 12);
  }
  return {
    title: title(ls).replace(/[.\s]+$/, "").slice(0, 160),
    issuer: (ls.find((l) => /\b(cell|office|department|club|section|library)\b/i.test(l) && l.length < 80) || "").slice(0, 120),
    ref: findRef(text), issuedOn: header ? findDates(header, today)[0]?.value || null : null,
    deadline, time, eligibility: eligibility(sentences), documents,
    link: text.match(/https?:\/\/[^\s<>")]+/i)?.[0].replace(/[.,]$/, "") || "",
    quote: quote.slice(0, 500), sourceText: text.slice(0, 20000),
  };
}

export function findRef(text) {
  return text.match(/\bRef(?:erence)?(?:\s*No)?\.?\s*[:.-]\s*([A-Z0-9]+(?:[/.-][A-Z0-9]+)+)/i)?.[1] || "";
}
