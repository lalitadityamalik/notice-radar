import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

export class Conflict extends Error {}

export function awsStore({ table, bucket }) {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  const s3 = new S3Client({});
  return {
    async list() {
      const items = [];
      let ExclusiveStartKey;
      do {
        const r = await db.send(new ScanCommand({ TableName: table, ExclusiveStartKey }));
        items.push(...r.Items);
        ExclusiveStartKey = r.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return items;
    },
    async get(id) { return (await db.send(new GetCommand({ TableName: table, Key: { id }, ConsistentRead: true }))).Item; },
    async put(notice) {
      try {
        await db.send(new PutCommand({
          TableName: table, Item: notice,
          ConditionExpression: notice.rev === 1 ? "attribute_not_exists(id)" : "rev = :r",
          ExpressionAttributeValues: notice.rev === 1 ? undefined : { ":r": notice.rev - 1 },
        }));
      } catch (e) {
        if (e.name === "ConditionalCheckFailedException") throw new Conflict();
        throw e;
      }
    },
    async putFile(key, file) { await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: file.bytes, ContentType: file.type })); },
    async getFile(key) {
      const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return { bytes: Buffer.from(await r.Body.transformToByteArray()), type: r.ContentType };
    },
  };
}

export async function localStore(dir) {
  await mkdir(path.join(dir, "files"), { recursive: true });
  const db = path.join(dir, "notices.json");
  const notices = new Map(Object.entries(JSON.parse(await readFile(db, "utf8").catch(() => "{}"))));
  const filePath = (key) => path.join(dir, "files", path.basename(key));
  return {
    async list() { return [...notices.values()]; },
    async get(id) { return notices.get(id); },
    async put(n) {
      if ((notices.get(n.id)?.rev || 0) !== n.rev - 1) throw new Conflict();
      notices.set(n.id, n);
      await writeFile(db, JSON.stringify(Object.fromEntries(notices), null, 2));
    },
    async putFile(key, file) { await writeFile(filePath(key), file.bytes); },
    async getFile(key) { return { bytes: await readFile(filePath(key)), type: key.endsWith(".pdf") ? "application/pdf" : key.endsWith(".png") ? "image/png" : "image/jpeg" }; },
  };
}
