/**
 * 検査済みのパックを、Supabase の ls_packs に直接書き込む SQL を作る。
 * Claude が Supabase の接続（MCP）の execute_sql で実行する（手順は docs/pack-format.md）。
 * アプリで読み込んだときと同じく、置き換えで消えた問題は復習キューから外す。
 */
import type { Pack } from "@/lib/domain/pack";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 中身に出てこない $タグ$ を選ぶ（JSON の中の文字で SQL が壊れないように）。 */
export function dollarTag(body: string): string {
  for (let i = 0; ; i++) {
    const tag = i === 0 ? "$pack$" : `$pack${i}$`;
    if (!body.includes(tag)) return tag;
  }
}

/** 文字列を SQL の文字列にする（' を重ねる）。 */
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function packUpsertSql(pack: Pack, userId: string, importedAt: string): string {
  if (!UUID.test(userId)) throw new Error(`user_id が UUID ではありません: ${userId}`);
  if (Number.isNaN(new Date(importedAt).getTime())) throw new Error("importedAt が日時ではありません");
  const json = JSON.stringify(pack);
  const tag = dollarTag(json);
  const itemIds = pack.clips.flatMap((c) => c.items.map((i) => i.itemId));
  return [
    "begin;",
    `insert into public.ls_packs (user_id, id, data, imported_at)`,
    `values (${lit(userId)}, ${lit(pack.packId)}, ${tag}${json}${tag}::jsonb, ${lit(importedAt)})`,
    `on conflict (user_id, id) do update set data = excluded.data, imported_at = excluded.imported_at;`,
    `delete from public.ls_review_entries`,
    `where user_id = ${lit(userId)} and pack_id = ${lit(pack.packId)}`,
    `  and item_id not in (${itemIds.map(lit).join(", ")});`,
    "commit;",
  ].join("\n");
}
