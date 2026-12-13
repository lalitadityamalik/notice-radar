import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/app.js";
import { parseNotice } from "../src/parse.js";
import { withBedrock } from "../src/extract.js";
import { Draft, compare, findMatch, createNotice } from "../src/notices.js";
import { warningSigns } from "../src/trust.js";
import { localStore } from "../src/store.js";
import { fit, calendar, daysLeft } from "../public/match.js";

const TODAY = "2026-12-13";
const FIRST = `Training and Placement Cell
Ref: TPC/2026/114   Date: 12/12/2026
NOTICE
Subject: Northwind Summer Internship 2027 Registration
Eligible students: 3rd year students of CSE, IT and ECE with a minimum CGPA of 7.0.
The last date to register is 18 December 2026, 5:00 PM.
Documents required: Resume, Semester 4 marksheet, College ID card
Register at https://example.com/northwind`;
const REVISED = `Ref: TPC/2026/119 Date: 13/12/2026
Subject: Northwind Summer Internship 2027 Registration - Revised Deadline
This is with reference to notice TPC/2026/114.
The last date to register has been revised from 18 December 2026 to 15 December
2026, 5:00 PM.`;

test("reads every field of a notice", () => {
  const n = parseNotice(FIRST, TODAY);
  assert.equal(n.title, "Northwind Summer Internship 2027 Registration");
  assert.equal(n.deadline, "2026-12-18");
  assert.equal(n.time, "17:00");
  assert.equal(n.issuedOn, "2026-12-12");
  assert.equal(n.ref, "TPC/2026/114");
  assert.deepEqual(n.eligibility, { departments: ["CSE", "IT", "ECE"], years: [3], minCgpa: 7 });
  assert.deepEqual(n.documents, ["Resume", "Semester 4 marksheet", "College ID card"]);
  assert.equal(n.link, "https://example.com/northwind");
});

test("a long subject takes its wrapped line but not the next sentence", () => {
  assert.equal(parseNotice(REVISED, TODAY).title, "Northwind Summer Internship 2027 Registration - Revised Deadline");
  assert.equal(parseNotice(REVISED.replace("Revised Deadline", "Revised\nDeadline"), TODAY).title, "Northwind Summer Internship 2027 Registration - Revised Deadline");
});

test("date formats, missing years and impossible dates", () => {
  const on = (s) => parseNotice(`Library books return\n${s}`, TODAY).deadline;
  assert.equal(on("Submit by 05/01/2027."), "2027-01-05");
  assert.equal(on("Deadline: 20th Dec"), "2026-12-20");
  assert.equal(on("Last date is Jan 4"), "2027-01-04");
  assert.equal(on("Apply on or before 3rd of January, 2027"), "2027-01-03");
  assert.equal(on("Last date: 31/02/2027"), null);
  assert.equal(on("The fest is on 20 December 2026."), null);
});

test("a date split across two lines is still read", () => {
  const on = (s) => parseNotice(`Subject: Merit Scholarship\n${s}`, TODAY).deadline;
  assert.equal(on("The last date to submit the application has been preponed from 21\nDecember 2026 to 16 December 2026, 4:00 PM."), "2026-12-16");
  assert.equal(on("The last date to submit the completed application form is\nMonday, 21 December 2026."), "2026-12-21");
});

test("the word 'it' is not the IT branch, and a range of years is read", () => {
  const n = parseNotice("Subject: Lab access\nStudents of 2nd and 3rd year should collect it by 20 Dec.", TODAY);
  assert.deepEqual(n.eligibility.departments, []);
  assert.deepEqual(n.eligibility.years, [2, 3]);
});

test("similar titles with different numbers stay separate", () => {
  const make = (t) => Draft.parse(parseNotice(`Subject: ${t}\nLast date: 20/12/2026`, TODAY));
  const old = createNotice(make("Semester 3 examination form submission"), { id: "a", at: "x", engine: "rules" });
  assert.equal(findMatch(make("Semester 5 examination form submission"), [old]), null);
  assert.equal(findMatch(make("Semester 3 examination form submission extended"), [old])?.id, "a");
});

test("stored key order does not count as a change", () => {
  const d = Draft.parse(parseNotice(FIRST, TODAY)), n = createNotice(d, { id: "a", at: "x", engine: "rules" });
  const { departments, years, minCgpa } = n.eligibility;
  assert.equal(compare(d, { ...n, eligibility: { minCgpa, years, departments } }).kind, "duplicate");
});

test("matching against a student", () => {
  const n = parseNotice(FIRST, TODAY), p = { department: "CSE", year: "3", cgpa: "7" };
  assert.equal(fit(n, p).ok, true);
  assert.equal(fit(n, { ...p, cgpa: "6.9" }).ok, false);
  assert.equal(fit(n, { ...p, department: "ME" }).ok, false);
  assert.equal(fit(n, { ...p, cgpa: "" }).unknown.length, 1);
  assert.equal(daysLeft("2026-12-15", new Date(2026, 11, 13, 23, 50)), 2);
  assert.match(calendar({ ...n, id: "a", rev: 1 }), /DTEND:20261218T170000\r\n/);
});

test("Bedrock reply is validated and shaped (stubbed client)", async () => {
  const { sourceText, ...input } = parseNotice(FIRST, TODAY);
  const client = (i) => ({ send: async () => ({ output: { message: { content: [{ text: "ok" }, { toolUse: { input: i } }] } } }) });
  assert.equal((await withBedrock({ text: FIRST }, TODAY, client({ ...input }))).deadline, "2026-12-18");
  await assert.rejects(withBedrock({ text: FIRST }, TODAY, client({ ...input, deadline: "soon" })));
});

test("post, revise, then re-post the old copy through the API", async () => {
  const store = await localStore(await mkdtemp(path.join(os.tmpdir(), "radar-")));
  const extract = async ({ text }) => ({ draft: Draft.parse(parseNotice(text, TODAY)), engine: "rules", warnings: [] });
  const app = createApp({ store, extract, uploadCode: "pin" });
  const call = async (method, url, body, code = "pin") => {
    const r = await app({ method, path: url, headers: { "x-upload-code": code }, body: JSON.stringify(body) });
    return { status: r.status, ...JSON.parse(r.body) };
  };
  const post = async (text) => {
    const r = await call("POST", "/api/extract", { text });
    return call("POST", "/api/notices", { draft: r.draft, engine: r.engine, mergeInto: r.match?.id });
  };
  assert.equal((await call("POST", "/api/extract", { text: FIRST }, "wrong")).status, 401);
  assert.equal((await post(FIRST)).kind, "new");
  assert.equal((await post(REVISED)).kind, "change");
  assert.equal((await post(FIRST)).kind, "older");
  const { notices } = await call("GET", "/api/notices");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].deadline, "2026-12-15");
  assert.equal(notices[0].documents.length, 3);
  assert.deepEqual(notices[0].versions[1].changes, [{ field: "deadline", from: "2026-12-18", to: "2026-12-15" }]);
  assert.equal((await call("POST", "/api/notices", { draft: { title: "x", deadline: null, eligibility: {}, link: "javascript:alert(1)" } })).status, 400);
  assert.equal((await call("POST", "/api/extract", { file: { type: "image/png", data: "aGVsbG8gd29ybGQ=" } })).status, 400);
});

test("warning signs need a real reason", () => {
  const signs = (t) => warningSigns(Draft.parse(parseNotice(t, TODAY)));
  assert.deepEqual(signs(FIRST), []);
  assert.deepEqual(signs("Ref: A/1/22\nNever share your OTP or password with anyone."), []);
  assert.deepEqual(signs("Ref: A/1/22\nPlease send the OTP you receive to the coordinator."), ["Asks for an OTP, PIN or password"]);
  assert.deepEqual(signs("Ref: A/1/22\nDo not delay, send the OTP to the coordinator."), ["Asks for an OTP, PIN or password"]);
  assert.deepEqual(signs("Pay Rs 500 to demo-not-real@upi today"), ["Asks for payment to a UPI ID", "Has no reference number"]);
});

test("a fake revision cannot change a confirmed notice, but the office can", async () => {
  const store = await localStore(await mkdtemp(path.join(os.tmpdir(), "radar-")));
  const extract = async ({ text }) => ({ draft: Draft.parse(parseNotice(text, TODAY)), engine: "rules", warnings: [] });
  const app = createApp({ store, extract, uploadCode: "student", officeCode: "office" });
  const post = async (text, code, separate) => {
    const send = async (url, body) => JSON.parse((await app({ method: "POST", path: url, headers: { "x-upload-code": code }, body: JSON.stringify(body) })).body);
    const r = await send("/api/extract", { text });
    return send("/api/notices", { draft: r.draft, engine: r.engine, confirmed: true, office: true, mergeInto: separate ? null : r.match?.id });
  };
  const FAKE = FIRST.replace("example.com/northwind", "example.com/other");
  await post(FAKE, "student");
  assert.equal((await store.list())[0].confirmed, false, "a student cannot claim to be the office");
  await post(FIRST, "office");
  let [n] = await store.list();
  assert.equal(n.confirmed, true);
  assert.equal(n.link, "https://example.com/northwind", "the office copy replaces what the student posted");
  assert.equal((await post(REVISED, "student")).kind, "conflict");
  [n] = await store.list();
  assert.equal(n.deadline, "2026-12-18");
  await post(REVISED, "student", true);
  assert.match((await store.list()).find((x) => !x.confirmed).signs[0], /Doesn't match the confirmed notice/);
  assert.equal((await post(REVISED, "office")).kind, "change");
  n = (await store.list()).find((x) => x.confirmed && x.versions.length > 1);
  assert.equal(n.deadline, "2026-12-15");
  assert.equal(n.documents.length, 3);
});

test("a confirmed notice is matched before a fake listed ahead of it", () => {
  const d = Draft.parse(parseNotice(FIRST, TODAY));
  const make = (id, office) => createNotice(d, { id, at: "x", engine: "rules", office });
  assert.equal(findMatch(Draft.parse(parseNotice(REVISED, TODAY)), [make("fake", false), make("real", true)]).id, "real");
  assert.equal(findMatch({ ...d, ref: "", sourceText: "" }, [make("fake", false), make("real", true)]).id, "real");
});
