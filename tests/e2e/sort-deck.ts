import type { Page } from "@playwright/test";

/** Chooses files and imports all of them without sorting. */
export async function importAll(page: Page, files: Parameters<ReturnType<Page["getByLabel"]>["setInputFiles"]>[0]) {
  await page.getByLabel("選擇截圖").setInputFiles(files);
  await page.getByRole("button", { name: /全部交給 AI$/ }).click();
}
