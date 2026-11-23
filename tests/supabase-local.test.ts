import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

const config = {
  url: process.env.LIVESAVE_TEST_SUPABASE_URL,
  publicKey: process.env.LIVESAVE_TEST_SUPABASE_PUBLISHABLE_KEY,
  serviceKey: process.env.LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY,
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==",
  "base64",
);

function requireLocalConfig() {
  const { url, publicKey, serviceKey } = config;
  if (!url || !publicKey || !serviceKey) {
    throw new Error("Local Supabase verification requires LIVESAVE_TEST_SUPABASE_URL, LIVESAVE_TEST_SUPABASE_PUBLISHABLE_KEY, and LIVESAVE_TEST_SUPABASE_SERVICE_ROLE_KEY.");
  }
  const endpoint = new URL(url);
  const loopback = ["127.0.0.1", "[::1]"];
  if (endpoint.protocol !== "http:" || !loopback.includes(endpoint.hostname) || endpoint.origin !== url.replace(/\/$/, "")) {
    throw new Error("Local Supabase verification requires a plain HTTP loopback origin.");
  }
  return { url, publicKey, serviceKey };
}

describe.skipIf(process.env.LIVESAVE_VERIFY_LOCAL_SUPABASE !== "1")("opt-in local Supabase platform", () => {
  it("applies Auth, signed Storage and database RLS to two real JWT sessions", async () => {
    const { url, publicKey, serviceKey } = requireLocalConfig();
    const localFetch: typeof fetch = (input, init) => {
      const target = new URL(input instanceof Request ? input.url : input);
      if (target.origin !== new URL(url).origin) throw new Error("Supabase request left the configured loopback origin");
      return fetch(input, { ...init, redirect: "error" });
    };
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: localFetch },
    };
    const service = createClient(url, serviceKey, options);
    const anonymous = createClient(url, publicKey, options);

    async function createAccount() {
      const email = `qa-${randomUUID()}@example.com`;
      const password = randomUUID();
      const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
      if (created.error) throw new Error("Could not create a QA account", { cause: created.error });
      const client = createClient(url, publicKey, options);
      const signedIn = await client.auth.signInWithPassword({ email, password });
      if (signedIn.error) throw new Error("Could not sign in to a QA account", { cause: signedIn.error });
      expect(signedIn.data.session?.access_token).toBeTruthy();
      return { id: created.data.user.id, client };
    }

    const owner = await createAccount();
    const other = await createAccount();
    const imageId = randomUUID();
    const batchId = randomUUID();
    const jobId = randomUUID();
    const temporaryPath = `${owner.id}/${jobId}`;
    const imagePath = `${owner.id}/${imageId}`;
    const sha256 = createHash("sha256").update(png).digest("hex");
    const staging = service.storage.from("screenshot-staging");
    const signed = await staging.createSignedUploadUrl(temporaryPath);
    expect(signed.error).toBeNull();
    if (!signed.data) throw new Error("Missing signed upload data");
    const uploaded = await owner.client.storage.from("screenshot-staging")
      .uploadToSignedUrl(temporaryPath, signed.data.token, png, { contentType: "image/png" });
    expect(uploaded.error).toBeNull();
    expect((await owner.client.storage.from("screenshot-staging").download(temporaryPath)).error).not.toBeNull();
    const staged = await staging.download(temporaryPath);
    expect(staged.error).toBeNull();
    if (!staged.data) throw new Error("Missing staged image");
    expect(Buffer.from(await staged.data.arrayBuffer()).equals(png)).toBe(true);
    expect((await service.storage.from("screenshots").upload(imagePath, staged.data, { contentType: "image/png" })).error).toBeNull();
    expect((await service.from("images").insert({
      id: imageId, user_id: owner.id, sha256, mime_type: "image/png", byte_size: png.length,
    })).error).toBeNull();
    expect((await service.from("import_batches").insert({ id: batchId, user_id: owner.id, expected_count: 1 })).error).toBeNull();
    expect((await service.from("analysis_jobs").insert({
      id: jobId, user_id: owner.id, batch_id: batchId, image_id: imageId, item_index: 0, state: "duplicate",
    })).error).toBeNull();

    const signedDownload = await owner.client.storage.from("screenshots").createSignedUrl(imagePath, 60);
    expect(signedDownload.error).toBeNull();
    if (!signedDownload.data) throw new Error("Missing signed download data");
    const downloaded = await localFetch(signedDownload.data.signedUrl);
    expect(downloaded.ok).toBe(true);
    expect(Buffer.from(await downloaded.arrayBuffer()).equals(png)).toBe(true);
    const ownJobs = await owner.client.from("analysis_jobs").select("id").eq("id", jobId);
    expect(ownJobs.error).toBeNull();
    expect(ownJobs.data).toEqual([{ id: jobId }]);
    for (const client of [owner.client, other.client]) {
      const presets = await client.from("categories").select("preset_key");
      expect(presets.error).toBeNull();
      expect(presets.data).toHaveLength(7);
    }
    const otherJobs = await other.client.from("analysis_jobs").select("id").eq("id", jobId);
    expect(otherJobs.error).toBeNull();
    expect(otherJobs.data).toEqual([]);
    expect((await anonymous.from("analysis_jobs").select("id").eq("id", jobId)).error).not.toBeNull();
    for (const client of [other.client, anonymous]) {
      expect((await client.storage.from("screenshots").download(imagePath)).error).not.toBeNull();
      expect((await client.storage.from("screenshots").createSignedUrl(imagePath, 60)).error).not.toBeNull();
    }
    for (const client of [owner.client, other.client, anonymous]) {
      expect((await client.rpc("claim_analysis_jobs", { batch_limit: 1 })).error).not.toBeNull();
    }
  });
});
