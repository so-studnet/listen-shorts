"use client";
/**
 * 端末の通知（Web Push）の購読と、Supabase の ls_push_subscriptions への登録。
 * iPhone では、ホーム画面に追加したアプリでだけ使える（iOS 16.4 以上）。
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type PushSupport =
  | "ok"
  | "unsupported" // この端末・ブラウザでは使えない
  | "needs-install"; // iPhone の Safari：ホーム画面に追加すると使える

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  const nav = navigator as Navigator & { standalone?: boolean };
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches || nav.standalone === true;
  if (ios && !standalone) return "needs-install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return "unsupported";
  return "ok";
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
}

/** この端末が購読していて、サーバーにも登録されているか。 */
export async function isSubscribed(client: SupabaseClient): Promise<boolean> {
  if (pushSupport() !== "ok") return false;
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return false;
  const { data, error } = await client
    .from("ls_push_subscriptions")
    .select("endpoint")
    .eq("endpoint", sub.endpoint)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

/**
 * 通知をオンにする。必ずタップの中から呼ぶ（許可の確認を出すため）。
 * 失敗したら日本語の説明を返す。成功なら null。
 */
export async function enablePush(client: SupabaseClient): Promise<string | null> {
  const support = pushSupport();
  if (support === "needs-install")
    return "iPhone では、ホーム画面に追加したアプリから通知をオンにしてください";
  if (support !== "ok") return "この端末・ブラウザでは通知を使えません";
  const permission = await Notification.requestPermission();
  if (permission !== "granted")
    return "通知が許可されませんでした。iPhone の「設定 → 通知 → ListenShorts」で許可できます";
  const { data: publicKey, error: keyError } = await client.rpc("ls_push_public_key");
  if (keyError || !publicKey) return "通知の準備がまだできていません。少し待ってからやり直してください";
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // 鍵が変わっていたら購読し直す
  if (sub) {
    const current = sub.options.applicationServerKey;
    const want = urlBase64ToUint8Array(publicKey as string);
    const same =
      current &&
      new Uint8Array(current).length === want.length &&
      new Uint8Array(current).every((b, i) => b === want[i]);
    if (!same) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey as string) as BufferSource,
  });
  const json = sub.toJSON() as { endpoint: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.keys?.p256dh || !json.keys.auth) return "通知の登録に失敗しました";
  const { data: userData } = await client.auth.getUser();
  if (!userData.user) return "ログインが必要です";
  const { error } = await client.from("ls_push_subscriptions").upsert(
    {
      endpoint: json.endpoint,
      user_id: userData.user.id,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Tokyo",
    },
    { onConflict: "endpoint" },
  );
  if (error) return "通知の登録に失敗しました。通信状態を確かめてください";
  return null;
}

/** 通知をオフにする（この端末の購読をやめ、サーバーからも消す）。 */
export async function disablePush(client: SupabaseClient): Promise<void> {
  if (pushSupport() !== "ok") return;
  const sub = await (await registration()).pushManager.getSubscription();
  if (!sub) return;
  await client.from("ls_push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}

/** テスト通知を送ってもらう（ログイン中の本人の端末だけ）。届いた端末の数を返す。 */
export async function sendTestPush(client: SupabaseClient): Promise<number> {
  const { data, error } = await client.functions.invoke("ls-push-dispatch", { body: { test: true } });
  if (error) throw error;
  return (data as { sent?: number })?.sent ?? 0;
}
