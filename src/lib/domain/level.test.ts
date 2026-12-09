import { describe, expect, it } from "vitest";
import { gaugeSegments, levelFromXp, titleFor, xpToNext } from "./level";

describe("level", () => {
  it("必要 XP は 500, 750, 1000, …", () => {
    expect([1, 2, 3].map(xpToNext)).toEqual([500, 750, 1000]);
  });
  it("XP からレベルを出す（境界）", () => {
    expect(levelFromXp(0)).toEqual({ level: 1, title: "見習いリスナー", xpInLevel: 0, xpForNext: 500 });
    expect(levelFromXp(499).level).toBe(1);
    expect(levelFromXp(500)).toMatchObject({ level: 2, xpInLevel: 0, xpForNext: 750 });
    expect(levelFromXp(1250)).toMatchObject({ level: 3, xpInLevel: 0 });
    expect(levelFromXp(-5).level).toBe(1);
  });
  it("Lv10 は約 13,500 XP", () => {
    expect(levelFromXp(13_499).level).toBe(9);
    expect(levelFromXp(13_500).level).toBe(10);
  });
  it("称号はレベルの下限で決まる", () => {
    expect(titleFor(2)).toBe("見習いリスナー");
    expect(titleFor(3)).toBe("耳ならし中");
    expect(titleFor(29)).toBe("字幕いらず");
    expect(titleFor(40)).toBe("ネイティブの耳");
  });
});

describe("gaugeSegments", () => {
  it("レベルが変わらなければ1区間", () => {
    expect(gaugeSegments(100, 340)).toEqual([
      { level: 1, title: "見習いリスナー", fromXp: 100, toXp: 340, span: 500, levelUp: false },
    ]);
  });
  it("レベルをまたぐところで区切る", () => {
    expect(gaugeSegments(0, 740)).toEqual([
      { level: 1, title: "見習いリスナー", fromXp: 0, toXp: 500, span: 500, levelUp: true },
      { level: 2, title: "見習いリスナー", fromXp: 0, toXp: 240, span: 750, levelUp: false },
    ]);
  });
  it("ちょうど次のレベルに届いたら、新しいレベルの 0 で終わる", () => {
    expect(gaugeSegments(400, 500).map((s) => [s.level, s.fromXp, s.toXp, s.levelUp])).toEqual([
      [1, 400, 500, true],
      [2, 0, 0, false],
    ]);
  });
  it("XP が増えていなくても1区間（伸びない）", () => {
    expect(gaugeSegments(600, 600)).toEqual([
      { level: 2, title: "見習いリスナー", fromXp: 100, toXp: 100, span: 750, levelUp: false },
    ]);
  });
  it("区切りが多すぎるときは、最初と最後だけにする", () => {
    const segs = gaugeSegments(0, 13_600, 4);
    expect(segs.map((s) => s.level)).toEqual([1, 8, 9, 10]);
    expect(segs[segs.length - 1]).toMatchObject({ level: 10, fromXp: 0, toXp: 100, levelUp: false });
  });
});
