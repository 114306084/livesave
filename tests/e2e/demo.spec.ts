import { expect, test } from "@playwright/test";

test("lets a visitor browse, search and confirm without an account", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("link", { name: "不用登入，先看示範" }).click();
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole("button", { name: /看全部 11 張/ })).toBeVisible();

  await page.getByRole("searchbox", { name: "搜尋收藏" }).fill("台南的美食");
  await expect(page.getByRole("heading", { name: "台南的美食" })).toBeVisible();
  await expect(page.locator(".photo-card")).toHaveCount(3);
  await page.getByRole("button", { name: /山月拉麵/ }).click();
  await expect(page.getByRole("region", { name: "收藏內容" })).toContainText("240 元");
  await page.getByRole("button", { name: "內容沒問題" }).click();
  await expect(page.getByRole("button", { name: "內容沒問題" })).toHaveCount(0);

  await page.getByRole("button", { name: /^確認\s*2$/ }).click();
  await page.getByRole("button", { name: "確認並收藏" }).click();
  await expect(page.getByText("已確認並收藏草稿。")).toBeVisible();
  await page.getByRole("button", { name: "確認並收藏" }).click();
  await expect(page.getByText("都確認完了。")).toBeVisible();
  await page.getByRole("button", { name: "今天" }).click();
  await expect(page.getByRole("button", { name: /看全部 13 張/ })).toBeVisible();
  expect(errors).toEqual([]);
});
