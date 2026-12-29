// ListenShorts：通知を送る Supabase Edge Function（Deno）。
//
// 呼ばれ方は2つ：
// 1. pg_cron（10分ごと）：ヘッダー x-cron-secret が Vault の合言葉と一致したら、
//    ls_push_take_due() が返す「いま声かけする人」に送る（同じ日に二重には送らない）
// 2. アプリの設定の「テスト通知」：ログイン中の人の端末にだけ送る（Authorization の JWT で本人を確かめる）
//
// VAPID の鍵は、まだなければ最初に1回だけ作って ls_push_server に保存する（誰にも見せない）。
// 送り主の連絡先（subject）は ls_push_server.subject（SQL で設定する）。
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateVapidKeys,
  nudgeMessage,
  sendPush,
  type Subscription,
  type VapidKeys,
} from "./webpush.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

type ServerRow = { vapid_public: string; vapid_private: JsonWebKey; subject: string | null };
type DueRow = {
  sub_endpoint: string;
  sub_p256dh: string;
  sub_auth: string;
  sub_user_id: string;
  sub_streak: number;
  sub_review_due: number;
};

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function ensureKeys(admin: any): Promise<{ keys: VapidKeys; subject: string | null }> {
  const read = async () => {
    const { data, error } = await admin
      .from("ls_push_server")
      .select("vapid_public, vapid_private, subject")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    return data as ServerRow | null;
  };
  let row = await read();
  if (!row) {
    const k = await generateVapidKeys();
    // 同時に呼ばれても1つだけ残る（id = 1 の1行だけ）
    const { error } = await admin
      .from("ls_push_server")
      .upsert({ id: 1, vapid_public: k.publicKey, vapid_private: k.privateJwk }, {
        onConflict: "id",
        ignoreDuplicates: true,
      });
    if (error) throw error;
    row = await read();
  }
  if (!row) throw new Error("鍵を作れませんでした");
  return {
    keys: { publicKey: row.vapid_public, privateJwk: row.vapid_private },
    subject: row.subject,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST だけ受け付けます" });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json(503, { error: "Supabase の設定が見つかりません" });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  try {
    const { keys, subject } = await ensureKeys(admin);
    if (!subject) return json(503, { error: "送り主の連絡先（ls_push_server.subject）が未設定です", keysReady: true });
    const body = (await req.json().catch(() => ({}))) as { test?: boolean };
    const nowSec = Math.floor(Date.now() / 1000);
    const deps = { fetch, nowSec };

    // ---- テスト通知（ログイン中の本人の端末だけ）----
    if (body.test) {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: userData } = await admin.auth.getUser(token);
      const user = userData?.user;
      if (!user) return json(401, { error: "ログインが必要です" });
      const { data: subs, error } = await admin
        .from("ls_push_subscriptions")
        .select("endpoint, p256dh, auth")
        .eq("user_id", user.id);
      if (error) throw error;
      const results = [];
      for (const s of (subs ?? []) as Subscription[]) {
        const r = await sendPush(
          s,
          { title: "🔔 テスト通知", body: "ListenShorts の通知が届きました 🎧", url: "/", tag: "ls-test" },
          keys,
          subject,
          deps,
        );
        if (r.gone) await admin.from("ls_push_subscriptions").delete().eq("endpoint", s.endpoint);
        results.push({ status: r.status, gone: r.gone });
      }
      return json(200, { sent: results.filter((r) => r.status < 300).length, results });
    }

    // ---- 定期実行（pg_cron）----
    const secret = req.headers.get("x-cron-secret") ?? "";
    const { data: ok, error: secretError } = await admin.rpc("ls_push_check_secret", { p: secret });
    if (secretError) throw secretError;
    if (!ok) return json(401, { error: "合言葉が違います" });

    const { data: due, error } = await admin.rpc("ls_push_take_due");
    if (error) throw error;
    let sent = 0;
    let gone = 0;
    for (const d of (due ?? []) as DueRow[]) {
      const msg = nudgeMessage({ streak: d.sub_streak, reviewDue: d.sub_review_due });
      const r = await sendPush(
        { endpoint: d.sub_endpoint, p256dh: d.sub_p256dh, auth: d.sub_auth },
        { ...msg, url: "/", tag: "ls-nudge" },
        keys,
        subject,
        deps,
      );
      if (r.status < 300) sent++;
      if (r.gone) {
        gone++;
        await admin.from("ls_push_subscriptions").delete().eq("endpoint", d.sub_endpoint);
      }
    }
    return json(200, { due: (due ?? []).length, sent, gone });
  } catch (e) {
    console.error(e);
    return json(500, { error: e instanceof Error ? e.message : String(e) });
  }
});
