import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Conflict } from "./store.js";
import { warningSigns } from "./trust.js";
import { Draft, applyUpdate, compare, createNotice, findMatch } from "./notices.js";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public");
const STATIC = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/match.js": ["match.js", "text/javascript"], "/style.css": ["style.css", "text/css"], "/favicon.svg": ["favicon.svg", "image/svg+xml"] };
const EXT = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };
const MAX_FILE = 4 * 1024 * 1024;

const fail = (status, message) => Object.assign(new Error(message), { status });
const json = (status, body) => ({ status, headers: { "content-type": "application/json", "cache-control": "no-store" }, body: JSON.stringify(body) });
const todayIn = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

function readFileInput(file) {
  if (!file) return null;
  const ext = EXT[file.type];
  if (!ext || typeof file.data !== "string") throw fail(400, "Use a JPG, PNG or PDF file.");
  const bytes = Buffer.from(file.data, "base64");
  const magic = { jpg: "ffd8ff", png: "89504e47", pdf: "25504446" }[ext];
  if (!bytes.toString("hex", 0, 4).startsWith(magic)) throw fail(400, "That file does not look like a JPG, PNG or PDF.");
  if (bytes.length > MAX_FILE) throw fail(413, "That file is over 4 MB.");
  return { bytes, type: file.type, ext };
}

export function createApp({ store, extract, uploadCode = "", officeCode = "", timeZone = "Asia/Kolkata" }) {
  async function route({ method, path: url, headers, body }) {
    if (method === "GET" && STATIC[url]) {
      const [name, type] = STATIC[url];
      return { status: 200, headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "no-cache" }, body: await readFile(path.join(PUBLIC, name), "utf8") };
    }
    if (method === "GET" && url === "/api/notices") {
      // Source text is only needed on the server, for matching.
      const notices = (await store.list()).map((n) => ({ ...n, versions: n.versions.map(({ sourceText, fileKey, ...v }) => ({ ...v, hasFile: !!fileKey })) }));
      return json(200, { notices, today: todayIn(timeZone), needsCode: !!(uploadCode || officeCode) });
    }
    const file = url.match(/^\/api\/notices\/([\w-]+)\/file\/(\d+)$/);
    if (method === "GET" && file) {
      const key = (await store.get(file[1]))?.versions[+file[2]]?.fileKey;
      if (!key) throw fail(404, "Not found");
      const { bytes, type } = await store.getFile(key);
      return { status: 200, headers: { "content-type": type, "cache-control": "private, max-age=3600" }, body: bytes };
    }
    if (method !== "POST" || !["/api/extract", "/api/notices"].includes(url)) throw fail(404, "Not found");

    const code = headers["x-upload-code"];
    const office = !!officeCode && code === officeCode;
    if (!office && uploadCode && code !== uploadCode) throw fail(401, "Wrong posting code.");
    let input;
    try { input = JSON.parse(body); } catch { throw fail(400, "Invalid request."); }
    const upload = readFileInput(input?.file);

    if (url === "/api/extract") {
      const text = typeof input.text === "string" ? input.text.trim().slice(0, 20000) : "";
      if (!upload && text.length < 15) throw fail(400, "Add a photo, a PDF, or paste the notice text.");
      const result = await extract(upload ? { file: upload } : { text }, todayIn(timeZone));
      const match = findMatch(result.draft, await store.list());
      return json(200, { ...result, office, signs: office ? [] : warningSigns(result.draft), match: match ? { id: match.id, title: match.title, ...compare(result.draft, match, office) } : null });
    }

    const parsed = Draft.safeParse(input.draft);
    if (!parsed.success) throw fail(400, `Check the ${parsed.error.issues[0].path.join(" ") || "notice"} field.`);
    const draft = parsed.data;
    const meta = { office, id: randomUUID(), at: new Date().toISOString(), engine: ["bedrock", "textract", "rules"].includes(input.engine) ? input.engine : "rules" };
    if (upload) {
      meta.fileKey = `notices/${randomUUID()}.${upload.ext}`;
      await store.putFile(meta.fileKey, upload);
    }
    if (!input.mergeInto) {
      // Posting a mismatched copy separately must not hide the mismatch.
      const original = office ? null : findMatch(draft, (await store.list()).filter((n) => n.confirmed));
      if (original && compare(draft, original).kind === "conflict") meta.signs = [`Doesn't match the confirmed notice "${original.title}"`];
      const notice = createNotice(draft, meta);
      await store.put(notice);
      return json(201, { id: notice.id, kind: "new" });
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await store.get(String(input.mergeInto));
      if (!current) throw fail(404, "The notice to update no longer exists.");
      const result = applyUpdate(current, draft, meta);
      try {
        await store.put(result.notice);
        return json(200, { id: current.id, kind: result.kind });
      } catch (e) { if (!(e instanceof Conflict)) throw e; }
    }
    throw fail(409, "Someone else is updating this notice. Try again.");
  }

  return async function handle(req) {
    let res;
    try { res = await route(req); } catch (e) {
      if (!e.status) console.error(e);
      res = json(e.status || 500, { error: e.status ? e.message : "Something went wrong. Try again." });
    }
    res.headers["x-content-type-options"] = "nosniff";
    res.headers["content-security-policy"] = "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
    return res;
  };
}
