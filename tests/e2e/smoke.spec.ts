import { expect, test } from "@playwright/test";

test("renders the LiveSave shell", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "LiveSave" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
});

test("import origin checks accept loopback and reject a different origin", async ({ request, baseURL }) => {
  const data = { expectedCount: 1 };
  const sameOrigin = await request.post("/api/imports", { data, headers: { origin: new URL(baseURL!).origin } });
  expect([401, 503]).toContain(sameOrigin.status());
  const crossOrigin = await request.post("/api/imports", { data, headers: { origin: "https://other.example" } });
  expect(crossOrigin.status()).toBe(400);
  expect(await crossOrigin.json()).toEqual({ error: { code: "invalid_request" } });
});
