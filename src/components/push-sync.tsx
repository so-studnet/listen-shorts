"use client";
/**
 * アプリを開いたとき（と、画面に戻ったとき）に、通知の購読をサーバーに登録し直す。
 * iPhone は購読の宛先を変えることがあるので、設定画面を開かなくても毎回いまの宛先で上書きする。
 * 画面には何も出さない。失敗しても次に開いたときにやり直す。
 */
import { useEffect } from "react";
import { pushSupport, pushWanted, syncPush } from "@/lib/push/subscribe";
import { getSupabase } from "@/lib/supabase/client";

export function PushSync() {
  useEffect(() => {
    if (pushSupport() !== "ok" || !pushWanted()) return;
    const run = () => void syncPush(getSupabase()).catch(() => undefined);
    run();
    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return null;
}
