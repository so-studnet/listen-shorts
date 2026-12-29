/**
 * Web Push の送信（VAPID の署名 RFC 8292 と、本文の暗号化 aes128gcm RFC 8291 / 8188）。
 * ライブラリを使わず、WebCrypto だけで組み立てる（Supabase の Edge Function（Deno）でも、
 * Node のテストでもそのまま動くように）。
 */

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** WebCrypto に渡すための ArrayBuffer（Uint8Array の範囲だけ） */
const buf = (u: Uint8Array): ArrayBuffer =>
  u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

export type VapidKeys = {
  /** 公開鍵（P-256、非圧縮 65 バイト）の base64url。ブラウザの購読に使う */
  publicKey: string;
  /** 秘密鍵の JWK */
  privateJwk: JsonWebKey;
};

/** VAPID の鍵を作る（最初の1回だけ。サーバーの表に保存する）。 */
export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey: b64urlEncode(raw), privateJwk };
}

/** VAPID の JWT（ES256）。aud は送り先のオリジン。 */
export async function vapidJwt(
  keys: VapidKeys,
  endpoint: string,
  subject: string,
  nowSec: number,
): Promise<string> {
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64urlEncode(
    enc.encode(
      JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: subject }),
    ),
  );
  const key = await crypto.subtle.importKey(
    "jwk",
    keys.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // WebCrypto の ECDSA の署名は r||s（64 バイト）で、JWS の ES256 の形と同じ
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${payload}`)),
  );
  return `${header}.${payload}.${b64urlEncode(sig)}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey("raw", buf(ikm), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: buf(salt), info: buf(info) },
      key,
      length * 8,
    ),
  );
}

export type Subscription = { endpoint: string; p256dh: string; auth: string };

/**
 * 本文を aes128gcm で暗号化する（RFC 8291）。
 * 戻り値はそのまま POST の本文にする（先頭に salt・レコードの大きさ・送り手の公開鍵が付く）。
 */
export async function encryptPayload(
  sub: Subscription,
  plaintext: Uint8Array,
  opts: { salt?: Uint8Array; senderKeys?: CryptoKeyPair } = {},
): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const sender =
    opts.senderKeys ??
    ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", sender.publicKey));
  const uaKey = await crypto.subtle.importKey(
    "raw",
    buf(uaPublic),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, sender.privateKey, 256),
  );
  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", buf(cek), "AES-GCM", false, ["encrypt"]);
  // 最後のレコードの印（0x02）を付けて、1つのレコードとして暗号化する
  const padded = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(nonce) }, aes, buf(padded)),
  );
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

export type SendResult = { endpoint: string; status: number; gone: boolean };

/** 1件送る。404・410 は購読がもう無効（gone）。 */
export async function sendPush(
  sub: Subscription,
  payload: unknown,
  keys: VapidKeys,
  subject: string,
  deps: { fetch: typeof fetch; nowSec: number },
): Promise<SendResult> {
  const body = await encryptPayload(sub, enc.encode(JSON.stringify(payload)));
  const jwt = await vapidJwt(keys, sub.endpoint, subject, deps.nowSec);
  const res = await deps.fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "21600",
      Urgency: "normal",
    },
    body: buf(body),
  });
  return { endpoint: sub.endpoint, status: res.status, gone: res.status === 404 || res.status === 410 };
}

export type NudgeTarget = { streak: number; reviewDue: number };

/** 毎日の声かけの通知の文。連続記録があればそれを前に出す。 */
export function nudgeMessage(t: NudgeTarget): { title: string; body: string } {
  const review = t.reviewDue > 0 ? `復習も ${t.reviewDue} 問あります。` : "";
  if (t.streak > 0)
    return {
      title: `🗓️ ${t.streak}日連続中！`,
      body: `今日の1本で ${t.streak + 1}日目。途切れる前に解こう 🎧 ${review}`.trim(),
    };
  return { title: "今日の1本を解こう 🎧", body: `1本1分ほど。今日から連続記録を始めよう。${review}`.trim() };
}
