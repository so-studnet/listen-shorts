import { describe, expect, it } from "vitest";
import { dayKey, streakOf } from "./streak";

// TZ=Asia/Tokyo（vitest.config.mts）
const jst = (s: string) => new Date(`${s}+09:00`).toISOString();
const now = new Date("2026-12-29T12:00:00+09:00");

describe("dayKey", () => {
  it("午前4時で日が変わる", () => {
    expect(dayKey(new Date("2026-12-29T03:59:00+09:00"))).toBe("2026-12-28");
    expect(dayKey(new Date("2026-12-29T04:00:00+09:00"))).toBe("2026-12-29");
  });
});

describe("streakOf", () => {
  it("何も解いていなければ 0", () => {
    expect(streakOf([], now)).toEqual({ current: 0, solvedToday: false, best: 0 });
  });
  it("今日まで3日続けた", () => {
    const r = streakOf([jst("2026-12-27T20:00:00"), jst("2026-12-28T09:00:00"), jst("2026-12-29T08:00:00")], now);
    expect(r).toEqual({ current: 3, solvedToday: true, best: 3 });
  });
  it("今日はまだでも、昨日まで続いていれば数える", () => {
    const r = streakOf([jst("2026-12-27T20:00:00"), jst("2026-12-28T09:00:00")], now);
    expect(r).toEqual({ current: 2, solvedToday: false, best: 2 });
  });
  it("おとといで止まっていたら 0（最長は残る）", () => {
    const r = streakOf([jst("2026-12-25T20:00:00"), jst("2026-12-26T20:00:00"), jst("2026-12-27T09:00:00")], now);
    expect(r).toEqual({ current: 0, solvedToday: false, best: 3 });
  });
  it("深夜2時に解いたのは前の日。同じ日に何本解いても1日", () => {
    const r = streakOf([jst("2026-12-28T10:00:00"), jst("2026-12-29T02:00:00"), jst("2026-12-29T09:00:00"), jst("2026-12-29T10:00:00")], now);
    expect(r).toEqual({ current: 2, solvedToday: true, best: 2 });
  });
  it("月・年をまたぐ", () => {
    const r = streakOf([jst("2026-12-31T10:00:00"), jst("2027-01-01T10:00:00")], new Date("2027-01-01T20:00:00+09:00"));
    expect(r.current).toBe(2);
  });
});
