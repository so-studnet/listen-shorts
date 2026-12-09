"use client";
/**
 * 1本のクリップ：視聴 → クイズ → 結果。
 * 進行は src/lib/domain/quiz.ts の quizReducer。保存は onAnswer / onFinish で親に任せる。
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { sentenceOf } from "@/lib/domain/catalog";
import { LIVES, SPEED_BONUS } from "@/lib/domain/constants";
import type { Clip, Item, Pack } from "@/lib/domain/pack";
import {
  activeElapsedMs,
  initQuiz,
  quizReducer,
  sentenceReplayCost,
  summarize,
  type QuestionResult,
  type QuizState,
  type QuizSummary,
} from "@/lib/domain/quiz";
import type { BadgeDef } from "@/lib/domain/badges";
import { gaugeSegments, levelFromXp } from "@/lib/domain/level";
import { comboMultiplier } from "@/lib/domain/scoring";
import {
  correctPitch,
  isComboMilestone,
  praiseFor,
  starsFor,
} from "@/lib/domain/celebrate";
import { motionAllowed } from "@/lib/fx/prefs";
import { playSound } from "@/lib/fx/sound";
import { fireConfetti, showBanner } from "./fx/fx-layer";
import { findAnswerSpan, wordCount } from "@/lib/domain/text";
import { useSegmentPlayer } from "@/lib/youtube/use-segment-player";
import { ChoiceInput, ClozeInput, OrderInput } from "./answer-inputs";
import { SentenceView } from "./sentence-view";
import { primaryBtn, secondaryBtn } from "./ui";

type Props = {
  pack: Pack;
  clip: Clip;
  /** 開いたときのコンボ（クリップをまたいで続く） */
  initialCombo: number;
  retry: boolean;
  onAnswer: (item: Item, result: QuestionResult) => void;
  onFinish: (summary: QuizSummary) => void;
  onNext: () => void;
  /** クイズ中（スワイプで次へ行かせたくない間）は true */
  onLockChange?: (locked: boolean) => void;
  /** 解き終えたあとのご褒美（親が保存のときに計算する） */
  rewards?: Rewards | null;
  /** 途中から再開するときの状態（なければ視聴から始める） */
  initialState?: QuizState;
  /** 状態が変わるたびに呼ぶ（途中経過の保存に使う） */
  onStateChange?: (state: QuizState) => void;
};

export type Rewards = {
  xpBefore: number;
  xpAfter: number;
  badges: BadgeDef[];
};

const VERDICT_LABEL = {
  correct: "正解！",
  close: "惜しい！（綴りミス）",
  wrong: "不正解",
} as const;

const VERDICT_ICON = { correct: "✅", close: "🟡", wrong: "❌" } as const;

const VERDICT_STYLE = {
  correct: "bg-emerald-100 dark:bg-emerald-900",
  close: "bg-amber-100 dark:bg-amber-900",
  wrong: "bg-rose-100 dark:bg-rose-900",
} as const;

const TYPE_PROMPT = {
  cloze: "聞こえた語を入力",
  choice: "聞こえた方を選ぶ",
  order: "聞こえた順に並べる",
} as const;

/** 問題の表示中だけ、250ms ごとに現在時刻を更新する。 */
function useTicker(active: boolean): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 250);
    const first = setTimeout(tick, 0);
    return () => {
      clearInterval(id);
      clearTimeout(first);
    };
  }, [active]);
  return now;
}

export function ClipSession({
  pack,
  clip,
  initialCombo,
  retry,
  onAnswer,
  onFinish,
  onNext,
  onLockChange,
  rewards,
  initialState,
  onStateChange,
}: Props) {
  const [state, dispatch] = useReducer(
    quizReducer,
    clip,
    (c): QuizState => initialState ?? initQuiz(c, { combo: initialCombo, retry }),
  );
  const onStateChangeRef = useRef(onStateChange);
  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  });
  useEffect(() => {
    onStateChangeRef.current?.(state);
  }, [state]);
  // 途中から再開したときは、最初からクイズ中なのでスワイプを止める
  const resumedRef = useRef(initialState !== undefined);
  useEffect(() => {
    if (resumedRef.current) onLockChange?.(true);
    // 最初の1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [watched, setWatched] = useState(false);
  const [started, setStarted] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef(false);

  const onSegmentEnd = useCallback(() => setWatched(true), []);
  const onStop = useCallback(
    () => dispatch({ type: "playbackEnded", now: Date.now() }),
    [],
  );
  const player = useSegmentPlayer(containerRef, clip.videoId, clip.start, {
    onSegmentEnd,
    onStop,
  });

  const phase = state.phase;
  const now = useTicker(phase.kind === "question");
  const item = state.items[state.index] as Item | undefined;
  const sentence = item ? sentenceOf(clip, item.sid) : null;
  const span =
    item && sentence
      ? findAnswerSpan(sentence.text, item.answer, item.occurrence ?? 1)
      : null;

  const playWhole = () => {
    setStarted(true);
    player.playSegment(clip.start, clip.end);
  };
  const startQuiz = () => {
    player.stop();
    onLockChange?.(state.items.length > 0);
    dispatch({
      type: "startQuiz",
      now: Date.now(),
      seed: Math.floor(Math.random() * 2 ** 31),
    });
  };
  const replaySentence = () => {
    if (!sentence) return;
    if (sentenceReplayCost(state) > 0) playSound("lifeLost");
    dispatch({ type: "replaySentence", now: Date.now() });
    player.playSegment(sentence.start, sentence.end);
  };
  const replayWhole = () => {
    playSound("lifeLost");
    dispatch({ type: "replayWhole", now: Date.now() });
    player.playSegment(clip.start, clip.end);
  };
  /** 答えたときの音と演出（Duolingo のように、正解は明るく、コンボの節目は大きく） */
  const celebrateAnswer = (r: QuestionResult) => {
    if (r.verdict === "correct") {
      playSound("correct", correctPitch(r.comboAfter));
      if (r.speedBonus > 0) setTimeout(() => playSound("speed"), 180);
      if (isComboMilestone(r.comboAfter))
        setTimeout(() => {
          playSound("combo");
          showBanner(`🔥 ${r.comboAfter} 連続！`, `×${comboMultiplier(r.comboAfter)}`);
        }, 260);
    } else {
      playSound(r.verdict === "close" ? "close" : "wrong");
    }
  };

  const submit = (input: string) => {
    if (!item || phase.kind !== "question") return;
    player.stop();
    const action = { type: "submit", input, now: Date.now() } as const;
    const next = quizReducer(state, action);
    dispatch(action);
    const result = next.results[next.results.length - 1];
    if (result) {
      onAnswer(item, result);
      celebrateAnswer(result);
    }
  };
  const goNext = () => {
    player.stop();
    const action = { type: "next", now: Date.now() } as const;
    const next = quizReducer(state, action);
    dispatch(action);
    if (next.phase.kind === "result" && !finishedRef.current) {
      finishedRef.current = true;
      onLockChange?.(false);
      onFinish(summarize(next));
    }
  };

  // 文の聞き直しは、各問題の初回は無料
  const sentenceCost = sentenceReplayCost(state);
  const canReplay = (cost: number) =>
    player.ready && !player.playing && state.lives >= cost;

  return (
    <section className="flex flex-col gap-4" data-testid="clip-session">
      <header className="flex flex-col gap-1">
        <h2 className="text-base font-bold leading-snug">{clip.title}</h2>
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          {clip.channel}・{clip.accent}・難易度 {clip.difficulty}・
          {pack.title}
        </p>
      </header>

      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
        <div ref={containerRef} className="absolute inset-0" />
        {player.error && (
          <div
            role="alert"
            className="absolute inset-0 flex items-center justify-center bg-zinc-900 p-4 text-center text-sm text-white"
          >
            {player.error}
          </div>
        )}
      </div>

      {phase.kind !== "watching" && phase.kind !== "result" && (
        <Hud
          lives={state.lives}
          combo={state.combo}
          speedLeftMs={
            phase.kind === "question" && item
              ? SPEED_BONUS.limitMs[item.type] -
                activeElapsedMs(phase, Math.max(now, phase.shownAt))
              : null
          }
          paused={phase.kind === "question" && phase.playbackStartedAt !== null}
        />
      )}

      {phase.kind === "watching" && (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            字幕なしで1回聞きます。聞き終わったらクイズに進みます（
            {state.items.length} 問）。
          </p>
          {!started && !player.error && (
            <button
              className={primaryBtn}
              onClick={playWhole}
              disabled={!player.ready}
            >
              {player.ready ? "▶ タップして再生" : "プレーヤーを準備中…"}
            </button>
          )}
          {started && player.playing && (
            <p className="text-center text-sm">再生中…</p>
          )}
          {(watched || started || player.error) && (
            <button
              className={watched || player.error ? primaryBtn : secondaryBtn}
              onClick={startQuiz}
            >
              クイズへ進む
            </button>
          )}
        </div>
      )}

      {phase.kind === "question" && item && sentence && (
        <div className="flex flex-col gap-3" key={item.itemId}>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            問題 {state.index + 1} / {state.items.length}・
            {TYPE_PROMPT[item.type]}
          </p>
          <SentenceView text={sentence.text} span={span} blank />
          {item.type === "cloze" && (
            <ClozeInput
              answer={item.answer}
              words={wordCount(item.answer)}
              hintUsed={phase.hintUsed}
              onHint={() => {
                playSound("hint");
                dispatch({ type: "useHint" });
              }}
              onSubmit={submit}
            />
          )}
          {item.type === "choice" && (
            <ChoiceInput
              options={state.choices[item.itemId] ?? item.options}
              onSubmit={submit}
            />
          )}
          {item.type === "order" && (
            <OrderInput cards={state.cards[item.itemId] ?? []} onSubmit={submit} />
          )}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              className={`${secondaryBtn} text-sm`}
              onClick={replaySentence}
              disabled={!canReplay(sentenceCost)}
            >
              🔁 文を聞く（{sentenceCost === 0 ? "無料" : `❤️${sentenceCost}`}）
            </button>
            <button
              type="button"
              className={`${secondaryBtn} text-sm`}
              onClick={replayWhole}
              disabled={!canReplay(LIVES.fullReplayCost)}
            >
              📺 全体（❤️{LIVES.fullReplayCost}）
            </button>
          </div>
          {player.playing && (
            <p className="text-center text-sm">再生中…（時間は止まっています）</p>
          )}
        </div>
      )}

      {phase.kind === "feedback" && item && sentence && (
        <div
          className={`flex flex-col gap-3 ${phase.result.verdict === "wrong" ? "ls-shake" : ""}`}
          key={`fb-${item.itemId}`}
        >
          <div
            className={`ls-slide-up relative rounded-2xl p-4 ${VERDICT_STYLE[phase.result.verdict]}`}
            role="status"
          >
            <div className="flex items-center gap-3">
              <span className="ls-pop text-4xl leading-none" aria-hidden>
                {VERDICT_ICON[phase.result.verdict]}
              </span>
              <div className="flex-1">
                <p className="text-lg font-bold">
                  {VERDICT_LABEL[phase.result.verdict]}（+{phase.result.points}）
                </p>
                <p className="text-base font-bold" data-testid="praise">
                  {praiseFor(phase.result.verdict, phase.result.comboAfter, state.index)}
                </p>
                <p className="text-xs" data-testid="score-detail">
                  {scoreDetail(phase.result)}
                </p>
              </div>
            </div>
            {phase.result.points > 0 && (
              <span
                aria-hidden
                className="ls-float-up pointer-events-none absolute top-1 right-4 text-2xl font-black"
              >
                +{phase.result.points}
              </span>
            )}
          </div>
          <SentenceView text={sentence.text} span={span} blank={false} />
          {phase.result.verdict !== "correct" && (
            <p className="text-sm">
              あなたの答え：
              <span className="font-mono">{phase.result.input}</span>
            </p>
          )}
          <p className="rounded-xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
            💡 {item.note}
          </p>
          <button className={primaryBtn} onClick={goNext} autoFocus>
            {state.index + 1 < state.items.length ? "次の問題" : "結果を見る"}
          </button>
          <button
            className={secondaryBtn}
            onClick={() => player.playSegment(sentence.start, sentence.end)}
            disabled={!player.ready || player.playing}
          >
            🔁 もう一度聞く（無料）
          </button>
        </div>
      )}

      {phase.kind === "result" && (
        <ResultView
          clip={clip}
          state={state}
          rewards={rewards ?? null}
          onPlay={(s, e) => player.playSegment(s, e)}
          canPlay={player.ready && !player.playing}
          onNext={onNext}
        />
      )}
    </section>
  );
}

function scoreDetail(r: QuestionResult): string {
  if (r.verdict === "wrong") return "コンボが切れました";
  const parts: string[] = [];
  if (r.multiplier > 1) parts.push(`🔥コンボ×${r.multiplier}`);
  if (r.hintUsed) parts.push("ヒントで半分");
  if (r.speedBonus > 0) parts.push(`⚡スピード+${r.speedBonus}`);
  if (r.verdict === "close") parts.push("惜しいは半分・コンボは維持");
  return parts.join("・") || `${r.comboAfter} 連続正解`;
}

function Hud({
  lives,
  combo,
  speedLeftMs,
  paused,
}: {
  lives: number;
  combo: number;
  speedLeftMs: number | null;
  paused: boolean;
}) {
  const speedSec =
    speedLeftMs === null ? null : Math.max(0, Math.ceil(speedLeftMs / 1000));
  return (
    <div
      className="flex items-center justify-between rounded-xl bg-zinc-100 px-3 py-2 text-sm dark:bg-zinc-800"
      data-testid="hud"
    >
      <span aria-label={`ライフ ${lives}`} className="flex gap-0.5">
        {Array.from({ length: LIVES.perClip }, (_, i) =>
          i < lives ? (
            <span key={i}>❤️</span>
          ) : i === lives ? (
            // いちばん最近なくしたハートは、割れる動きをつける（ライフが変わるたびに動き直す）
            <span key={`${i}-${lives}`} className="ls-heart-break inline-block">
              💔
            </span>
          ) : (
            <span key={i}>🤍</span>
          ),
        )}
      </span>
      <span
        data-testid="combo"
        key={`combo-${combo}`}
        className={combo >= 2 ? "ls-pop inline-block font-bold" : ""}
      >
        {combo > 0
          ? `🔥 ${combo} 連続（×${comboMultiplier(combo)}）`
          : "🔥 0"}
      </span>
      {speedSec !== null && (
        <span
          data-testid="speed"
          className={
            speedSec === 0
              ? "text-zinc-400"
              : speedSec <= 3
                ? "font-bold text-rose-600 dark:text-rose-400"
                : ""
          }
        >
          ⚡ {speedSec === 0 ? "—" : `${speedSec}秒`}
          {paused && speedSec > 0 && "⏸"}
        </span>
      )}
    </div>
  );
}

function ResultView({
  clip,
  state,
  rewards,
  onPlay,
  canPlay,
  onNext,
}: {
  clip: Clip;
  state: QuizState;
  rewards: Rewards | null;
  onPlay: (start: number, end: number) => void;
  canPlay: boolean;
  onNext: () => void;
}) {
  const s = summarize(state);
  const rate = s.total ? Math.round((s.correct / s.total) * 100) : 0;
  const misses = state.results.filter((r) => r.verdict !== "correct");
  const lvBefore = rewards ? levelFromXp(rewards.xpBefore) : null;
  const lvAfter = rewards ? levelFromXp(rewards.xpAfter) : null;
  const levelUp = !!(lvBefore && lvAfter && lvAfter.level > lvBefore.level);
  const stars = starsFor(s.correct, s.total);
  const badges = rewards?.badges ?? [];
  const [overlay, setOverlay] = useState(false);

  // 結果画面の流れ：星 → XP の数え上げ → クリアの音 → レベルのゲージ → レベルアップの祝い → バッジ
  const [gaugeStart, setGaugeStart] = useState(false);
  const [gaugeDone, setGaugeDone] = useState(!rewards);

  // ゲージが伸び終わったら：レベルアップの全画面のお祝い、なければバッジの音
  const afterGauge = () => {
    setGaugeDone(true);
    if (levelUp) {
      setTimeout(() => {
        setOverlay(true);
        playSound("levelUp");
        fireConfetti(1.8);
      }, 250);
    } else if (badges.length > 0) {
      setTimeout(() => playSound("badge"), 250);
    }
  };

  // 星 → XP の数え上げ → クリアの音（全問正解なら紙吹雪）→ レベルのゲージが伸びる
  const seq = useResultSequence(stars, s.points, () => {
    playSound(stars === 3 ? "perfect" : "clear");
    if (stars === 3) fireConfetti(1);
    if (rewards) setTimeout(() => setGaugeStart(true), 350);
    else afterGauge();
  });

  return (
    <div className="flex flex-col gap-4" data-testid="result">
      {overlay && lvAfter && (
        <LevelUpOverlay
          level={lvAfter.level}
          title={lvAfter.title}
          newTitle={lvAfter.title !== lvBefore?.title}
          onClose={() => {
            setOverlay(false);
            if (badges.length > 0) playSound("badge");
          }}
        />
      )}
      <div className="flex flex-col items-center gap-1 pt-2">
        <div
          className="flex gap-2 text-5xl leading-none"
          data-testid="stars"
          data-stars={stars}
          aria-label={`星 ${stars} / 3`}
        >
          {[0, 1, 2].map((i) =>
            i < seq.shownStars ? (
              <span key={i} className="ls-pop inline-block text-amber-400 drop-shadow">
                ★
              </span>
            ) : (
              <span key={i} className="text-zinc-300 dark:text-zinc-700">
                ★
              </span>
            ),
          )}
        </div>
        <p className="text-lg font-black" data-testid="result-title">
          {stars === 3
            ? "パーフェクト！"
            : stars === 2
              ? "よくできました！"
              : stars === 1
                ? "クリア！"
                : "次はもっと聞ける！"}
        </p>
      </div>
      <div className="rounded-xl bg-sky-100 p-4 text-center dark:bg-sky-900">
        <div className="text-xs">獲得 XP{state.retry && "（再挑戦は半分）"}</div>
        <div className="text-4xl font-black tabular-nums" data-testid="earned-xp">
          +{seq.xp}
        </div>
        <div className="text-xs">
          問題 {s.questionPoints} ＋ 残りライフ {s.livesLeft}×
          {LIVES.pointsPerRemainingLife}
          {state.retry && "÷2"} = {s.lifeBonus}
        </div>
      </div>
      {rewards && (
        <LevelGauge
          xpBefore={rewards.xpBefore}
          xpAfter={rewards.xpAfter}
          start={gaugeStart}
          onDone={afterGauge}
        />
      )}
      {/* レベルアップとバッジは、ゲージが伸び終わってから出す（先に結果がわからないように） */}
      {gaugeDone && (
        <>
      {levelUp && lvAfter && lvBefore && (
        <div
          className="rounded-xl bg-amber-100 p-3 text-center dark:bg-amber-900"
          data-testid="level-up"
        >
          <div className="text-lg font-bold">🎉 レベルアップ！ Lv {lvAfter.level}</div>
          {lvAfter.title !== lvBefore.title && (
            <div className="text-sm">新しい称号：{lvAfter.title}</div>
          )}
        </div>
      )}
      {badges.length > 0 && (
        <div
          className="ls-glow flex flex-col gap-1 rounded-xl bg-emerald-100 p-3 dark:bg-emerald-900"
          data-testid="new-badges"
        >
          <div className="text-sm font-bold">🏅 バッジを獲得</div>
          {badges.map((b) => (
            <div key={b.id} className="text-sm">
              <span className="ls-pop mr-1 inline-block text-xl">{b.icon}</span>
              {b.name}：{b.description}
            </div>
          ))}
        </div>
      )}
        </>
      )}
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="正答率" value={`${rate}%`} />
        <Stat label="正解" value={`${s.correct}/${s.total}`} />
        <Stat label="最大コンボ" value={String(s.maxCombo)} />
      </div>
      {misses.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-bold">間違えた問題</h3>
          {misses.map((r) => {
            const item = state.items.find((i) => i.itemId === r.itemId)!;
            const sentence = sentenceOf(clip, item.sid);
            return (
              <div
                key={r.itemId}
                className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700"
              >
                <SentenceView
                  text={sentence.text}
                  span={findAnswerSpan(
                    sentence.text,
                    item.answer,
                    item.occurrence ?? 1,
                  )}
                  blank={false}
                />
                {sentence.ja && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    {sentence.ja}
                  </p>
                )}
                <p className="text-sm">
                  あなたの答え：<span className="font-mono">{r.input}</span>（
                  {r.verdict === "close" ? "惜しい" : "不正解"}）
                </p>
                <p className="text-sm">💡 {item.note}</p>
                <button
                  className="h-12 rounded-xl border border-zinc-300 text-sm dark:border-zinc-600"
                  onClick={() => onPlay(sentence.start, sentence.end)}
                  disabled={!canPlay}
                >
                  🔁 この文を聞く
                </button>
              </div>
            );
          })}
        </div>
      )}
      <button className={primaryBtn} onClick={onNext}>
        次のクリップ ↑
      </button>
    </div>
  );
}

/**
 * 結果画面の出し方：星を1つずつ（音つき）→ XP を数え上げる（カチカチ音）→ onDone。
 * 演出がオフ・動きを減らす設定なら、すぐに最後の状態にする（音は onDone の分だけ）。
 */
function useResultSequence(stars: number, points: number, onDone: () => void) {
  const [instant] = useState(() => !motionAllowed());
  const [shownStars, setShownStars] = useState(instant ? stars : 0);
  const [xp, setXp] = useState(instant ? points : 0);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
    if (instant) {
      at(50, () => onDoneRef.current());
    } else {
      let t = 250;
      for (let i = 1; i <= stars; i++) {
        at(t, () => {
          setShownStars(i);
          playSound("star", i - 1);
        });
        t += 380;
      }
      const steps = 20;
      const dur = 800;
      for (let k = 1; k <= steps; k++) {
        at(t + (dur * k) / steps, () => {
          setXp(Math.round((points * k) / steps));
          if (k % 2 === 0) playSound("tick");
        });
      }
      at(t + dur + 150, () => onDoneRef.current());
    }
    return () => timers.forEach(clearTimeout);
    // 結果画面を開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { shownStars, xp };
}

/**
 * 結果画面のレベルのゲージ。start になったら、xpBefore の位置から xpAfter まで伸びる。
 * レベルをまたぐときは、満タンで「LEVEL UP!」→ 0 に戻って次のレベルで続きが伸びる。
 * 演出がオフ・動きを減らす設定なら、最後の状態をすぐに出す。
 */
function LevelGauge({
  xpBefore,
  xpAfter,
  start,
  onDone,
}: {
  xpBefore: number;
  xpAfter: number;
  start: boolean;
  onDone: () => void;
}) {
  const segs = useMemo(() => gaugeSegments(xpBefore, xpAfter), [xpBefore, xpAfter]);
  const last = segs.length - 1;
  const [instant] = useState(() => !motionAllowed());
  const [view, setView] = useState(() =>
    instant ? { i: last, xp: segs[last].toXp } : { i: 0, xp: segs[0].fromXp },
  );
  const [levelUps, setLevelUps] = useState(instant ? segs.filter((g) => g.levelUp).length : 0);
  const [done, setDone] = useState(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!start) return;
    // ゲージが見える位置までスクロールする（スマホでは動画の分だけ下にあるため）。
    // scrollIntoView は外側のフィードまでずらしてしまうので、いちばん近いスクロールする枠だけを動かす
    const box = boxRef.current;
    let scroller = box?.parentElement ?? null;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement;
    if (box && scroller) {
      const top =
        box.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop -
        (scroller.clientHeight - box.clientHeight) / 2;
      scroller.scrollTo({ top: Math.max(0, top), behavior: instant ? "auto" : "smooth" });
    }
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
        // 伸びる量に合わせて 0.4〜1.1 秒
        const dur = dist <= 0 ? 0 : 400 + 700 * (dist / g.span);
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
            timers.push(setTimeout(() => run(i + 1), 700));
          } else {
            timers.push(setTimeout(finish, 200));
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
  return (
    <div
      ref={boxRef}
      className="flex flex-col gap-1.5 rounded-xl bg-zinc-100 p-4 dark:bg-zinc-800"
      data-testid="result-gauge"
      data-done={done ? "yes" : "no"}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-base font-bold">
          Lv {g.level}
          <span className="ml-2 font-normal">{g.title}</span>
        </span>
        <span className="text-xs tabular-nums text-zinc-600 dark:text-zinc-400" data-testid="gauge-xp">
          {Math.round(view.xp)} / {g.span} XP
        </span>
      </div>
      <div
        className="relative h-4 overflow-hidden rounded-full bg-zinc-300 dark:bg-zinc-700"
        role="progressbar"
        aria-label="次のレベルまで"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full ${pct >= 100 ? "bg-amber-400" : "bg-sky-500"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex h-6 items-center justify-between text-xs">
        <span className="text-zinc-600 dark:text-zinc-400">
          次のレベルまで あと {Math.max(0, g.span - Math.round(view.xp))} XP
        </span>
        {levelUps > 0 && (
          <span
            key={levelUps}
            className="ls-pop rounded-full bg-amber-400 px-2 py-0.5 font-black text-zinc-900"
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
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 px-6"
    >
      <div className="ls-pop flex w-full max-w-sm flex-col items-center gap-3 rounded-3xl bg-[var(--background)] p-6 text-center shadow-2xl">
        <div className="text-6xl" aria-hidden>
          🎉
        </div>
        <div className="text-sm font-bold tracking-widest text-sky-700 dark:text-sky-300">
          LEVEL UP!
        </div>
        <div className="text-5xl font-black">Lv {level}</div>
        <div className="text-base">
          {newTitle ? "新しい称号：" : "称号："}
          <span className="font-bold">{title}</span>
        </div>
        <button className={primaryBtn} onClick={onClose} autoFocus>
          続ける
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-zinc-100 p-3 dark:bg-zinc-800">
      <div className="text-xs text-zinc-600 dark:text-zinc-400">{label}</div>
      <div className="text-xl font-bold">{value}</div>
    </div>
  );
}
