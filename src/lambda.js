import { createApp } from "./app.js";
import { extract } from "./extract.js";
import { awsStore } from "./store.js";

const app = createApp({ store: awsStore({ table: process.env.TABLE, bucket: process.env.BUCKET }), extract, uploadCode: process.env.UPLOAD_CODE, officeCode: process.env.OFFICE_CODE });

export async function handler(event) {
  const body = event.body ? Buffer.from(event.body, event.isBase64Encoded ? "base64" : "utf8").toString() : "";
  const r = await app({ method: event.requestContext.http.method, path: event.rawPath, headers: event.headers, body });
  const binary = Buffer.isBuffer(r.body);
  return { statusCode: r.status, headers: r.headers, body: binary ? r.body.toString("base64") : r.body, isBase64Encoded: binary };
}
