"use client";
/**
 * 効果音と演出の設定（端末ごと。同期しない）。
 * 演出は、端末の「視差効果を減らす」（prefers-reduced-motion）がオンなら控えめにする。
 */
import { useSyncExternalStore } from "react";

export type FxPrefs = { sound: boolean; effects: boolean; volume: number };

export const PREFS_KEY = "listen-shorts:v1:fx";
const DEFAULT: FxPrefs = { sound: true, effects: true, volume: 0.6 };

let cached: FxPrefs | null = null;
const listeners = new Set<() => void>();

function read(): FxPrefs {
  if (cached) return cached;
  try {
    const raw = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? "null") as Partial<FxPrefs> | null;
    cached = {
      sound: typeof raw?.sound === "boolean" ? raw.sound : DEFAULT.sound,
      effects: typeof raw?.effects === "boolean" ? raw.effects : DEFAULT.effects,
      volume:
        typeof raw?.volume === "number" && raw.volume >= 0 && raw.volume <= 1
          ? raw.volume
          : DEFAULT.volume,
    };
  } catch {
    cached = DEFAULT;
  }
  return cached;
}

export function getFxPrefs(): FxPrefs {
  return typeof window === "undefined" ? DEFAULT : read();
}

export function setFxPrefs(next: Partial<FxPrefs>): void {
  cached = { ...read(), ...next };
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(cached));
  } catch {
    // 保存できなくても、この画面では効く
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useFxPrefs(): FxPrefs {
  return useSyncExternalStore(subscribe, getFxPrefs, () => DEFAULT);
}

/** 動きのある演出を出してよいか（設定がオンで、端末が動きを減らす設定でない）。 */
export function motionAllowed(): boolean {
  if (typeof window === "undefined") return false;
  if (!getFxPrefs().effects) return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
