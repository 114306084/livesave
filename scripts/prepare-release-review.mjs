import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const [startLog, corpusDirectory, appUrl, loginFile] = process.argv.slice(2);
if (process.env.LIVESAVE_DISPOSABLE_REVIEW !== "1" || !startLog ||
    !corpusDirectory?.startsWith("/") || !loginFile?.startsWith("/")) {
  throw Error("Requires disposable local Supabase, rendered corpus, local app URL and a private login file");
}
const { env } = (await readFile(startLog, "utf8")).split("\n").filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line)).find((entry) => entry.env);
const api = new URL(env.API_URL);
const app = new URL(appUrl);
for (const url of [api, app]) assert(url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port);
const client = createClient(api.origin, env.SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
  global: { fetch: (input, init) => fetch(input, { ...init, redirect: "error" }) },
});
function ok(result, operation) {
  assert(!result.error, `${operation} failed (${result.error?.code ?? "unknown"})`);
  return result.data;
}
const fixtures = JSON.parse(await readFile(new URL("../tests/fixtures/release-lifestyle.json", import.meta.url), "utf8"));
const manifest = JSON.parse(await readFile(join(corpusDirectory, "manifest.json"), "utf8"));
assert([8, 30].includes(manifest.length));
const assets = await Promise.all(fixtures.slice(0, manifest.length).map(async (sample, index) => {
  assert.equal(manifest[index].id, sample.id);
  const bytes = await readFile(join(corpusDirectory, `${sample.id}.png`));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  assert.equal(sha256, manifest[index].sha256);
  return { sample, bytes, sha256 };
}));
const email = `manual-${randomUUID()}@example.com`;
const password = randomUUID();
const user = ok(await client.auth.admin.createUser({ email, password, email_confirm: true }), "create account").user;
const user_id = user.id;
const categories = ok(await client.from("categories").select("id,preset_key").eq("user_id", user_id), "read categories");
for (const { sample, bytes, sha256 } of assets) {
  const card_id = randomUUID();
  const image_id = randomUUID();
  const category = categories.find(({ preset_key }) => preset_key === sample.category);
  assert(category);
  const ambiguous = sample.case === "ambiguous_date";
  ok(await client.storage.from("screenshots").upload(`${user_id}/${image_id}`, bytes, { contentType: "image/png" }), "upload source");
  ok(await client.from("images").insert({
    id: image_id, user_id, sha256, mime_type: "image/png", byte_size: bytes.length,
  }), "insert image");
  ok(await client.from("cards").insert({
    id: card_id, user_id, category_id: category.id, state: "draft", title: `${sample.title} · ${sample.id}`,
    extracted_fields: { [sample.field]: sample.title, ...(ambiguous && { dateText: null }) },
    review_reasons: ambiguous ? ["important_field_unclear", "source_unverified"] : ["source_unverified"],
  }), "insert draft");
  ok(await client.from("card_images").insert({ card_id, image_id, user_id }), "link source");
}
await writeFile(loginFile, `網址 ${app.origin}/\n電子郵件 ${email}\n密碼 ${password}\n待確認 ${assets.length} 張\n`,
  { flag: "wx", mode: 0o600 });
console.log(`Prepared ${assets.length} local drafts and a private login file.`);
