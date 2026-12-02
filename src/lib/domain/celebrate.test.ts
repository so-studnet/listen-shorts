import { describe, expect, it } from "vitest";
import { bestStars, correctPitch, isComboMilestone, praiseFor, starsFor } from "./celebrate";
import type { ClipResult } from "./records";

describe("starsFor", () => {
  it("全問正解で3、70%以上で2、40%以上で1、それ未満は0", () => {
    expect(starsFor(4, 4)).toBe(3);
    expect(starsFor(3, 4)).toBe(2);
    expect(starsFor(7, 10)).toBe(2);
    expect(starsFor(2, 4)).toBe(1);
    expect(starsFor(2, 5)).toBe(1);
    expect(starsFor(1, 4)).toBe(0);
    expect(starsFor(0, 0)).toBe(0);
  });
});

describe("bestStars", () => {
  it("同じクリップは最高の星", () => {
    const r = (id: string, clipId: string, correct: number): ClipResult => ({
      id, finishedAt: "t", packId: "p", clipId, source: "feed", total: 4, correct,
      points: 0, lifeBonus: 0, livesLeft: 0, maxCombo: 0,
    });
    const best = bestStars([r("a", "c1", 2), r("b", "c1", 4), r("c", "c2", 3)]);
    expect(best.get("p/c1")).toBe(3);
    expect(best.get("p/c2")).toBe(2);
    expect(best.get("p/c3")).toBeUndefined();
  });
});

describe("isComboMilestone", () => {
  it("倍率が上がる 2・3・4 連続と、それ以降は 5 の倍数", () => {
    expect([1, 2, 3, 4, 5, 6, 9, 10, 15].map(isComboMilestone)).toEqual([
      false, true, true, true, true, false, false, true, true,
    ]);
  });
});

describe("praiseFor / correctPitch", () => {
  it("判定ごとの言葉を順に選ぶ。4連続以上は勢いのある言葉", () => {
    expect(praiseFor("correct", 1, 0)).toBe("すごい！");
    expect(praiseFor("correct", 1, 1)).toBe("完璧！");
    expect(praiseFor("correct", 4, 0)).toBe("止まらない！");
    expect(praiseFor("wrong", 0, 0)).toBe("ドンマイ！");
    expect(praiseFor("close", 2, 4)).toBe("ほぼ正解！");
  });
  it("音の高さはコンボで上がり、7半音まで", () => {
    expect([0, 1, 2, 8, 20].map(correctPitch)).toEqual([0, 0, 1, 7, 7]);
  });
});
