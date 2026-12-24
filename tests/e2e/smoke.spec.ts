import { expect, test } from "@playwright/test";

test("renders the LiveSave shell", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "LiveSave" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
});

test("can be added to a phone home screen", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "LiveSave");
  const manifest = await (await request.get((await page.locator('link[rel="manifest"]').getAttribute("href"))!)).json();
  expect(manifest).toMatchObject({ name: "LiveSave", display: "standalone", start_url: "/" });
  const touchIcon = (await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"))!;
  for (const src of [touchIcon, ...manifest.icons.map((icon: { src: string }) => icon.src)]) {
    const icon = await request.get(src);
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toBe("image/png");
  }
});

test("import origin checks accept loopback and reject a different origin", async ({ request, baseURL }) => {
  const data = { expectedCount: 1 };
  const sameOrigin = await request.post("/api/imports", { data, headers: { origin: new URL(baseURL!).origin } });
  expect([401, 503]).toContain(sameOrigin.status());
  const crossOrigin = await request.post("/api/imports", { data, headers: { origin: "https://other.example" } });
  expect(crossOrigin.status()).toBe(400);
  expect(await crossOrigin.json()).toEqual({ error: { code: "invalid_request" } });
});
