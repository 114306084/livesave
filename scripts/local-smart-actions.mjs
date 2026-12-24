import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

const [statusFile, runtimeDirectory] = process.argv.slice(2);
if (!statusFile || !runtimeDirectory) throw Error("Provide the isolated Supabase start JSON log and a private runtime directory.");
const settings = readFileSync(statusFile, "utf8").split("\n").filter((line) => line.startsWith("{"))
  .map((line) => JSON.parse(line)).find((entry) => entry.env)?.env;
const api = new URL(settings?.API_URL ?? "");
if (api.protocol !== "http:" || api.hostname !== "127.0.0.1" || !api.port ||
    !settings.PUBLISHABLE_KEY || !settings.SERVICE_ROLE_KEY) throw Error("A loopback Supabase with both local keys is required");
const out = resolve(runtimeDirectory);
mkdirSync(out, { recursive: true, mode: 0o700 });
chmodSync(out, 0o700);
const origin = "http://127.0.0.1:3187";
if (await fetch(origin, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false)) {
  throw Error("3187 already serves an HTTP application");
}
const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: api.origin,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: settings.PUBLISHABLE_KEY,
  SUPABASE_SERVICE_ROLE_KEY: settings.SERVICE_ROLE_KEY,
  GEMINI_FREE_PROJECT_CONFIRMED: "false", GEMINI_API_KEY: "", WORKER_SECRET: "", VERCEL_ENV: "" };
const admin = createClient(api.origin, settings.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const email = "smart-actions-preview@example.com";
const loginFile = resolve(out, "login.txt");
let password;
try { password = /^密碼 (.+)$/m.exec(readFileSync(loginFile, "utf8"))?.[1]; } catch { /* First launch. */ }
password ||= randomBytes(18).toString("base64url");
const existing = await admin.auth.admin.listUsers();
if (existing.error) throw Error("Local Supabase Auth is unavailable");
const current = existing.data.users.find((user) => user.email === email);
const publicClient = createClient(api.origin, settings.PUBLISHABLE_KEY, { auth: { persistSession: false } });
const alreadyUsable = current && !(await publicClient.auth.signInWithPassword({ email, password })).error;
const account = alreadyUsable ? null
  : current ? await admin.auth.admin.updateUserById(current.id, { password })
    : await admin.auth.admin.createUser({ email, password, email_confirm: true });
const userId = account ? account.data.user?.id : current?.id;
if (account?.error || !userId) throw Error("Local test account could not be prepared");
const categories = await admin.from("categories").select("id,preset_key").eq("user_id", userId);
const cards = await admin.from("cards").select("title").eq("user_id", userId);
if (categories.error || cards.error) throw Error("Local schema or seed categories are unavailable");
const examples = [
  ["food", "同名咖啡店", { venue: "同名咖啡 & 茶", address: "台北市中山路12號" }],
  ["event", "公開競賽", { eventName: "公開競賽", dateText: "11/30 上午九點", deadlineText: "11/25" }],
  ["lodging", "曙光旅館", { property: "曙光旅館", officialUrl: "https://stay.example.com",
    bookingUrl: "https://www.agoda.com/tw-zh/sunrise/hotel/taipei-tw.html", price: "NT$3000" }],
];
const missing = examples.filter(([, title]) => !cards.data.some((card) => card.title === title));
if (missing.length) {
  const inserted = await admin.from("cards").insert(missing.map(([category, title, fields]) => ({
    user_id: userId, title, category_id: categories.data.find((row) => row.preset_key === category)?.id,
    extracted_fields: fields, state: "confirmed",
  })));
  if (inserted.error) throw Error("Demo cards could not be created");
}
if ((await publicClient.auth.signInWithPassword({ email, password })).error) throw Error("Local account sign-in failed");
writeFileSync(loginFile, `網址 ${origin}/\n電子郵件 ${email}\n密碼 ${password}\n`, { mode: 0o600 });
chmodSync(loginFile, 0o600);
if (spawnSync("npm", ["run", "build"], { env, stdio: "inherit" }).status !== 0) throw Error("Next.js build failed");
const log = openSync(resolve(out, "next.log"), "a", 0o600);
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3187"], {
  detached: true, stdio: ["ignore", log, log], env,
});
server.unref();
for (let attempt = 0; attempt < 20; attempt++) {
  const response = await fetch(origin, { signal: AbortSignal.timeout(1000) }).catch(() => null);
  if (response?.ok && (await response.text()).includes("LiveSave")) {
    writeFileSync(resolve(out, "next.pid"), String(server.pid), { mode: 0o600 });
    console.log("LiveSave is listening on 127.0.0.1:3187. Local Auth verified.");
    process.exit(0);
  }
  await delay(500);
}
throw Error("Next.js failed to become ready; inspect next.log");
