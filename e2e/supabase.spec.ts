import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FakeSupabase, PASSWORD, USER } from "./fake-supabase";

const fakeYouTube = readFileSync(path.join(__dirname, "fake-youtube.js"), "utf8");
const shots = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

async function login(page: Page, password = PASSWORD) {
  await page.getByLabel("メールアドレス").fill(USER.email);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
}

test("ログインして同期する：取り込み・保存・別の端末・エラーからの回復・ログアウト", async ({ browser }) => {
  const server = new FakeSupabase();

  // --- 端末1（ログイン前にブラウザ内に記録がある）---
  const ctx1 = await browser.newContext();
  await server.attach(ctx1);
  await ctx1.route("https://www.youtube.com/iframe_api", (r) =>
    r.fulfill({ contentType: "text/javascript", body: fakeYouTube }),
  );
  const local = {
    answers: [
      {
        id: "old-1", answeredAt: "2026-11-20T03:00:00.000Z", source: "feed", packId: "sample", clipId: "c001",
        itemId: "sample-c001-q1", type: "cloze", tags: ["l_r"], accent: "UK", difficulty: 2, input: "Alizona",
        verdict: "wrong", replays: 0, elapsedMs: 1000, hintUsed: false, speedBonus: 0, points: 0,
      },
    ],
  };
  await ctx1.addInitScript((data) => {
    if (!localStorage.getItem("listen-shorts:v1:data"))
      localStorage.setItem("listen-shorts:v1:data", JSON.stringify(data));
  }, local);
  const p1 = await ctx1.newPage();
  await p1.goto("/");

  // ログイン画面。まちがったパスワード
  await expect(p1.getByRole("heading", { name: "ListenShorts" })).toBeVisible();
  await expect(p1.getByRole("navigation", { name: "タブ" })).toHaveCount(0);
  await shot(p1, "27-login");
  await login(p1, "wrong");
  await expect(p1.getByText("メールアドレスかパスワードが違います")).toBeVisible();
  await login(p1);

  // このブラウザの記録を取り込むか聞かれる
  const banner = p1.getByRole("dialog", { name: "このブラウザの記録の取り込み" });
  await expect(banner).toContainText("解答 1 件");
  await shot(p1, "28-import");
  await banner.getByRole("button", { name: "取り込む" }).click();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => server.rows("ls_answers").map((r) => r.id)).toEqual(["old-1"]);
  expect(server.rows("ls_answers")[0].user_id).toBe(USER.id);

  // フィードで1問答えると、サーバーに保存される
  await p1.getByRole("button", { name: "▶ タップして再生" }).click();
  await p1.getByRole("button", { name: "クイズへ進む" }).click();
  await p1.getByLabel("答え").fill("Arizona");
  await p1.getByRole("button", { name: "答える" }).click();
  await expect.poll(() => server.rows("ls_answers").length).toBe(2);
  await expect.poll(() => server.rows("ls_progress")[0]?.combo).toBe(1);

  // 設定：アカウント
  await p1.getByRole("button", { name: "次の問題" }).click();
  await p1.getByRole("link", { name: /設定/ }).click();
  await expect(p1.getByText(`${USER.email} でログイン中`)).toBeVisible();
  await expect(p1.getByTestId("account-status")).toHaveText("✅ 同期済み");
  await shot(p1, "29-account");

  // --- 端末2：同じアカウントでログインすると、同じ記録が見える。取り込みは聞かれない ---
  const ctx2 = await browser.newContext();
  await server.attach(ctx2);
  const p2 = await ctx2.newPage();
  await p2.goto("/stats");
  await login(p2);
  await expect(p2.getByTestId("stats-xp")).toHaveText("120");
  await expect(p2.getByRole("dialog", { name: "このブラウザの記録の取り込み" })).toHaveCount(0);

  // 端末2でパックを読み込み、端末1で読み直すと出てくる
  const sample = JSON.parse(readFileSync(path.join(__dirname, "../src/data/sample-pack.json"), "utf8"));
  sample.packId = "mine";
  sample.title = "自分のパック";
  for (const c of sample.clips) for (const i of c.items) i.itemId = `mine-${i.itemId}`;
  await p2.getByRole("link", { name: /設定/ }).click();
  await p2.getByLabel("パックの JSON").fill(JSON.stringify(sample));
  await p2.getByRole("button", { name: "読み込む", exact: true }).click();
  await expect.poll(() => server.rows("ls_packs").map((r) => r.id)).toEqual(["mine"]);
  await p1.getByRole("button", { name: "🔄 サーバーから読み直す" }).click();
  await expect(p1.getByTestId("pack-mine")).toBeVisible();

  // --- 保存に失敗したら帯が出て、読み直すと消える ---
  server.failWrites = 1;
  await p1.getByRole("button", { name: "削除", exact: true }).click();
  await p1.getByRole("button", { name: "本当に削除" }).click();
  const syncAlert = p1.getByRole("alert").filter({ hasText: "同期できませんでした" });
  await expect(syncAlert).toBeVisible();
  // サーバーから読み直して正しい状態（パックは消えていない）に戻る
  await expect(p1.getByTestId("pack-mine")).toBeVisible();
  await shot(p1, "30-sync-error");
  await syncAlert.getByRole("button", { name: "読み直す" }).click();
  await expect(syncAlert).toHaveCount(0);
  await expect(p1.getByTestId("account-status")).toHaveText("✅ 同期済み");

  // --- ログアウト ---
  await p1.getByRole("button", { name: "ログアウト" }).click();
  await p1.getByRole("button", { name: "本当にログアウト" }).click();
  await expect(p1.getByLabel("メールアドレス")).toBeVisible();
  // この端末のキャッシュは消える
  const cacheKeys = await p1.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("listen-shorts:v1:cache:")));
  expect(cacheKeys).toEqual([]);

  await ctx1.close();
  await ctx2.close();
});

test("通知：オンにすると端末が登録され、テスト通知を送れる。オフで消える", async ({ browser }) => {
  const server = new FakeSupabase();
  const ctx = await browser.newContext();
  await server.attach(ctx);
  await fakePush(ctx);
  const page = await ctx.newPage();
  await page.goto("/settings");
  await login(page);
  const box = page.getByTestId("notify-settings");
  const sw = box.getByRole("switch", { name: /毎日の練習の声かけ/ });
  await expect(sw).toBeEnabled();
  await expect(sw).not.toBeChecked();
  await box.scrollIntoViewIfNeeded();
  await shot(page, "43-notify-off");

  // スイッチは登録が終わってからオンになる
  await sw.click();
  await expect(box.getByRole("status")).toHaveText("通知をオンにしました");
  await expect(sw).toBeChecked();
  await expect.poll(() => server.rows("ls_push_subscriptions").length).toBe(1);
  expect(server.rows("ls_push_subscriptions")[0]).toMatchObject({
    endpoint: "https://fcm.googleapis.com/fcm/send/fake-endpoint",
    user_id: USER.id,
    p256dh: "BPfakeP256dh",
    auth: "fakeAuth",
    time_zone: "Asia/Tokyo",
  });

  await box.getByRole("button", { name: "🔔 テスト通知を送る" }).click();
  await expect(box.getByRole("status")).toHaveText("テスト通知を送りました。数秒で届きます");
  expect(server.functionCalls).toEqual([{ test: true }]);
  await shot(page, "44-notify-on");

  // 開き直してもオンのまま
  await page.reload();
  await expect(page.getByTestId("notify-settings").getByRole("switch")).toBeChecked();

  await page.getByTestId("notify-settings").getByRole("switch").click();
  await expect(page.getByTestId("notify-settings").getByRole("status")).toHaveText("通知をオフにしました");
  await expect.poll(() => server.rows("ls_push_subscriptions").length).toBe(0);
  await ctx.close();
});

/** ヘッドレスのブラウザでは本物の通知を使えないので、通知の許可と購読を偽物にする */
async function fakePush(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    // 本物のブラウザと同じく、購読は読み込み直しても残る（localStorage に置く）
    const KEY = "__fakePushSub";
    class FakeNotification {
      // 一度許可したら読み込み直しても許可のまま（本物と同じ）
      static permission = localStorage.getItem("__fakePushPerm") ?? "default";
      static async requestPermission() {
        FakeNotification.permission = "granted";
        localStorage.setItem("__fakePushPerm", "granted");
        return "granted";
      }
    }
    Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
    const make = (key: number[]) => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/fake-endpoint",
      options: { applicationServerKey: new Uint8Array(key).buffer },
      toJSON() {
        return { endpoint: this.endpoint, keys: { p256dh: "BPfakeP256dh", auth: "fakeAuth" } };
      },
      async unsubscribe() {
        localStorage.removeItem(KEY);
        return true;
      },
    });
    PushManager.prototype.subscribe = async function (opts?: PushSubscriptionOptionsInit) {
      const key = Array.from(new Uint8Array(opts?.applicationServerKey as ArrayBuffer));
      localStorage.setItem(KEY, JSON.stringify(key));
      return make(key) as unknown as PushSubscription;
    };
    PushManager.prototype.getSubscription = async function () {
      const raw = localStorage.getItem(KEY);
      return (raw ? make(JSON.parse(raw)) : null) as unknown as PushSubscription | null;
    };
  });
}

/** 通知をオンにするところまで */
async function turnOnPush(page: Page) {
  const box = page.getByTestId("notify-settings");
  await box.getByRole("switch", { name: /毎日の練習の声かけ/ }).click();
  await expect(box.getByRole("status")).toHaveText("通知をオンにしました");
}

test("通知：サーバーの登録が消えていても、開くと登録し直してオンのまま", async ({ browser }) => {
  const server = new FakeSupabase();
  const ctx = await browser.newContext();
  await server.attach(ctx);
  await fakePush(ctx);
  const page = await ctx.newPage();
  await page.goto("/settings");
  await login(page);
  await turnOnPush(page);
  await expect.poll(() => server.rows("ls_push_subscriptions").length).toBe(1);

  // iPhone 側で宛先が変わったときのように、サーバーの記録だけがなくなる
  server.tables.ls_push_subscriptions = [];
  // 設定を開かなくても、アプリを開いただけで登録し直す
  await page.goto("/");
  await expect.poll(() => server.rows("ls_push_subscriptions").length).toBe(1);
  server.tables.ls_push_subscriptions = [];
  await page.goto("/settings");
  await expect(page.getByTestId("notify-settings").getByRole("switch")).toBeChecked();
  await expect.poll(() => server.rows("ls_push_subscriptions").length).toBe(1);
  await ctx.close();
});

test("通知：確かめられなかったときはオフにせず、そのことを出す。iPhone 側で外れたら知らせる", async ({ browser }) => {
  const server = new FakeSupabase();
  const ctx = await browser.newContext();
  await server.attach(ctx);
  await fakePush(ctx);
  const page = await ctx.newPage();
  await page.goto("/settings");
  await login(page);
  await turnOnPush(page);

  // サーバーに書き込めない（通信の失敗）：オンのまま、確かめられなかったと出す
  server.failPushWrites = 100;
  await page.reload();
  const box = page.getByTestId("notify-settings");
  await expect(box.getByTestId("notify-unsure")).toBeVisible();
  await expect(box.getByRole("switch")).toBeChecked();
  await box.scrollIntoViewIfNeeded();
  await shot(page, "45-notify-unsure");
  server.failPushWrites = 0;

  // iPhone 側で購読が外れた：オフにして、押し直すよう知らせる
  await page.evaluate(() => localStorage.removeItem("__fakePushSub"));
  await page.reload();
  await expect(box.getByRole("alert")).toHaveText("iPhone 側で通知の登録が外れていました。スイッチを押してオンにし直してください");
  await expect(box.getByRole("switch")).not.toBeChecked();
  await expect(box.getByTestId("notify-unsure")).toHaveCount(0);
  await box.scrollIntoViewIfNeeded();
  await shot(page, "46-notify-lost");
  await ctx.close();
});
