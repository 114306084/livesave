import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { screenshotMarkup } from "../tests/fixtures/release-lifestyle.mjs";

const [directory, count = "30"] = process.argv.slice(2);
if (!directory?.startsWith("/") || !["8", "30"].includes(count)) {
  throw Error("Pass a new absolute output directory and the sample count (8 or 30)");
}
const samples = JSON.parse(await readFile(new URL("../tests/fixtures/release-lifestyle.json", import.meta.url), "utf8"));
await mkdir(directory, { mode: 0o700 });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 520 }, offline: true });
  const manifest = [];
  for (const sample of samples.slice(0, Number(count))) {
    await page.setContent(screenshotMarkup(sample));
    const filename = `${sample.id}.png`;
    const bytes = await page.screenshot({ path: join(directory, filename) });
    manifest.push({ ...sample, filename, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`Generated ${manifest.length} local PNGs.`);
} finally {
  await browser.close();
}
