"use client";
/**
 * 1本のクリップ：視聴 → クイズ → 結果。
 * 進行は src/lib/domain/quiz.ts の quizReducer。保存は onAnswer / onFinish で親に任せる。
 */
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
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
import { levelFromXp } from "@/lib/domain/level";
import { comboMultiplier } from "@/lib/domain/scoring";
import {
  correctPitch,
  isComboMilestone,
  praiseFor,
  starsFor,
} from "@/lib/domain/celebrate";
import { playSound } from "@/lib/fx/sound";
import { flashScreen, fireConfetti, showBanner } from "./fx/fx-layer";
import { ClearScreen } from "./clear-screen";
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
  /** 連続記録（解く前と後）。その日の最初の1本なら after = before + 1 */
  streak?: { before: number; after: number };
};

const VERDICT_LABEL = {
  correct: "正解！",
  close: "惜しい！（綴りミス）",
  wrong: "不正解",
} as const;

const VERDICT_ICON = { correct: "✅", close: "🟡", wrong: "❌" } as const;

/** 判定のパネルの色（下からせり上がる） */
const VERDICT_SHEET = {
  correct: "border-emerald-400 bg-emerald-100 dark:border-emerald-600 dark:bg-emerald-950",
  close: "border-amber-400 bg-amber-100 dark:border-amber-600 dark:bg-amber-950",
  wrong: "border-rose-400 bg-rose-100 dark:border-rose-600 dark:bg-rose-950",
} as const;

/** 判定のパネルの「次の問題」ボタンの色 */
const VERDICT_BUTTON = {
  correct: "bg-emerald-600 text-white active:bg-emerald-700",
  close: "bg-amber-400 text-zinc-900 active:bg-amber-500",
  wrong: "bg-rose-600 text-white active:bg-rose-700",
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
    flashScreen(r.verdict === "wrong" ? "bad" : "good");
    if (r.verdict === "correct") {
      playSound("correct", correctPitch(r.comboAfter));
      if (r.speedBonus > 0) setTimeout(() => playSound("speed"), 180);
      if (isComboMilestone(r.comboAfter))
        setTimeout(() => {
          playSound("combo");
          showBanner(`🔥 ${r.comboAfter} 連続！`, `×${comboMultiplier(r.comboAfter)}`);
          if (r.comboAfter >= 4) fireConfetti(0.4);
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
        <>
          {/* 文は上に見えたまま。判定は画面の下（タブバーの上）からせり上がるパネルに出す（Duolingo のように） */}
          <div className="flex flex-col gap-3 pb-80">
            <SentenceView text={sentence.text} span={span} blank={false} />
          </div>
          <div
            key={`fb-${item.itemId}`}
            className={`ls-sheet-up fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 rounded-t-3xl border-t-4 shadow-[0_-8px_30px_rgb(0_0_0/0.15)] ${VERDICT_SHEET[phase.result.verdict]}`}
            data-testid="feedback-sheet"
          >
            <div
              className={`mx-auto flex max-h-[55dvh] w-full max-w-md flex-col gap-3 overflow-y-auto px-5 pt-5 pb-4 ${phase.result.verdict === "wrong" ? "ls-shake" : ""}`}
            >
              <div className="relative flex items-center gap-4" role="status">
                <span className="ls-pop text-6xl leading-none" aria-hidden>
                  {VERDICT_ICON[phase.result.verdict]}
                </span>
                <div className="flex-1">
                  <p className="text-2xl font-black" data-testid="praise">
                    {praiseFor(phase.result.verdict, phase.result.comboAfter, state.index)}
                  </p>
                  <p className="text-base font-bold">
                    {VERDICT_LABEL[phase.result.verdict]}（+{phase.result.points}）
                  </p>
                  <p className="text-xs" data-testid="score-detail">
                    {scoreDetail(phase.result)}
                  </p>
                </div>
                {phase.result.points > 0 && (
                  <span
                    aria-hidden
                    className="ls-float-up pointer-events-none absolute -top-2 right-0 text-4xl font-black"
                  >
                    +{phase.result.points}
                  </span>
                )}
              </div>
              {phase.result.verdict !== "correct" && (
                <p className="text-sm">
                  あなたの答え：
                  <span className="font-mono">{phase.result.input}</span>
                </p>
              )}
              <p className="rounded-xl bg-white/60 p-3 text-sm dark:bg-black/30">
                💡 {item.note}
              </p>
              <div className="grid grid-cols-[auto_1fr] gap-2">
                <button
                  className="h-14 rounded-2xl border-2 border-current/30 px-3 text-sm font-semibold disabled:opacity-40"
                  onClick={() => player.playSegment(sentence.start, sentence.end)}
                  disabled={!player.ready || player.playing}
                  aria-label="もう一度聞く（無料）"
                >
                  🔁 もう一度
                </button>
                <button
                  className={`h-14 rounded-2xl text-lg font-black ${VERDICT_BUTTON[phase.result.verdict]}`}
                  onClick={goNext}
                  autoFocus
                >
                  {state.index + 1 < state.items.length ? "次の問題" : "結果を見る"}
                </button>
              </div>
            </div>
          </div>
        </>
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
  // 解き終えたら、まず全画面のクリア画面で盛り上げる。「続ける」で下の詳細を見る
  const [clearOpen, setClearOpen] = useState(true);

  return (
    <div className="flex flex-col gap-4" data-testid="result">
      {clearOpen && (
        <ClearScreen
          summary={{
            stars,
            points: s.points,
            questionPoints: s.questionPoints,
            lifeBonus: s.lifeBonus,
            livesLeft: s.livesLeft,
            maxCombo: s.maxCombo,
            correct: s.correct,
            total: s.total,
            retry: state.retry,
          }}
          rewards={rewards}
          onClose={() => setClearOpen(false)}
        />
      )}
      <div className="flex items-center justify-between rounded-xl bg-sky-100 p-4 dark:bg-sky-900">
        <div>
          <div className="text-2xl leading-none text-amber-500" aria-label={`星 ${stars} / 3`}>
            {"★".repeat(stars)}
            <span className="text-zinc-300 dark:text-zinc-600">{"★".repeat(3 - stars)}</span>
          </div>
          <div className="text-xs">獲得 XP{state.retry && "（再挑戦は半分）"}</div>
        </div>
        <div className="text-3xl font-black tabular-nums" data-testid="result-xp">
          +{s.points}
        </div>
      </div>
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
          className="flex flex-col gap-1 rounded-xl bg-emerald-100 p-3 dark:bg-emerald-900"
          data-testid="new-badges"
        >
          <div className="text-sm font-bold">🏅 バッジを獲得</div>
          {badges.map((b) => (
            <div key={b.id} className="text-sm">
              <span className="mr-1 inline-block text-xl">{b.icon}</span>
              {b.name}：{b.description}
            </div>
          ))}
        </div>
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-zinc-100 p-3 dark:bg-zinc-800">
      <div className="text-xs text-zinc-600 dark:text-zinc-400">{label}</div>
      <div className="text-xl font-bold">{value}</div>
    </div>
  );
}
