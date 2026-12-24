import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const [sourceLog, targetLog, backupDirectory] = process.argv.slice(2);
if (process.env.LIVESAVE_DISPOSABLE_RESTORE !== "1" ||
    !sourceLog || !targetLog || !backupDirectory?.startsWith("/")) {
  throw Error("Requires two disposable local Supabase start logs and a new absolute backup directory");
}
process.umask(0o077);

function settings(path) {
  const { env } = readFileSync(path, "utf8").split("\n").filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line)).find((entry) => entry.env);
  const api = new URL(env.API_URL);
  const db = new URL(env.DB_URL);
  assert.equal(api.protocol, "http:");
  assert.equal(db.protocol, "postgresql:");
  for (const url of [api, db]) assert(url.hostname === "127.0.0.1" && url.port);
  return { api, db, publicKey: env.PUBLISHABLE_KEY, serviceKey: env.SERVICE_ROLE_KEY };
}
const source = settings(sourceLog);
const target = settings(targetLog);
assert.notEqual(source.api.port, target.api.port);
assert.notEqual(source.db.port, target.db.port);

function postgres(tool, args) {
  try {
    return execFileSync(join(process.env.LIVESAVE_POSTGRES_BIN ?? "", tool), args, {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    const diagnostic = String(error.stderr ?? error.code ?? "unknown error")
      .replace(/postgresql:\/\/[^\s]+/g, "[local database]");
    throw Error(`${tool} failed: ${diagnostic}`);
  }
}
function sql(db, statement) {
  return postgres("psql", ["-XwAt", "-v", "ON_ERROR_STOP=1", "-d", db.href, "-c", statement]);
}
function policies(db) {
  return sql(db, `
    select md5(string_agg(row_to_json(p)::text, '' order by p.schemaname,p.tablename,p.policyname))
    from pg_policies p where p.schemaname in ('public','storage');
  `);
}
function client(instance, key = instance.publicKey) {
  return createClient(instance.api.origin, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error" }) },
  });
}
function ok(result, label) {
  assert(!result.error, `${label} failed (${result.error?.code ?? result.error?.name ?? "unknown"})`);
  return result.data;
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(sql(target.db, "select count(*) from public.cards"), "0");
assert.equal(sql(target.db, "select count(*) from auth.users"), "0");
assert.equal(sql(target.db, "select count(*) from storage.objects"), "0");
assert.equal(policies(source.db), policies(target.db));
mkdirSync(backupDirectory, { mode: 0o700 });

const admin = client(source, source.serviceKey);
async function makeAccount() {
  const email = `restore-${randomUUID()}@example.com`;
  const password = randomUUID();
  const data = ok(await admin.auth.admin.createUser({ email, password, email_confirm: true }), "create account");
  return { id: data.user.id, email, password };
}
const owner = await makeAccount();
const other = await makeAccount();
const category = ok(await admin.from("categories").select("id").eq("user_id", owner.id)
  .eq("preset_key", "other").single(), "read seeded category");
const imageId = randomUUID();
const cardId = randomUUID();
const objectPath = `${owner.id}/${imageId}`;
const bytes = await sharp({ create: { width: 18, height: 18, channels: 3, background: "#147d87" } }).png().toBuffer();
ok(await admin.storage.from("screenshots").upload(objectPath, bytes, { contentType: "image/png" }), "store original");
ok(await admin.from("images").insert({
  id: imageId, user_id: owner.id, sha256: digest(bytes), mime_type: "image/png", byte_size: bytes.length,
}), "insert image");
ok(await admin.from("cards").insert({
  id: cardId, user_id: owner.id, category_id: category.id, state: "confirmed",
  title: "備份驗收", summary: "保留人工寫入", extracted_fields: { notes: "公開測試" },
}), "insert card");
ok(await admin.from("card_images").insert({ card_id: cardId, image_id: imageId, user_id: owner.id }), "link image");

const archive = join(backupDirectory, "application.dump");
const accounts = join(backupDirectory, "auth.dump");
const originals = join(backupDirectory, "originals");
mkdirSync(originals, { mode: 0o700 });
const roles = join(backupDirectory, "roles.sql");
const manifest = readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql")).sort()
  .map((name) => ({ name, sha256: digest(readFileSync(join("supabase/migrations", name))) }));
postgres("pg_dumpall", ["--roles-only", "--no-role-passwords", "-f", roles, "-d", source.db.href]);
postgres("pg_dump", ["-Fc", "-n", "public", "-f", archive, source.db.href]);
postgres("pg_dump", ["-Fc", "-a", "-t", "auth.users", "-t", "auth.identities", "-f", accounts, source.db.href]);
const bucketObjects = sql(source.db, `
  select json_agg(json_build_object('path',name,'contentType',metadata->>'mimetype') order by name)
  from storage.objects where bucket_id='screenshots';
`);
const objects = [];
for (const entry of JSON.parse(bucketObjects)) {
  const file = `${objects.length}.bin`;
  const object = ok(await admin.storage.from("screenshots").download(entry.path), "back up original");
  const copy = Buffer.from(await object.arrayBuffer());
  writeFileSync(join(originals, file), copy);
  objects.push({ ...entry, file, bytes: copy.length, sha256: digest(copy) });
}
assert.equal(objects.find(({ path }) => path === objectPath)?.sha256, digest(bytes));
writeFileSync(join(backupDirectory, "manifest.json"), JSON.stringify({ migrations: manifest, objects }, null, 2));

const restoreFiles = [join(backupDirectory, ".auth-restore.sql"), join(backupDirectory, ".app-restore.sql")];
try {
  postgres("pg_restore", ["--data-only", "-f", restoreFiles[0], accounts]);
  postgres("pg_restore", ["--data-only", "-f", restoreFiles[1], archive]);
  postgres("psql", ["-Xw", "--single-transaction", "-v", "ON_ERROR_STOP=1", "-d", target.db.href,
    "-c", "set session_replication_role=replica",
    "-c", "delete from public.analysis_dispatch where singleton",
    "-f", restoreFiles[0], "-f", restoreFiles[1]]);
} finally {
  for (const path of restoreFiles) rmSync(path, { force: true });
}
const restoredAdmin = client(target, target.serviceKey);
for (const object of objects) {
  ok(await restoredAdmin.storage.from("screenshots").upload(object.path,
    readFileSync(join(originals, object.file)), { contentType: object.contentType }), "restore original");
  const restored = ok(await restoredAdmin.storage.from("screenshots").download(object.path), "verify restored bytes");
  assert.equal(digest(Buffer.from(await restored.arrayBuffer())), object.sha256);
}
assert.equal(Number(sql(target.db, "select count(*) from storage.objects where bucket_id='screenshots'")), objects.length);
assert.equal(sql(target.db, "select public from storage.buckets where id='screenshots'"), "f");
assert.equal(policies(target.db), policies(source.db));
assert.equal(sql(target.db, "select count(*) from public.cards"), sql(source.db, "select count(*) from public.cards"));

for (const account of [owner, other, null]) {
  const bucketClient = client(target);
  if (account) ok(await bucketClient.auth.signInWithPassword(account), "sign in from restored backup");
  const result = await bucketClient.from("cards").select("id,summary,search_normalized,card_images(image_id)")
    .eq("id", cardId);
  const rows = !account && result.error?.code === "42501" ? [] : ok(result, "read restored card");
  const signed = await bucketClient.storage.from("screenshots").createSignedUrl(objectPath, 60);
  if (account === owner) {
    assert.equal(rows.length, 1);
    assert.equal(rows[0].summary, "保留人工寫入");
    assert(rows[0].search_normalized.includes("備份驗收"));
    assert.deepEqual(rows[0].card_images, [{ image_id: imageId }]);
    const signedUrl = new URL(ok(signed, "sign restored object").signedUrl);
    assert.equal(signedUrl.origin, target.api.origin);
    const response = await fetch(signedUrl, { redirect: "error" });
    assert(response.ok);
    assert.equal(digest(Buffer.from(await response.arrayBuffer())), digest(bytes));
    assert.equal(ok(await bucketClient.from("cards").update({ summary: "還原後可寫" }).eq("id", cardId)
      .select("summary").single(), "write restored card").summary, "還原後可寫");
  } else {
    assert.equal(rows.length, 0);
    assert(signed.error);
    const update = await bucketClient.from("cards").update({ summary: "不得寫入" }).eq("id", cardId).select("id");
    assert(update.error || update.data?.length === 0);
  }
}
console.log(JSON.stringify({ restore: "pass", applicationDumpBytes: statSync(archive).size,
  rolesBackupBytes: statSync(roles).size, objectBytes: objects.reduce((sum, object) => sum + object.bytes, 0),
  restoredPrivateObjects: objects.length, checkedRoles: ["owner", "other-user", "anonymous"], migrations: manifest.length }));
