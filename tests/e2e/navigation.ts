import type { Page } from "@playwright/test";

/** Presses a button of the main navigation. 確認 also carries the number of waiting drafts. */
export async function go(page: Page, name: "今天" | "加截圖" | "確認") {
  await page.getByRole("navigation", { name: "工作區" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
}

export async function openSetting(page: Page, name: "管理分類與集合" | "登出") {
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("button", { name }).click();
}
