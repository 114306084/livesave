import { expect, test } from "@playwright/test";

test("renders the LiveSave shell", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "LiveSave" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hant");
});
