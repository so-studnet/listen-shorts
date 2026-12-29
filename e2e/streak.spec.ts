import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const fakeYouTube = readFileSync(path.join(__dirname, "fake-youtube.js"), "utf8");
const shots = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

test("連続記録：昨日まで2日 → 今日1本解くと3日連続のお祝い", async ({ page }) => {
  await page.route("https://www.youtube.com/iframe_api", (route) =>
    route.fulfill({ contentType: "text/javascript", body: fakeYouTube }),
  );
  await page.clock.setFixedTime(new Date("2026-12-29T12:00:00+09:00"));
  const result = (id: string, at: string) => ({
    id, finishedAt: new Date(at).toISOString(), packId: "old", clipId: "c", source: "feed",
    total: 4, correct: 4, points: 400, lifeBonus: 0, livesLeft: 0, maxCombo: 0,
  });
  await page.addInitScript((data) => {
    if (!localStorage.getItem("listen-shorts:v1:data"))
      localStorage.setItem("listen-shorts:v1:data", JSON.stringify(data));
  }, {
    clipResults: [result("r1", "2026-12-27T20:00:00+09:00"), result("r2", "2026-12-28T21:00:00+09:00")],
  });
  await page.goto("/");

  const chip = page.getByTestId("streak");
  await expect(chip).toContainText("🗓️ 2日");
  await expect(chip).toContainText("今日まだ");
  await shot(page, "41-streak-chip");

  await page.getByRole("button", { name: "▶ タップして再生" }).click();
  await page.getByRole("button", { name: "クイズへ進む" }).click();
  for (const a of ["Arizona", "x", "x", "x"]) {
    await page.getByLabel("答え").fill(a);
    await page.getByRole("button", { name: "答える" }).click();
    await page.getByRole("button", { name: /次の問題|結果を見る/ }).click();
  }
  const streak = page.getByTestId("clear-streak");
  await expect(streak).toContainText("3日連続！");
  await shot(page, "42-streak-clear");
  expect(await page.evaluate(() => window.__lsSounds ?? [])).toContain("streak");
  await page.getByTestId("clear-continue").click();
  await expect(chip).toContainText("🗓️ 3日");
  await expect(chip).toContainText("今日OK");

  // 同じ日の2本目では、連続記録のお祝いは出ない
  await page.getByRole("button", { name: "次のクリップ ↑" }).click();
  await page.getByRole("button", { name: "▶ タップして再生" }).click();
  await page.getByRole("button", { name: "クイズへ進む" }).click();
  await page.getByLabel("答え").fill("there is a");
  await page.getByRole("button", { name: "答える" }).click();
  await page.getByRole("button", { name: "次の問題" }).click();
  for (let i = 0; i < 3; i++) {
    const choice = page.getByRole("group", { name: "選択肢" });
    if (await choice.isVisible()) await choice.getByRole("button").first().click();
    else if (await page.getByLabel("語のカード").isVisible()) {
      const cards = page.getByLabel("語のカード").getByRole("button");
      while ((await cards.count()) > 0) await cards.first().click();
      await page.getByRole("button", { name: "答える" }).click();
    } else {
      await page.getByLabel("答え").fill("x");
      await page.getByRole("button", { name: "答える" }).click();
    }
    await page.getByRole("button", { name: /次の問題|結果を見る/ }).click();
  }
  await expect(page.getByTestId("clear-screen")).toBeVisible();
  // 答え方によってはレベルが上がるので、そのときはレベルアップの画面を閉じる
  const levelUp = page.getByTestId("level-up-overlay");
  const cont = page.getByTestId("clear-continue");
  await expect(levelUp.or(cont)).toBeVisible({ timeout: 10_000 });
  if (await levelUp.isVisible()) await levelUp.getByRole("button", { name: "続ける" }).click();
  await expect(cont).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("clear-streak")).toHaveCount(0);
});

test("通知の設定：ログインしていなければ案内だけ", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByTestId("notify-settings")).toContainText("通知を使うには、ログインが必要です");
});
