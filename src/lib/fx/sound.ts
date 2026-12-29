"use client";
/**
 * 効果音。音のファイルは使わず、Web Audio で合成する（権利の心配がなく、軽い）。
 * iPhone では、最初に画面に触れたときに AudioContext を起こす必要がある（unlockAudio）。
 * 鳴らした音の名前は window.__lsSounds に残す（画面のテストで確かめるため）。
 */
import { getFxPrefs } from "./prefs";

export type SoundName =
  | "tap"
  | "correct"
  | "close"
  | "wrong"
  | "combo"
  | "speed"
  | "lifeLost"
  | "hint"
  | "star"
  | "tick"
  | "clear"
  | "perfect"
  | "levelUp"
  | "badge"
  | "streak";

declare global {
  interface Window {
    __lsSounds?: string[];
    webkitAudioContext?: typeof AudioContext;
  }
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      return null;
    }
  }
  return ctx;
}

/** 画面に触れたときに呼ぶ。止まっている AudioContext を起こす。 */
export function unlockAudio(): void {
  const c = context();
  if (c && c.state === "suspended") void c.resume().catch(() => {});
}

/** 半音 n 個ぶん上げた周波数 */
const up = (hz: number, semitones: number) => hz * Math.pow(2, semitones / 12);

type Tone = {
  hz: number;
  /** 開始の遅れ（秒） */
  at?: number;
  /** 長さ（秒） */
  dur: number;
  type?: OscillatorType;
  gain?: number;
  /** 終わりの周波数（なめらかに変える） */
  toHz?: number;
};

function play(tones: Tone[]): void {
  const c = context();
  if (!c || !master) return;
  const now = c.currentTime + 0.01;
  master.gain.value = getFxPrefs().volume;
  for (const t of tones) {
    const osc = c.createOscillator();
    const g = c.createGain();
    const start = now + (t.at ?? 0);
    const peak = t.gain ?? 0.3;
    osc.type = t.type ?? "triangle";
    osc.frequency.setValueAtTime(t.hz, start);
    if (t.toHz) osc.frequency.exponentialRampToValueAtTime(t.toHz, start + t.dur);
    // 立ち上がりを速く、余韻を短く（クリック音を出さないよう 0 からは上げない）
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + t.dur);
    osc.connect(g).connect(master);
    osc.start(start);
    osc.stop(start + t.dur + 0.05);
  }
}

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const C6 = 1046.5;
const E6 = 1318.5;
const G6 = 1568;
const C7 = 2093;

/** 音の設計図。pitch は半音（正解の音をコンボで上げる） */
const SOUNDS: Record<SoundName, (pitch: number) => Tone[]> = {
  tap: () => [{ hz: 1400, dur: 0.04, type: "sine", gain: 0.12 }],
  // 明るい2音（ド→ミ）。コンボが続くほど高くなる
  correct: (p) => [
    { hz: up(C6, p), dur: 0.12, gain: 0.28 },
    { hz: up(E6, p), at: 0.08, dur: 0.22, gain: 0.3 },
  ],
  close: () => [
    { hz: G5, dur: 0.12, type: "sine", gain: 0.25 },
    { hz: E5, at: 0.1, dur: 0.18, type: "sine", gain: 0.22 },
  ],
  // 低く短い「ブッ」
  wrong: () => [
    { hz: 196, toHz: 140, dur: 0.28, type: "square", gain: 0.12 },
    { hz: 147, toHz: 110, at: 0.02, dur: 0.3, type: "sawtooth", gain: 0.06 },
  ],
  // きらきらの上昇アルペジオ
  combo: () =>
    [C6, E6, G6, C7].map((hz, i) => ({ hz, at: i * 0.055, dur: 0.16, type: "sine" as const, gain: 0.2 })),
  // しゅっと上がる
  speed: () => [{ hz: 600, toHz: 2200, dur: 0.18, type: "sine", gain: 0.16 }],
  lifeLost: () => [
    { hz: 440, toHz: 220, dur: 0.25, type: "triangle", gain: 0.22 },
  ],
  hint: () => [{ hz: 880, dur: 0.15, type: "sine", gain: 0.16 }],
  // 星：1つ目・2つ目・3つ目で音が上がる
  star: (p) => [
    { hz: up(G5, p * 4), dur: 0.18, gain: 0.26 },
    { hz: up(C6, p * 4), at: 0.05, dur: 0.22, type: "sine", gain: 0.16 },
  ],
  tick: () => [{ hz: 2400, dur: 0.025, type: "sine", gain: 0.06 }],
  clear: () =>
    [C5, E5, G5, C6].map((hz, i) => ({ hz, at: i * 0.09, dur: 0.22, gain: 0.24 })),
  perfect: () => [
    ...[C6, E6, G6].map((hz, i) => ({ hz, at: i * 0.07, dur: 0.2, type: "sine" as const, gain: 0.22 })),
    { hz: C7, at: 0.21, dur: 0.5, type: "sine", gain: 0.24 },
    { hz: G6, at: 0.21, dur: 0.5, type: "triangle", gain: 0.12 },
  ],
  // ファンファーレ（ド・ミ・ソ・ドの和音）
  levelUp: () => [
    { hz: C5, dur: 0.14, gain: 0.26 },
    { hz: E5, at: 0.12, dur: 0.14, gain: 0.26 },
    { hz: G5, at: 0.24, dur: 0.14, gain: 0.26 },
    { hz: C6, at: 0.36, dur: 0.7, gain: 0.26 },
    { hz: E6, at: 0.36, dur: 0.7, type: "sine", gain: 0.16 },
    { hz: G5, at: 0.36, dur: 0.7, type: "sine", gain: 0.16 },
  ],
  badge: () =>
    [G6, C7, E6, C7].map((hz, i) => ({ hz, at: i * 0.08, dur: 0.25, type: "sine" as const, gain: 0.18 })),
  // 連続記録：ぼっと燃え上がる音（下から上へ）＋明るい和音
  streak: () => [
    { hz: 220, toHz: 880, dur: 0.3, type: "sawtooth", gain: 0.08 },
    { hz: E5, at: 0.25, dur: 0.4, gain: 0.22 },
    { hz: G5, at: 0.25, dur: 0.4, type: "sine", gain: 0.16 },
    { hz: C6, at: 0.25, dur: 0.5, type: "sine", gain: 0.18 },
  ],
};

/** 効果音を鳴らす。設定でオフなら鳴らさない（記録だけ残す）。 */
export function playSound(name: SoundName, pitch = 0): void {
  if (typeof window === "undefined") return;
  (window.__lsSounds ??= []).push(name);
  if (!getFxPrefs().sound) return;
  try {
    play(SOUNDS[name](pitch));
  } catch {
    // 音が出なくても、アプリは動き続ける
  }
}
