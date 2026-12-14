import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const fakeYouTube = readFileSync(path.join(__dirname, "fake-youtube.js"), "utf8");
const shots = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}
const sounds = (page: Page) => page.evaluate(() => window.__lsSounds ?? []);
const banners = (page: Page) => page.evaluate(() => window.__lsBanners ?? []);

async function start(page: Page) {
  await page.route("https://www.youtube.com/iframe_api", (route) =>
    route.fulfill({ contentType: "text/javascript", body: fakeYouTube }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "▶ タップして再生" }).click();
  await page.getByRole("button", { name: "クイズへ進む" }).click();
}

test("全問正解：正解の音・コンボの節目・星3つ・XP の数え上げ・紙吹雪・レベルアップ・バッジ", async ({ page }) => {
  await start(page);
  const answers = ["Arizona", "it was", "called a", "it was the"];
  for (const [i, a] of answers.entries()) {
    await page.getByLabel("答え").fill(a);
    await page.getByRole("button", { name: "答える" }).click();
    const status = page.getByRole("status");
    await expect(status).toContainText("正解！");
    await expect(page.getByTestId("praise")).not.toBeEmpty();
    await expect(page.getByTestId("feedback-sheet")).toBeVisible();
    if (i === 0) {
      await expect(page.getByTestId("fx-flash")).toBeAttached();
      await shot(page, "39-fx-sheet");
    }
    if (i === 1) {
      // 2連続：倍率が上がる節目
      await expect(page.getByTestId("fx-banner")).toContainText("🔥 2 連続！");
      await shot(page, "32-fx-combo");
    }
    await page.getByRole("button", { name: /次の問題|結果を見る/ }).click();
  }
  await expect.poll(() => banners(page)).toEqual(["🔥 2 連続！", "🔥 3 連続！", "🔥 4 連続！"]);

  // 結果：星が1つずつ出て、XP を数え上げる
  const stars = page.getByTestId("stars");
  await expect(stars).toHaveAttribute("data-stars", "3");
  await expect(page.getByTestId("result-title")).toHaveText("パーフェクト！");
  await expect(page.getByTestId("earned-xp")).toHaveText("+740");
  await expect(stars.locator(".text-amber-400")).toHaveCount(3);

  // レベルのゲージ：Lv1 の 0 から伸びて満タン → LEVEL UP! → Lv2 で 240 まで伸びる
  const gauge = page.getByTestId("result-gauge");
  await expect(page.getByTestId("gauge-levelup")).toHaveText("LEVEL UP!");
  await expect(page.getByTestId("gauge-xp")).toHaveText("240 / 750 XP");
  await expect(gauge).toContainText("Lv 2");
  await expect(gauge).toContainText("あと 510 XP");
  await expect(gauge).toHaveAttribute("data-done", "yes");

  // レベルアップの全画面のお祝い（ゲージが伸び終わってから）
  const overlay = page.getByTestId("level-up-overlay");
  await expect(overlay).toContainText("Lv 2");
  await shot(page, "33-fx-levelup");
  await overlay.getByRole("button", { name: "続ける" }).click();
  await expect(page.getByTestId("clear-badges")).toContainText("初クリア");
  await expect(page.getByTestId("clear-screen")).toHaveAttribute("data-stage", "badges");
  await shot(page, "34-fx-result");

  const s = await sounds(page);
  expect(s.filter((x) => x === "correct")).toHaveLength(4);
  expect(s.filter((x) => x === "combo")).toHaveLength(3);
  // 星3つ ＋ ゲージが満タンになったとき（LEVEL UP!）の1回
  expect(s.filter((x) => x === "star")).toHaveLength(4);
  expect(s).toContain("speed");
  expect(s).toContain("tick");
  // 順番：星 → 全問正解のファンファーレ → ゲージが伸びる音 → レベルアップ → バッジ
  const order = ["perfect", "speed", "levelUp", "badge"].map((n) => s.lastIndexOf(n));
  // ゲージが2区間（Lv1 → Lv2）伸びたので、伸びる音は解答中の分＋2回
  expect(s.filter((x) => x === "speed").length).toBeGreaterThanOrEqual(2);
  expect(s.indexOf("star")).toBeLessThan(s.lastIndexOf("perfect"));
  expect(order).toEqual([...order].sort((a, b) => a - b));

  // 「続ける」でクリア画面を閉じると、下に結果の詳細がある
  await page.getByTestId("clear-continue").click();
  await expect(page.getByTestId("result-xp")).toHaveText("+740");
  await shot(page, "38-fx-details");

  // フィードに最高の星が出る
  await page.getByRole("button", { name: "次のクリップ ↑" }).click();
  await page.reload();
  await expect(page.getByTestId("best-stars").first()).toBeAttached();
});

test("不正解・ライフ・ヒントの音。演出をオフにすると動きを止める", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "🔁 文を聞く（無料）" }).click();
  await expect(page.getByRole("button", { name: "🔁 文を聞く（❤️1）" })).toBeEnabled();
  await page.getByRole("button", { name: "🔁 文を聞く（❤️1）" }).click();
  await expect(page.getByLabel("ライフ 2")).toBeVisible();
  await expect(page.getByLabel("ライフ 2").getByText("💔")).toBeVisible();
  await page.getByRole("button", { name: /ヒント/ }).click();
  await page.getByLabel("答え").fill("Alizona");
  await page.getByRole("button", { name: "答える" }).click();
  await expect(page.getByRole("status")).toContainText("不正解");
  await shot(page, "35-fx-wrong");
  const s = await sounds(page);
  expect(s).toEqual(expect.arrayContaining(["lifeLost", "hint", "wrong"]));
  expect(s).not.toContain("correct");

  // 設定：演出をオフ
  await page.getByRole("link", { name: /設定/ }).click();
  const fx = page.getByTestId("fx-settings");
  await fx.getByRole("switch", { name: /演出/ }).uncheck();
  await expect(page.locator("html")).toHaveAttribute("data-fx", "off");
  await fx.getByRole("switch", { name: /効果音/ }).uncheck();
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("listen-shorts:v1:fx") ?? "{}"));
  expect(prefs).toMatchObject({ sound: false, effects: false });
  await shot(page, "36-fx-settings");
  // 演出オフでは中央の知らせを出さない
  await page.getByRole("button", { name: "🎵 試してみる" }).click();
  await page.waitForTimeout(400);
  await expect(page.getByTestId("fx-banner")).toHaveCount(0);
});

test("レベルのゲージが伸びていく途中のようす", async ({ page }) => {
  await start(page);
  for (const a of ["Arizona", "it was", "called a", "it was the"]) {
    await page.getByLabel("答え").fill(a);
    await page.getByRole("button", { name: "答える" }).click();
    await page.getByRole("button", { name: /次の問題|結果を見る/ }).click();
  }
  // LEVEL UP! が出た直後（Lv2 のゲージが伸び始めるところ）
  await expect(page.getByTestId("gauge-levelup")).toBeVisible();
  await page.getByTestId("result-gauge").scrollIntoViewIfNeeded();
  await shot(page, "37-fx-gauge");
});

test("クリア画面はスキップで最後まで飛ばせる", async ({ page }) => {
  await start(page);
  for (const a of ["Arizona", "it was", "called a", "it was the"]) {
    await page.getByLabel("答え").fill(a);
    await page.getByRole("button", { name: "答える" }).click();
    await page.getByRole("button", { name: /次の問題|結果を見る/ }).click();
  }
  await expect(page.getByTestId("clear-screen")).toBeVisible();
  await page.waitForTimeout(700);
  await shot(page, "40-fx-clear-intro");
  await page.getByRole("button", { name: "スキップ ›" }).click();
  // すぐに最後の状態（XP・ゲージ）になり、レベルアップへ進む
  await expect(page.getByTestId("earned-xp")).toHaveText("+740");
  await expect(page.getByTestId("level-up-overlay")).toBeVisible({ timeout: 1500 });
  await page.getByTestId("level-up-overlay").getByRole("button", { name: "続ける" }).click();
  await expect(page.getByTestId("gauge-xp")).toHaveText("240 / 750 XP");
  await page.getByTestId("clear-continue").click();
  await expect(page.getByTestId("clear-screen")).toHaveCount(0);
  // 音は二重に鳴らない
  const s = await sounds(page);
  expect(s.filter((x) => x === "levelUp")).toHaveLength(1);
  expect(s.filter((x) => x === "perfect")).toHaveLength(1);
});
