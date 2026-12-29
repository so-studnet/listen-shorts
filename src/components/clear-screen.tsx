"use client";
/**
 * クリア画面（全画面）。1本を解き終えたときに、画面いっぱいで盛り上げる。
 * 流れ：星が1つずつ → XP を数え上げる → レベルのゲージが伸びる
 *      → （上がったら）レベルアップの全画面 → （取ったら）バッジのカード → 「続ける」
 * 途中で「スキップ」を押すと、最後の状態まで飛ばす。
 * 演出がオフ・動きを減らす設定なら、最初から最後の状態を出す（音はクリアの音などだけ）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { BadgeDef } from "@/lib/domain/badges";
import { LIVES } from "@/lib/domain/constants";
import { gaugeSegments, levelFromXp } from "@/lib/domain/level";
import { motionAllowed } from "@/lib/fx/prefs";
import { playSound } from "@/lib/fx/sound";
import { fireConfetti } from "./fx/fx-layer";
import { primaryBtn } from "./ui";

export type ClearSummary = {
  stars: 0 | 1 | 2 | 3;
  points: number;
  questionPoints: number;
  lifeBonus: number;
  livesLeft: number;
  maxCombo: number;
  correct: number;
  total: number;
  retry: boolean;
};

export type ClearRewards = {
  xpBefore: number;
  xpAfter: number;
  badges: BadgeDef[];
  /** 連続記録（その日の最初の1本で増えたときだけ after > before） */
  streak?: { before: number; after: number };
};

type Stage = "intro" | "gauge" | "levelup" | "streak" | "badges" | "done";

const TITLE = ["次はもっと聞ける！", "クリア！", "よくできました！", "パーフェクト！"] as const;

export function ClearScreen({
  summary,
  rewards,
  onClose,
}: {
  summary: ClearSummary;
  rewards: ClearRewards | null;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>("intro");
  const [skip, setSkip] = useState(false);
  const [reduced] = useState(() => !motionAllowed());
  const instant = reduced || skip;
  const lvBefore = rewards ? levelFromXp(rewards.xpBefore) : null;
  const lvAfter = rewards ? levelFromXp(rewards.xpAfter) : null;
  const levelUp = !!(lvBefore && lvAfter && lvAfter.level > lvBefore.level);
  const badges = rewards?.badges ?? [];
  const introDone = useRef(false);
  const gaugeDone = useRef(false);

  const streakUp = !!rewards?.streak && rewards.streak.after > rewards.streak.before;

  // レベルアップのあと：連続記録が伸びていれば大きく出してから（少しして自動で）バッジへ
  const afterLevel = () => {
    if (streakUp) {
      setStage("streak");
      playSound("streak");
      if (!instant) fireConfetti(0.8);
      setTimeout(toBadges, instant ? 0 : 1400);
    } else toBadges();
  };

  const toBadges = () => {
    if (badges.length > 0) {
      setStage("badges");
      playSound("badge");
    } else setStage("done");
  };

  const onIntroDone = () => {
    if (introDone.current) return;
    introDone.current = true;
    playSound(summary.stars === 3 ? "perfect" : "clear");
    if (summary.stars === 3) fireConfetti(1.2);
    setTimeout(() => (rewards ? setStage("gauge") : toBadges()), instant ? 0 : 350);
  };

  const onGaugeDone = () => {
    if (gaugeDone.current) return;
    gaugeDone.current = true;
    if (levelUp) {
      setTimeout(() => {
        setStage("levelup");
        playSound("levelUp");
        fireConfetti(2);
      }, instant ? 0 : 300);
    } else afterLevel();
  };

  const animating = stage === "intro" || stage === "gauge";
  const bg =
    summary.stars === 3
      ? "from-amber-100 via-amber-50 dark:from-amber-950 dark:via-zinc-950"
      : "from-sky-100 via-sky-50 dark:from-sky-950 dark:via-zinc-950";

  return (
    <div
      role="dialog"
      aria-label="クリア"
      data-testid="clear-screen"
      data-stage={stage}
      className={`ls-slide-up fixed inset-0 z-40 overflow-y-auto bg-gradient-to-b ${bg} to-[var(--background)]`}
    >
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col gap-5 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex h-10 justify-end">
          {animating && !instant && (
            <button
              className="h-10 rounded-full px-4 text-sm text-zinc-600 dark:text-zinc-300"
              onClick={() => setSkip(true)}
            >
              スキップ ›
            </button>
          )}
        </div>

        <Intro
          key={`intro-${instant}`}
          instant={instant}
          summary={summary}
          onDone={onIntroDone}
        />

        {rewards && (
          <Gauge
            key={`gauge-${instant}`}
            instant={instant}
            start={stage !== "intro"}
            xpBefore={rewards.xpBefore}
            xpAfter={rewards.xpAfter}
            onDone={onGaugeDone}
          />
        )}

        {streakUp && rewards?.streak && (stage === "streak" || stage === "badges" || stage === "done") && (
          <div
            className="ls-pop flex items-center gap-4 rounded-3xl bg-gradient-to-br from-orange-600 to-rose-600 p-5 text-white shadow-xl"
            data-testid="clear-streak"
          >
            <span className="text-6xl leading-none" aria-hidden>
              🗓️
            </span>
            <div>
              <div className="text-3xl font-black">{rewards.streak.after}日連続！</div>
              <div className="text-sm font-bold">
                {rewards.streak.after === 1 ? "今日から連続記録スタート。明日も1本解こう" : "今日の1本で記録を伸ばした。明日も続けよう"}
              </div>
            </div>
          </div>
        )}

        {(stage === "badges" || stage === "done") && badges.length > 0 && (
          <div className="flex flex-col gap-3" data-testid="clear-badges">
            <div className="text-center text-sm font-bold">🏅 バッジを獲得</div>
            {badges.map((b, i) => (
              <div
                key={b.id}
                className="ls-pop ls-glow flex items-center gap-4 rounded-2xl bg-[var(--background)] p-4 shadow-lg"
                style={{ animationDelay: `${i * 0.25}s` }}
              >
                <span className="text-5xl leading-none">{b.icon}</span>
                <div>
                  <div className="text-lg font-black">{b.name}</div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">{b.description}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-auto">
          {(stage === "badges" || stage === "done") && (
            <button
              className={`${primaryBtn} ls-pop h-14 text-lg`}
              onClick={onClose}
              data-testid="clear-continue"
              autoFocus
            >
              続ける
            </button>
          )}
        </div>
      </div>

      {stage === "levelup" && lvAfter && (
        <LevelUpOverlay
          level={lvAfter.level}
          title={lvAfter.title}
          newTitle={lvAfter.title !== lvBefore?.title}
          onClose={afterLevel}
        />
      )}
    </div>
  );
}

/** 星（大きく1つずつ）・見出し・XP の数え上げ。 */
function Intro({
  instant,
  summary,
  onDone,
}: {
  instant: boolean;
  summary: ClearSummary;
  onDone: () => void;
}) {
  const { stars, points } = summary;
  const [shownStars, setShownStars] = useState<number>(instant ? stars : 0);
  const [xp, setXp] = useState(instant ? points : 0);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
    if (instant) {
      at(30, () => onDoneRef.current());
    } else {
      let t = 350;
      for (let i = 1; i <= stars; i++) {
        at(t, () => {
          setShownStars(i);
          playSound("star", i - 1);
        });
        t += 420;
      }
      const steps = 24;
      const dur = 900;
      for (let k = 1; k <= steps; k++) {
        at(t + (dur * k) / steps, () => {
          setXp(Math.round((points * k) / steps));
          if (k % 2 === 0) playSound("tick");
        });
      }
      at(t + dur + 150, () => onDoneRef.current());
    }
    return () => timers.forEach(clearTimeout);
    // 開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rate = summary.total ? Math.round((summary.correct / summary.total) * 100) : 0;
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <p className="text-4xl font-black" data-testid="result-title">
        {TITLE[stars]}
      </p>
      <div
        className="flex items-end gap-3 leading-none"
        data-testid="stars"
        data-stars={stars}
        aria-label={`星 ${stars} / 3`}
      >
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={`inline-block ${i === 1 ? "text-8xl" : "text-7xl"} ${
              i < shownStars ? "ls-pop text-amber-400 drop-shadow-lg" : "text-zinc-300 dark:text-zinc-700"
            }`}
          >
            ★
          </span>
        ))}
      </div>
      <div className="flex flex-col items-center">
        <div className="text-xs font-bold tracking-widest text-zinc-600 dark:text-zinc-400">
          獲得 XP{summary.retry && "（再挑戦は半分）"}
        </div>
        <div className="text-7xl font-black tabular-nums" data-testid="earned-xp">
          +{xp}
        </div>
        <div className="text-xs text-zinc-600 dark:text-zinc-400">
          問題 {summary.questionPoints} ＋ 残りライフ {summary.livesLeft}×
          {LIVES.pointsPerRemainingLife}
          {summary.retry && "÷2"} = {summary.lifeBonus}
        </div>
      </div>
      <div className="grid w-full grid-cols-3 gap-2">
        <Chip label="正答率" value={`${rate}%`} />
        <Chip label="最大コンボ" value={`🔥${summary.maxCombo}`} />
        <Chip label="残りライフ" value={`❤️${summary.livesLeft}`} />
      </div>
    </div>
  );
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-[var(--background)] p-2 shadow-sm">
      <div className="text-[11px] text-zinc-600 dark:text-zinc-400">{label}</div>
      <div className="text-xl font-black">{value}</div>
    </div>
  );
}

/**
 * レベルのゲージ。start になったら、xpBefore の位置から xpAfter まで伸びる。
 * レベルをまたぐときは、満タンで「LEVEL UP!」→ 0 に戻って次のレベルで続きが伸びる。
 */
function Gauge({
  instant,
  start,
  xpBefore,
  xpAfter,
  onDone,
}: {
  instant: boolean;
  start: boolean;
  xpBefore: number;
  xpAfter: number;
  onDone: () => void;
}) {
  const segs = useMemo(() => gaugeSegments(xpBefore, xpAfter), [xpBefore, xpAfter]);
  const last = segs.length - 1;
  const [view, setView] = useState(() =>
    instant ? { i: last, xp: segs[last].toXp } : { i: 0, xp: segs[0].fromXp },
  );
  const [levelUps, setLevelUps] = useState(
    instant ? segs.filter((g) => g.levelUp).length : 0,
  );
  const [done, setDone] = useState(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (!start) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let raf = 0;
    let cancelled = false;
    const finish = () => {
      setDone(true);
      onDoneRef.current();
    };
    if (instant) {
      timers.push(setTimeout(finish, 0));
    } else {
      const run = (i: number) => {
        const g = segs[i];
        const dist = g.toXp - g.fromXp;
        // 伸びる量に合わせて 0.5〜1.3 秒
        const dur = dist <= 0 ? 0 : 500 + 800 * (dist / g.span);
        if (dur > 0) playSound("speed");
        const t0 = performance.now();
        const step = (t: number) => {
          if (cancelled) return;
          const k = dur === 0 ? 1 : Math.min(1, (t - t0) / dur);
          const eased = 1 - Math.pow(1 - k, 3);
          setView({ i, xp: g.fromXp + dist * eased });
          if (k < 1) {
            raf = requestAnimationFrame(step);
          } else if (g.levelUp) {
            playSound("star", 2);
            setLevelUps((n) => n + 1);
            fireConfetti(0.5);
            timers.push(setTimeout(() => run(i + 1), 800));
          } else {
            timers.push(setTimeout(finish, 250));
          }
        };
        raf = requestAnimationFrame(step);
      };
      run(0);
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
    };
    // start になったときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const g = segs[view.i];
  const pct = g.span > 0 ? Math.min(100, (view.xp / g.span) * 100) : 0;
  const full = pct >= 100;
  return (
    <div
      className={`flex flex-col gap-2 rounded-3xl bg-[var(--background)] p-5 shadow-lg ${start ? "" : "opacity-60"}`}
      data-testid="result-gauge"
      data-done={done ? "yes" : "no"}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-2xl font-black">
          Lv {g.level}
          <span className="ml-2 text-base font-bold">{g.title}</span>
        </span>
        <span className="text-sm tabular-nums text-zinc-600 dark:text-zinc-400" data-testid="gauge-xp">
          {Math.round(view.xp)} / {g.span} XP
        </span>
      </div>
      <div
        className="relative h-7 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700"
        role="progressbar"
        aria-label="次のレベルまで"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full ${full ? "bg-amber-400" : "bg-gradient-to-r from-sky-400 to-sky-600"}`}
          style={{ width: `${pct}%` }}
        />
        <div className="pointer-events-none absolute inset-x-3 top-1 h-1.5 rounded-full bg-white/40" />
      </div>
      <div className="flex min-h-9 items-center justify-between gap-2">
        <span className="text-sm text-zinc-600 dark:text-zinc-400">
          次のレベルまで あと {Math.max(0, g.span - Math.round(view.xp))} XP
        </span>
        {levelUps > 0 && (
          <span
            key={levelUps}
            className="ls-pop rounded-full bg-amber-400 px-3 py-1 text-lg font-black text-zinc-900 shadow"
            data-testid="gauge-levelup"
          >
            LEVEL UP!{levelUps > 1 && ` ×${levelUps}`}
          </span>
        )}
      </div>
    </div>
  );
}

/** レベルアップの全画面のお祝い。 */
function LevelUpOverlay({
  level,
  title,
  newTitle,
  onClose,
}: {
  level: number;
  title: string;
  newTitle: boolean;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-label="レベルアップ"
      data-testid="level-up-overlay"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 overflow-hidden bg-gradient-to-b from-amber-300 via-amber-200 to-orange-300 px-6 text-center text-zinc-900"
    >
      <div className="ls-rays pointer-events-none absolute top-1/2 left-1/2 size-[180vmax]" aria-hidden />
      <div className="relative flex w-full max-w-sm flex-col items-center gap-4">
        <div className="ls-pop text-7xl" aria-hidden>
          🎉
        </div>
        <div className="ls-pop text-4xl font-black tracking-widest">LEVEL UP!</div>
        <div className="ls-pop leading-none font-black drop-shadow-lg" style={{ animationDelay: "0.15s" }}>
          <span className="text-4xl">Lv </span>
          <span className="text-9xl">{level}</span>
        </div>
        <div className="text-lg">
          {newTitle ? "新しい称号" : "称号"}
          <div className="text-2xl font-black">{title}</div>
        </div>
        <button
          className="mt-4 h-14 w-full rounded-2xl bg-zinc-900 text-lg font-bold text-white active:bg-zinc-700"
          onClick={onClose}
          autoFocus
        >
          続ける
        </button>
      </div>
    </div>
  );
}
