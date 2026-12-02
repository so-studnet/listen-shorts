"use client";
/** 設定の「効果音と演出」：オン・オフ、音量、試し聞き。設定はこの端末だけに保存する。 */
import { setFxPrefs, useFxPrefs } from "@/lib/fx/prefs";
import { playSound, unlockAudio } from "@/lib/fx/sound";
import { fireConfetti, showBanner } from "./fx/fx-layer";
import { secondaryBtn } from "./ui";

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex min-h-12 items-center justify-between gap-3 text-sm">
      {label}
      <input
        type="checkbox"
        role="switch"
        className="h-6 w-11 accent-sky-600"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function FxSettings() {
  const prefs = useFxPrefs();
  return (
    <section className="flex flex-col gap-1" data-testid="fx-settings">
      <h2 className="text-sm font-bold">効果音と演出</h2>
      <Toggle label="🔊 効果音" checked={prefs.sound} onChange={(sound) => setFxPrefs({ sound })} />
      <label className="flex min-h-12 items-center justify-between gap-3 text-sm">
        音量
        <input
          type="range"
          min={0}
          max={1}
          step={0.1}
          value={prefs.volume}
          disabled={!prefs.sound}
          onChange={(e) => setFxPrefs({ volume: Number(e.target.value) })}
          className="w-40 accent-sky-600"
          aria-label="音量"
        />
      </label>
      <Toggle
        label="✨ 演出（紙吹雪・動き）"
        checked={prefs.effects}
        onChange={(effects) => setFxPrefs({ effects })}
      />
      <button
        className={secondaryBtn}
        onClick={() => {
          unlockAudio();
          playSound("correct", 2);
          setTimeout(() => {
            playSound("combo");
            showBanner("🔥 3 連続！", "×1.5");
          }, 300);
          setTimeout(() => {
            playSound("perfect");
            fireConfetti(1);
          }, 1100);
        }}
      >
        🎵 試してみる
      </button>
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        iPhone では、本体の消音スイッチがオンだと効果音が鳴らないことがあります（動画の音は鳴ります）。端末の「視差効果を減らす」がオンのときは、動きを控えめにします。
      </p>
    </section>
  );
}
