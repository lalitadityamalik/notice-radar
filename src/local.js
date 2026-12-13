import http from "node:http";
import { createApp } from "./app.js";
import { extract } from "./extract.js";
import { localStore } from "./store.js";

const app = createApp({ store: await localStore(process.env.DATA_DIR || ".data"), extract, uploadCode: process.env.UPLOAD_CODE, officeCode: process.env.OFFICE_CODE });
const port = +process.env.PORT || 3000;
http.createServer(async (req, res) => {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > 6e6) { res.writeHead(413).end(); return; }
    chunks.push(c);
  }
  const r = await app({ method: req.method, path: new URL(req.url, "http://localhost").pathname, headers: req.headers, body: Buffer.concat(chunks).toString() });
  res.writeHead(r.status, r.headers).end(r.body);
}).listen(port, "127.0.0.1", () => console.log(`Notice Radar: http://localhost:${port}`));
