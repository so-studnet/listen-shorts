/** レベル曲線と称号。仕様は docs/requirements.md の F4「XP とレベル」。 */
import { GAUGE_MAX_SEGMENTS, LEVEL_CURVE, TITLES } from "./constants";

/** レベル n から n+1 に上がるのに必要な XP。 */
export function xpToNext(level: number): number {
  return LEVEL_CURVE.base + LEVEL_CURVE.step * (level - 1);
}

export type LevelInfo = {
  level: number;
  title: string;
  /** このレベルに入ってからの XP */
  xpInLevel: number;
  /** 次のレベルまでに必要な XP（このレベルの幅） */
  xpForNext: number;
};

export function titleFor(level: number): string {
  let title: string = TITLES[0].title;
  for (const t of TITLES) if (level >= t.minLevel) title = t.title;
  return title;
}

export function levelFromXp(xp: number): LevelInfo {
  let level = 1;
  let rest = Math.max(0, Math.floor(xp));
  while (rest >= xpToNext(level)) {
    rest -= xpToNext(level);
    level++;
  }
  return { level, title: titleFor(level), xpInLevel: rest, xpForNext: xpToNext(level) };
}

export type GaugeSegment = {
  level: number;
  title: string;
  /** このレベルの中での、伸び始めと伸び終わりの XP */
  fromXp: number;
  toXp: number;
  /** このレベルの幅（次のレベルまでに必要な XP） */
  span: number;
  /** この区間の終わりでレベルが上がるか */
  levelUp: boolean;
};

/**
 * 結果画面のゲージの伸び方。xpBefore から xpAfter まで、レベルをまたぐところで区切る。
 * 例：0 → 740 なら [Lv1 0→500（レベルアップ）, Lv2 0→240]。
 * 区切りが多すぎるときは、最初と最後の GAUGE_MAX_SEGMENTS 個に縮める（途中は飛ばす）。
 */
export function gaugeSegments(
  xpBefore: number,
  xpAfter: number,
  max: number = GAUGE_MAX_SEGMENTS,
): GaugeSegment[] {
  const start = levelFromXp(Math.min(xpBefore, xpAfter));
  const end = levelFromXp(Math.max(xpBefore, xpAfter));
  const segs: GaugeSegment[] = [];
  for (let level = start.level; level <= end.level; level++) {
    const span = xpToNext(level);
    const fromXp = level === start.level ? start.xpInLevel : 0;
    const toXp = level === end.level ? end.xpInLevel : span;
    segs.push({
      level,
      title: titleFor(level),
      fromXp,
      toXp,
      span,
      levelUp: level < end.level,
    });
  }
  if (segs.length <= max) return segs;
  // 最初の1つと、最後の max-1 個
  return [segs[0], ...segs.slice(segs.length - (max - 1))];
}
