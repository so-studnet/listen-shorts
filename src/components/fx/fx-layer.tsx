"use client";
/**
 * 画面全体に重ねる演出：紙吹雪と、中央に大きく出す知らせ（コンボの節目など）。
 * layout に1つだけ置き、どこからでも fireConfetti() / showBanner() で呼べる。
 * 最初に画面に触れたときに音を出せるようにする（iPhone の決まり）。
 */
import { useEffect, useRef, useState } from "react";
import { unlockAudio } from "@/lib/fx/sound";
import { motionAllowed, useFxPrefs } from "@/lib/fx/prefs";

type Banner = { id: number; text: string; sub?: string };
type Flash = { id: number; kind: "good" | "bad" };
type Listener = {
  confetti: (power: number) => void;
  banner: (b: Banner) => void;
  flash: (f: Flash) => void;
};

let listener: Listener | null = null;
let bannerId = 0;

/** 紙吹雪を出す。power は 1（ふつう）〜 2（盛大） */
export function fireConfetti(power = 1): void {
  if (!motionAllowed()) return;
  listener?.confetti(power);
}

let flashId = 0;

/** 画面のふちを一瞬光らせる（正解は緑、不正解は赤） */
export function flashScreen(kind: "good" | "bad"): void {
  if (!motionAllowed()) return;
  listener?.flash({ id: ++flashId, kind });
}

/** 画面の中央に、大きな知らせを一瞬出す */
export function showBanner(text: string, sub?: string): void {
  if (typeof window !== "undefined") (window.__lsBanners ??= []).push(text);
  if (!motionAllowed()) return;
  listener?.banner({ id: ++bannerId, text, sub });
}

declare global {
  interface Window {
    __lsBanners?: string[];
  }
}

type Particle = {
  x: number; y: number; vx: number; vy: number;
  r: number; color: string; rot: number; vr: number; life: number;
};
const COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#6250d6"];

export function FxLayer() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [flash, setFlash] = useState<Flash | null>(null);
  const prefs = useFxPrefs();

  // 演出のオン・オフを <html data-fx> に反映する（CSS の動きを止めるため）
  useEffect(() => {
    document.documentElement.dataset.fx = prefs.effects ? "on" : "off";
  }, [prefs.effects]);

  // 最初の操作で音を出せるようにする
  useEffect(() => {
    const onDown = () => unlockAudio();
    window.addEventListener("pointerdown", onDown, { capture: true });
    window.addEventListener("keydown", onDown, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", onDown, { capture: true });
      window.removeEventListener("keydown", onDown, { capture: true });
    };
  }, []);

  useEffect(() => {
    let particles: Particle[] = [];
    let raf = 0;
    const tick = () => {
      const canvas = canvasRef.current;
      const g = canvas?.getContext("2d");
      if (!canvas || !g) return;
      const w = (canvas.width = window.innerWidth);
      const h = (canvas.height = window.innerHeight);
      g.clearRect(0, 0, w, h);
      particles = particles.filter((p) => p.life > 0 && p.y < h + 20);
      for (const p of particles) {
        p.vy += 0.25;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.life -= 1;
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.rot);
        g.globalAlpha = Math.min(1, p.life / 30);
        g.fillStyle = p.color;
        g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
        g.restore();
      }
      raf = particles.length > 0 ? requestAnimationFrame(tick) : 0;
    };
    listener = {
      confetti: (power) => {
        const w = window.innerWidth;
        const n = Math.round(90 * power);
        for (let i = 0; i < n; i++) {
          const fromLeft = i % 2 === 0;
          particles.push({
            x: fromLeft ? w * 0.15 : w * 0.85,
            y: window.innerHeight * 0.65,
            vx: (fromLeft ? 1 : -1) * (2 + Math.random() * 6),
            vy: -(9 + Math.random() * 8) * Math.min(power, 1.5),
            r: 3 + Math.random() * 4,
            color: COLORS[i % COLORS.length],
            rot: Math.random() * Math.PI,
            vr: (Math.random() - 0.5) * 0.4,
            life: 110 + Math.random() * 50,
          });
        }
        if (!raf) raf = requestAnimationFrame(tick);
      },
      flash: (f) => {
        setFlash(f);
        setTimeout(() => setFlash((cur) => (cur?.id === f.id ? null : cur)), 650);
      },
      banner: (b) => {
        setBanners((list) => [...list, b]);
        setTimeout(() => setBanners((list) => list.filter((x) => x.id !== b.id)), 1300);
      },
    };
    return () => {
      listener = null;
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden
        className="pointer-events-none fixed inset-0 z-50"
      />
      {flash && (
        <div
          key={flash.id}
          aria-hidden
          data-testid="fx-flash"
          className="ls-flash pointer-events-none fixed inset-0 z-40"
          style={{
            boxShadow: `inset 0 0 70px 18px ${flash.kind === "good" ? "rgb(16 185 129 / 0.55)" : "rgb(244 63 94 / 0.55)"}`,
          }}
        />
      )}
      {banners.map((b) => (
        <div
          key={b.id}
          aria-hidden
          data-testid="fx-banner"
          className="ls-banner pointer-events-none fixed top-1/2 left-1/2 z-50 w-[86vw] max-w-sm rounded-3xl bg-gradient-to-br from-amber-300 to-orange-400 px-6 py-6 text-center text-zinc-900 shadow-2xl"
        >
          <div className="text-5xl font-black whitespace-nowrap">{b.text}</div>
          {b.sub && <div className="mt-1 text-2xl font-black">{b.sub}</div>}
        </div>
      ))}
    </>
  );
}
