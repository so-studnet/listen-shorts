import { describe, expect, it } from "vitest";
import sample from "@/data/sample-pack.json";
import { validatePack, type Pack } from "@/lib/domain/pack";
import { dollarTag, packUpsertSql } from "./pack-sql";

const pack = (validatePack(sample) as { ok: true; pack: Pack }).pack;
const USER = "11111111-1111-1111-1111-111111111111";

describe("packUpsertSql", () => {
  it("パックを入れ（同じ ID は置き換え）、消えた問題を復習から外す SQL", () => {
    const sql = packUpsertSql(pack, USER, "2026-12-08T00:00:00.000Z");
    expect(sql).toMatch(/^begin;/);
    expect(sql).toContain(`values ('${USER}', 'sample', $pack${"$"}`);
    expect(sql).toContain("on conflict (user_id, id) do update");
    expect(sql).toContain("'sample-c001-q1', 'sample-c001-q2'");
    expect(sql).toMatch(/commit;$/);
    // JSON はそのまま（' などを壊さない）
    const json = sql.slice(sql.indexOf("$pack$") + 6, sql.lastIndexOf("$pack$"));
    expect(JSON.parse(json)).toEqual(pack);
  });
  it("' を含む ID や文は壊れない", () => {
    const p = { ...pack, packId: "o-neil", title: "It's \"fine\"" };
    const sql = packUpsertSql(p, USER, "2026-12-08T00:00:00.000Z");
    expect(sql).toContain(`It's \\"fine\\"`);
  });
  it("中身に $pack$ があれば別の囲みにする", () => {
    expect(dollarTag("abc")).toBe("$pack$");
    expect(dollarTag("a $pack$ b")).toBe("$pack1$");
  });
  it("user_id が UUID でなければ作らない", () => {
    expect(() => packUpsertSql(pack, "'; drop table x; --", "2026-12-08T00:00:00.000Z")).toThrow();
  });
});
