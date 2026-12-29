import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import {
  b64urlDecode,
  b64urlEncode,
  encryptPayload,
  generateVapidKeys,
  nudgeMessage,
  sendPush,
  vapidJwt,
} from "./webpush";

const require = createRequire(import.meta.url);
const ece = require("http_ece") as {
  decrypt: (b: Buffer, p: { version: string; privateKey: unknown; authSecret: string }) => Buffer;
};

/** ブラウザ側の購読（受け手の鍵）を作る */
function browserSubscription() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    sub: {
      endpoint: "https://web.push.apple.com/QGuQyavXutnMH_example",
      p256dh: b64urlEncode(ecdh.getPublicKey()),
      auth: b64urlEncode(auth),
    },
  };
}

describe("base64url", () => {
  it("行き来できる", () => {
    const b = new Uint8Array([0, 255, 62, 63, 1, 2, 3]);
    expect(b64urlDecode(b64urlEncode(b))).toEqual(b);
    expect(b64urlEncode(b)).not.toMatch(/[+/=]/);
  });
});

describe("encryptPayload（aes128gcm）", () => {
  it("別の実装（http_ece）で復号でき、元の文に戻る", async () => {
    const { ecdh, sub } = browserSubscription();
    const text = JSON.stringify({ title: "🗓️ 5日連続中！", body: "今日の1本で6日目" });
    const body = await encryptPayload(sub, new TextEncoder().encode(text));
    const plain = ece.decrypt(Buffer.from(body), {
      version: "aes128gcm",
      privateKey: ecdh,
      authSecret: sub.auth,
    });
    expect(plain.toString("utf8")).toBe(text);
    // 先頭：salt 16 + レコードの大きさ 4 + 鍵の長さ 1 + 送り手の公開鍵 65
    expect(body[20]).toBe(65);
  });
});

describe("vapidJwt（ES256）", () => {
  it("公開鍵で署名を確かめられ、aud は送り先のオリジン", async () => {
    const keys = await generateVapidKeys();
    expect(b64urlDecode(keys.publicKey)).toHaveLength(65);
    const jwt = await vapidJwt(keys, "https://fcm.googleapis.com/fcm/send/abc", "https://example.com", 1_000_000);
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(b64urlDecode(p)).toString())).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: 1_000_000 + 12 * 3600,
      sub: "https://example.com",
    });
    const pub = createPublicKey({ key: { ...keys.privateJwk, d: undefined }, format: "jwk" });
    const ok = verify("sha256", Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(b64urlDecode(s)));
    expect(ok).toBe(true);
  });
});

describe("sendPush", () => {
  it("決まりどおりのヘッダーで POST し、410 は無効として返す", async () => {
    const keys = await generateVapidKeys();
    const { ecdh, sub } = browserSubscription();
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: calls.length === 1 ? 201 : 410 });
    }) as unknown as typeof fetch;
    const r1 = await sendPush(sub, { title: "t" }, keys, "https://example.com", { fetch: fakeFetch, nowSec: 1 });
    const r2 = await sendPush(sub, { title: "t" }, keys, "https://example.com", { fetch: fakeFetch, nowSec: 1 });
    expect(r1).toEqual({ endpoint: sub.endpoint, status: 201, gone: false });
    expect(r2.gone).toBe(true);
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.Authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${keys.publicKey}$`));
    expect(h["Content-Encoding"]).toBe("aes128gcm");
    const plain = ece.decrypt(Buffer.from(calls[0].init.body as ArrayBuffer), {
      version: "aes128gcm",
      privateKey: ecdh,
      authSecret: sub.auth,
    });
    expect(JSON.parse(plain.toString())).toEqual({ title: "t" });
  });
});

describe("nudgeMessage", () => {
  it("連続記録があれば前に出す。復習があれば足す", () => {
    expect(nudgeMessage({ streak: 5, reviewDue: 3 })).toEqual({
      title: "🗓️ 5日連続中！",
      body: "今日の1本で 6日目。途切れる前に解こう 🎧 復習も 3 問あります。",
    });
    expect(nudgeMessage({ streak: 0, reviewDue: 0 })).toEqual({
      title: "今日の1本を解こう 🎧",
      body: "1本1分ほど。今日から連続記録を始めよう。",
    });
  });
});
