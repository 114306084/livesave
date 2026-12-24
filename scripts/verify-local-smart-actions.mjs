import { readFileSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const credentials = readFileSync(process.argv[2], "utf8").split("\n");
const read = (label) => credentials.find((line) => line.startsWith(label + " "))?.slice(label.length + 1);
const origin = "http://127.0.0.1:3187/";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  async function signIn() {
    await page.getByLabel("電子郵件").fill(read("電子郵件"));
    await page.getByLabel("密碼").fill(read("密碼"));
    await page.getByRole("button", { name: "登入", exact: true }).click();
  }
  async function verifyCards() {
    const library = page.getByRole("region", { name: "收藏庫" });
    for (const title of ["同名咖啡店", "公開競賽", "曙光旅館"]) {
      await expect(library.getByRole("button", { name: new RegExp(title) })).toBeVisible();
    }
    await expect(library.getByRole("link", { name: "在 Google Maps 搜尋" })).toBeVisible();
    await expect(library.getByRole("button", { name: "確認活動日期" })).toBeVisible();
    await expect(library.getByRole("link", { name: "擷取的 Agoda 訂房連結" })).toBeVisible();
  }
  await page.goto(origin);
  await signIn();
  await verifyCards();
  await page.reload();
  await verifyCards();
  await page.getByRole("button", { name: "登出" }).click();
  await expect(page.getByRole("button", { name: "登入", exact: true })).toBeVisible();
  await signIn();
  await verifyCards();
  console.log("PASS: sign-in, three demo cards, refresh, sign-out and repeat sign-in.");
} finally {
  await browser.close();
}
