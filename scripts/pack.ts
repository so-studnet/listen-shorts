/**
 * クリップパック（JSON）を、アプリと同じ検査にかける。通れば Supabase に書き込む SQL を作る。
 *
 *   npm run pack -- check <パック.json>
 *   npm run pack -- sql <パック.json> --user <user_id> [--out <SQL の出力先>]
 *
 * 本物のパックはリポジトリに入れない（スクラッチパッドなどに置く）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parsePackJson, type Pack } from "@/lib/domain/pack";
import { packUpsertSql } from "@/lib/sync/pack-sql";

function usage(): never {
  console.error(
    "使い方:\n  npm run pack -- check <パック.json>\n  npm run pack -- sql <パック.json> --user <user_id> [--out <file.sql>]",
  );
  process.exit(2);
}

function summary(pack: Pack): string {
  const items = pack.clips.flatMap((c) => c.items);
  const count = (key: (i: (typeof items)[number]) => string) => {
    const m = new Map<string, number>();
    for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
    return [...m].map(([k, v]) => `${k} ${v}`).join("・");
  };
  const tags = new Map<string, number>();
  for (const i of items) for (const t of i.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
  return [
    `パック：${pack.title}（${pack.packId}・版 ${pack.version}）`,
    `クリップ：${pack.clips.length} 本（${pack.clips.map((c) => `${c.clipId} ${c.accent} 難易度${c.difficulty} ${(c.end - c.start).toFixed(0)}秒 ${c.items.length}問`).join(" / ")}）`,
    `問題：${items.length} 問（${count((i) => i.type)}）`,
    `タグ：${[...tags].map(([k, v]) => `${k} ${v}`).join("・")}`,
  ].join("\n");
}

const [cmd, file, ...rest] = process.argv.slice(2);
if (!cmd || !file || !["check", "sql"].includes(cmd)) usage();
const opt = (name: string) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};

const result = parsePackJson(readFileSync(file, "utf8"));
if (!result.ok) {
  console.error(`検査に通りませんでした（${result.errors.length} 件）`);
  for (const e of result.errors)
    console.error(`  ${e.line !== undefined ? `${e.line}行目 ` : ""}${e.path}：${e.message}`);
  process.exit(1);
}
console.log("検査に通りました");
console.log(summary(result.pack));
for (const w of result.warnings) console.log(`  注意：${w.line ? `${w.line}行目 ` : ""}${w.message}`);

if (cmd === "sql") {
  const user = opt("--user");
  if (!user) usage();
  const sql = packUpsertSql(result.pack, user, new Date().toISOString());
  const out = opt("--out");
  if (out) {
    writeFileSync(out, sql + "\n");
    console.log(`SQL を書き出しました：${out}`);
  } else {
    console.log(sql);
  }
}
