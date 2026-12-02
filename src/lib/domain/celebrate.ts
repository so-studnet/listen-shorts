/**
 * 演出のための判定（純粋関数）：星の数、ほめ言葉、コンボの節目。
 * 音や動きそのものは src/lib/fx と src/components/fx。
 */
import type { Verdict } from "./answer";
import { COMBO_CELEBRATE_EVERY, COMBO_MULTIPLIERS, STAR_THRESHOLDS } from "./constants";
import type { ClipResult } from "./records";

/** 1本の結果の星（0〜3）。全問正解で3、正答率 70% 以上で2、40% 以上で1。 */
export function starsFor(correct: number, total: number): 0 | 1 | 2 | 3 {
  if (total <= 0) return 0;
  if (correct >= total) return 3;
  const rate = correct / total;
  if (rate >= STAR_THRESHOLDS.two) return 2;
  if (rate >= STAR_THRESHOLDS.one) return 1;
  return 0;
}

/** クリップ（packId/clipId）ごとの最高の星。 */
export function bestStars(results: readonly ClipResult[]): Map<string, number> {
  const best = new Map<string, number>();
  for (const r of results) {
    const key = `${r.packId}/${r.clipId}`;
    best.set(key, Math.max(best.get(key) ?? 0, starsFor(r.correct, r.total)));
  }
  return best;
}

/** コンボの節目か：倍率が上がった回（2・3・4連続）と、それ以降は5の倍数。 */
export function isComboMilestone(comboAfter: number): boolean {
  if (comboAfter < 2) return false;
  if (comboAfter <= COMBO_MULTIPLIERS.length) return true;
  return comboAfter % COMBO_CELEBRATE_EVERY === 0;
}

const PRAISE: Record<"correct" | "streak" | "close" | "wrong", readonly string[]> = {
  correct: ["すごい！", "完璧！", "いいね！", "その調子！", "ナイス！", "さすが！"],
  streak: ["止まらない！", "絶好調！", "耳が冴えてる！", "神がかってる！"],
  close: ["惜しい！あと一文字", "ほぼ正解！", "聞こえてる！綴りだけ"],
  wrong: ["ドンマイ！", "次はいける！", "いい練習になった！", "ここが伸びしろ！"],
};

/**
 * ほめ言葉。同じ言葉が続かないよう、何問目か（n）で順に選ぶ。
 * 4連続以上の正解では、勢いのある言葉にする。
 */
export function praiseFor(verdict: Verdict, comboAfter: number, n: number): string {
  const list =
    verdict === "correct"
      ? comboAfter >= COMBO_MULTIPLIERS.length
        ? PRAISE.streak
        : PRAISE.correct
      : PRAISE[verdict];
  return list[Math.abs(n) % list.length];
}

/** 正解の音の高さ（半音）。コンボが続くほど上がる（最大 +7）。 */
export function correctPitch(comboAfter: number): number {
  return Math.min(Math.max(comboAfter - 1, 0), 7);
}
