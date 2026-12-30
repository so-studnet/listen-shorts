"use client";
/**
 * 設定の「通知」：毎日の練習の声かけのオン・オフと、テスト通知。
 * 声かけは、その日（午前4時区切り）にまだ1本も解いていなければ、8時〜19時の間の
 * 日ごとにランダムな時刻に1回だけ届く（送るのは Supabase の Edge Function）。
 */
import { useEffect, useState } from "react";
import { NUDGE_WINDOW } from "@/lib/domain/constants";
import {
  disablePush,
  enablePush,
  pushSupport,
  pushWanted,
  sendTestPush,
  syncPush,
  type PushSupport,
} from "@/lib/push/subscribe";
import { getSupabase } from "@/lib/supabase/client";
import { useAuth } from "@/lib/supabase/use-auth";
import { useHydrated } from "@/lib/use-hydrated";
import { secondaryBtn } from "./ui";

export function NotifySettings() {
  // 端末の機能を見るので、ブラウザで描画したあとだけ出す
  const hydrated = useHydrated();
  if (!hydrated) return null;
  return <Notify />;
}

function Notify() {
  const auth = useAuth();
  const [support] = useState<PushSupport>(() => pushSupport());
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const signedIn = auth.status === "signed-in";

  const [unsure, setUnsure] = useState(false);

  // 開くたびに、いまの購読をサーバーに登録し直して状態を決める。
  // 確かめられなかったときはオフと決めつけず、前にオンにしていればオンのまま見せ、画面に戻ったときにもう一度確かめる
  useEffect(() => {
    if (!signedIn || support !== "ok") return;
    let alive = true;
    const check = () =>
      syncPush(getSupabase())
        .catch(() => "unknown" as const)
        .then((state) => {
          if (!alive) return;
          setUnsure(state === "unknown");
          if (state === "unknown") {
            setOn(pushWanted());
            return;
          }
          setOn(state === "on");
          if (state === "lost")
            setMessage({
              ok: false,
              text:
                Notification.permission === "denied"
                  ? "iPhone の設定で通知がオフになっています。「設定 → 通知 → ListenShorts」で「通知を許可」をオンにしてから、スイッチを押してください"
                  : "iPhone 側で通知の登録が外れていました。スイッチを押してオンにし直してください",
            });
        });
    void check();
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [signedIn, support]);

  const toggle = async (next: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      if (next) {
        const err = await enablePush(getSupabase());
        if (err) setMessage({ ok: false, text: err });
        else {
          setOn(true);
          setUnsure(false);
          setMessage({ ok: true, text: "通知をオンにしました" });
        }
      } else {
        await disablePush(getSupabase());
        setOn(false);
        setMessage({ ok: true, text: "通知をオフにしました" });
      }
    } catch {
      setMessage({ ok: false, text: "うまくいきませんでした。通信状態を確かめてください" });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const n = await sendTestPush(getSupabase());
      setMessage(
        n > 0
          ? { ok: true, text: "テスト通知を送りました。数秒で届きます" }
          : { ok: false, text: "送り先の端末が見つかりませんでした。通知をオンにし直してください" },
      );
    } catch {
      setMessage({ ok: false, text: "テスト通知を送れませんでした" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2" data-testid="notify-settings">
      <h2 className="text-sm font-bold">通知</h2>
      {!signedIn ? (
        <p className="text-sm">通知を使うには、ログインが必要です。</p>
      ) : support === "needs-install" ? (
        <p className="rounded-xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
          iPhone では、ホーム画面に追加したアプリでだけ通知を使えます。下の「アプリとして使う」の手順でホーム画面に追加し、そのアイコンから開いて、ここで通知をオンにしてください。
        </p>
      ) : support === "unsupported" ? (
        <p className="text-sm">この端末・ブラウザでは通知を使えません。</p>
      ) : (
        <>
          <label className="flex min-h-12 items-center justify-between gap-3 text-sm">
            🔔 毎日の練習の声かけ
            <input
              type="checkbox"
              role="switch"
              className="h-6 w-11 accent-sky-600"
              checked={on === true}
              disabled={busy || on === null}
              onChange={(e) => void toggle(e.target.checked)}
            />
          </label>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            その日まだ1本も解いていなければ、{NUDGE_WINDOW.startHour}時〜{NUDGE_WINDOW.endHour}
            時の間のどこか（毎日変わります）に1回だけ知らせます。解いた日は届きません。連続記録が途切れそうなときの合図にもなります。
          </p>
          {unsure && (
            <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="notify-unsure">
              通知の状態をサーバーと確かめられませんでした（通信状態を確かめてください）。前の設定のまま表示しています。
            </p>
          )}
          {on && (
            <button className={secondaryBtn} onClick={() => void test()} disabled={busy}>
              🔔 テスト通知を送る
            </button>
          )}
        </>
      )}
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`rounded-xl p-3 text-sm ${message.ok ? "bg-emerald-100 dark:bg-emerald-900" : "bg-rose-100 dark:bg-rose-900"}`}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
