/**
 * 連続記録（ストリーク）：1日に1本以上クリップを解き終えた日が、何日続いているか。
 * 日付の区切りは午前4時（review.ts の logicalDayStart と同じ）。
 * 今日まだ解いていなくても、昨日まで続いていれば「続いている」（今日解けば +1）。
 */
import { logicalDayStart } from "./review";

/** その時刻が属する日（午前4時区切り）を "YYYY-MM-DD" で返す（端末の時刻）。 */
export function dayKey(at: Date): string {
  const d = logicalDayStart(at);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "YYYY-MM-DD" の前の日。 */
function prevDay(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d - 1, 12);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export type Streak = {
  /** いまの連続日数（今日解いていれば今日まで、まだなら昨日まで） */
  current: number;
  /** 今日もう解いたか */
  solvedToday: boolean;
  /** これまでの最長 */
  best: number;
};

/** 解き終えた日時（ISO 文字列）の一覧から、連続記録を出す。 */
export function streakOf(finishedAt: readonly string[], now: Date): Streak {
  const days = new Set(finishedAt.map((s) => dayKey(new Date(s))));
  const today = dayKey(now);
  const solvedToday = days.has(today);
  let current = 0;
  for (let k = solvedToday ? today : prevDay(today); days.has(k); k = prevDay(k)) current++;
  // 最長：日付の並びで数える
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let last: string | null = null;
  for (const k of sorted) {
    run = last !== null && prevDay(k) === last ? run + 1 : 1;
    best = Math.max(best, run);
    last = k;
  }
  return { current, solvedToday, best: Math.max(best, current) };
}

/** これまでの最長の連続日数（いまの日時によらない）。 */
export function bestStreak(finishedAt: readonly string[]): number {
  return streakOf(finishedAt, new Date(0)).best;
}
