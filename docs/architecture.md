# ListenShorts 設計

最終更新：2026-11-22（M8）。実装が変わったら更新する。

## 1. 技術構成

| 用途 | 使うもの | 理由 |
|---|---|---|
| 言語・画面 | TypeScript、Next.js 16（App Router）、React 19 | 画面とサーバー処理を1つのプロジェクトで書ける。前のアプリと同じ構成 |
| 見た目 | Tailwind CSS 4 | |
| 検証 | zod 4 | パックの検証と、保存データの読み込み |
| 単体テスト | Vitest | `src/lib/domain/` の純粋関数 |
| 画面のテスト | Playwright（`npm run e2e`） | スマホ幅（390×844、Chromium）で実際に操作して確かめる。YouTube の API は偽物に差し替える |
| 動画 | YouTube IFrame Player API（スクリプトを読み込んで使う。npm のパッケージは使わない） | 公式の埋め込みのみ |
| グラフ | ライブラリを使わず SVG で描く | 軽くするため。色は `globals.css` の `--viz-*`（ライト・ダークそれぞれ dataviz の検証スクリプトで確認） |
| 保存 | localStorage（M1〜）→ Supabase（M8〜） | |
| 公開 | Vercel（M1 からプレビューで使う） | GitHub に push するだけで公開される |

Next.js 16 は学習データと API が違う点がある。コードを書く前に `node_modules/next/dist/docs/` の該当の手引きを読む（`AGENTS.md`）。

## 2. ディレクトリ構成

```
src/
  app/                    画面（App Router）
    page.tsx              フィード（クイズ・結果もこの中）
    review/page.tsx       復習
    stats/page.tsx        記録
    settings/page.tsx     設定・パック管理
  components/             画面の部品
    home.tsx              フィード（縦スワイプ・絞り込み・1本ごとの保存とご褒美の計算）
    clip-session.tsx      1本のクリップ（視聴・クイズ・結果）
    review-view.tsx       復習（今日の件数、1問ずつ、まとめ）
    stats-view.tsx        記録（レベル、正答率の推移、アクセント別、バッジ）
    charts/               SVG のグラフ（line-chart：折れ線とツールチップ、stacked-bars：横棒）
    answer-inputs.tsx     穴埋め・聞き分け・並べ替えの解答欄
    tab-bar.tsx           下部のタブバー（layout.tsx に置く）
    fx/fx-layer.tsx       紙吹雪（canvas）・中央の知らせ・画面のふちの光。layout に1つ置き、fireConfetti() / showBanner() / flashScreen() で呼ぶ
    clear-screen.tsx      全画面のクリア画面（星・XP・レベルのゲージ・レベルアップ・バッジ。スキップ可）
    fx-settings.tsx       設定の「効果音と演出」
  lib/
    domain/               純粋関数（画面にも保存先にも依存しない）とテスト
      constants.ts        ゲームの数値（得点・コンボ・時間・ライフ・レベル曲線・復習の間隔）
      answer.ts           解答の正規化と判定
      pack.ts             パックのスキーマ（zod）と検証
      json-locate.ts      JSON を読みながら、各値の行番号を記録する（書き方の誤りは行・列と説明）
      scoring.ts          得点・コンボ・スピードボーナス・ライフの換算
      shuffle.ts          種つきの乱数とシャッフル（選択肢・カード）
      level.ts            レベル曲線と称号
      badges.ts           バッジの定義（データ）と判定
      review.ts           復習キュー（段と期日）、日付の区切り（午前4時）、復習の得点
      stats.ts            記録の集計（週・タグ・アクセント）
      quiz.ts             1本のクリップの進行（状態と遷移）
      text.ts             文の語への分割、answer の位置、ヒント
      records.ts          保存データ（AppData）の形と読み込み
      catalog.ts          出題するクリップの並び
      resume.ts           途中で閉じたクイズの保存の形と、再開（問題の並びが合わなければ捨てる）
      celebrate.ts        演出の判定（星の数、ほめ言葉、コンボの節目、正解の音の高さ）
      streak.ts           連続記録（1日1本以上、午前4時区切り）
    fx/                   効果音（sound.ts：Web Audio で合成）と、効果音・演出の設定（prefs.ts、端末ごと）
    store/                保存先（インターフェースと localStorage 実装、後で Supabase 実装）
    youtube/              IFrame Player API の読み込みと区間再生
  data/
    sample-pack.json      開発用のサンプルパック（架空の英文）
e2e/                      Playwright のテスト（fake-youtube.js：テスト用の偽の IFrame API）
docs/                     要件・設計・ロードマップ・パックの形式
scripts/check.sh          コミット前のチェック一式
```

## 3. データモデル

### パック（`docs/pack-format.md`）

読み込んだパックは、検証後の形（zod で型をつけたもの）のまま保存する。

### 保存データ（`AppData`）

```ts
type AppData = {
  packs: StoredPack[];          // 読み込んだパック（読み込んだ日時つき）
  answers: AnswerLog[];         // 解答1回ごとの記録（requirements F8）
  clipResults: ClipResult[];    // クリップ1本ごとの結果（lifeBonus を含む）
  progress: {
    combo: number;              // いまの連続正解数（M2）
    // xp・badges は M3 で足す。XP は answers.points と clipResults.lifeBonus の合計から計算する
  };
  review: ReviewEntry[];        // 復習キュー
  feedFilter: FeedFilter;       // フィードの絞り込み
};

type ReviewEntry = {
  itemId: string;
  packId: string;
  clipId: string;
  stage: number;                // 0..4（1日・3日・7日・14日・30日）。packId + itemId で1件
  dueAt: string;                // 次に出す日時（午前4時の区切りに合わせる、UTC の ISO 文字列）
  lastAnsweredAt: string;
};
```

- XP・レベル・バッジは、`answers` と `clipResults` から計算し直せるようにしておく。保存している `xp` と `badges` は表示を速くするための写し（M8 の同期で食い違ったら計算し直す）
- 進行中のクイズ（何問目か、それまでの結果、ライフなど）は、`listen-shorts:v1:resume` に1つだけ保存する（端末ごと。同期しない）。`src/lib/domain/resume.ts` の `toSaved` / `restoreQuiz` で保存の形と戻しを行い、`src/lib/store/resume-storage.ts` で読み書きする。フィードは開いたときに読み、そのクリップを先頭に固定して `ClipSession` に戻した状態を渡す

### localStorage のキー

- `listen-shorts:v1:data` に `AppData` を JSON で保存する
- 形を変えたら `v2` にし、読み込み時に `v1` から移す。壊れた要素は要素単位で捨てる（zod の `safeParse` を要素ごとに使う）
- 【未確認】localStorage の上限は約 5MB。パック1つは数十 KB、解答記録は1件 300 バイトほどなので、1万件で約 3MB。M8 で Supabase に移るまでは足りる見込み

## 4. 設計のポイント

### 純粋関数で固める

判定・得点・コンボ・レベル・バッジ・復習・パックの検証・集計は、すべて `src/lib/domain/` の純粋関数にする。現在時刻は引数で受け取る（関数の中で `Date.now()` を呼ばない）。これでテストで日付の区切りやスピードボーナスを確かめられる。

### クイズの進行は状態遷移で表す

`quiz.ts` に、1本のクリップの状態（`watching`→`question`→`feedback`→…→`result`）と、操作（`startQuiz`・`replaySentence`・`replayWhole`・`playbackEnded`・`useHint`・`submit`・`next`）を受けて次の状態を返す関数を置く。画面は `useReducer` でこれを使う。ライフの消費・コンボ・得点の計算はここで行う。現在時刻と乱数の種は操作に含めて渡す。聞き直しの再生中の時間は `pausedMs` に積み、スピードボーナスの経過時間から除く（プレーヤーが止まったら `playbackEnded`）。

### 保存先はインターフェースの裏に隠す

```ts
interface AppStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): AppData;
  getServerSnapshot(): AppData;
  update(fn: (data: AppData) => AppData): void;
}
```

画面は `useSyncExternalStore` で読む。M1 は `LocalStorageStore`、M8 で `SupabaseStore` を追加し、ログイン状態で切り替える（前のアプリの `SwitchableAppStore` と同じ型）。ID はアプリで生成する（`crypto.randomUUID` が使えないときの代替つき）。

### YouTube の区間再生

- `src/lib/youtube/` で IFrame API のスクリプトを1回だけ読み込み、`YT.Player` を作る
- `playerVars`：`playsinline: 1`、`cc_load_policy: 0`、`rel: 0`、`controls: 0`（区間の外に行かないように）、`disablekb: 1`
- 区間の再生（`src/lib/youtube/use-segment-player.ts`）：`seekTo(start, true)` → `playVideo()` → 100ms ごとに `getCurrentTime()` を見て `end + PLAYBACK_TAIL_PADDING` を過ぎたら `pauseVideo()`。再生が始まった時点で位置が区間の外なら、もう一度 `seekTo` する（iPhone で最初の seekTo が効かない場合への備え。【未確認】実際に起きるか）
- iPhone では最初の再生をユーザーのタップの中で呼ぶ必要がある。【未確認】2回目以降（聞き直し）はタップから呼ぶので問題ない見込み
- 【未確認】ホーム画面に追加した PWA（standalone）の中でも埋め込みプレーヤーが再生できるか。M7 で確かめる
- プレーヤーの `onError`（埋め込み禁止 101/150、削除 100 など）を受けて「再生できません」を出す

### パックの検証と行番号

- `JSON.parse` は使わず、自前の読み取り（`json-locate.ts`）で値を読みながら、パス → 行番号の対応表を作る。書き方の誤りは、行・列と日本語の説明（「前の行の終わりにカンマが抜けていませんか」など）を返す
- zod のスキーマで型と範囲を確かめ、続けて文の中の `answer` の位置などの関係を確かめる。エラーのパスを対応表で行番号に直して出す

### フィード

- 縦の scroll-snap。スライド1枚 = 画面の高さ。スクロール位置から表示中の番号を出し、その1枚だけに `ClipSession`（YouTube のプレーヤー）を作る
- クイズ中は外側のスクロールを `overflow: hidden` にして止める（`ClipSession` の `onLockChange`）
- 1回のクリップには `sessionId` を振り、解答記録とクリップの結果に入れる（バッジの判定で「1本の中で」を数えるため）

### PWA

- `src/app/manifest.ts`、`src/app/apple-icon.png`・`src/app/icon.svg`（Next.js が head に出す）、`public/icon-192.png`・`public/icon-512.png`
- アイコンは `scripts/icon.svg` を直して `node scripts/make-icons.mjs` で作り直す（図柄は中心から半径 40% に収める）
- `public/sw.js` は install と activate だけ。`fetch` を横取りしない。登録は `src/components/sw-register.tsx`（本番のみ）
- `next.config.ts` の `headers()` で `/sw.js` を `no-store` に

### 効果音と演出

- 動きは `globals.css` の `ls-*` のアニメーション。`<html data-fx="off">`（演出オフ）と `prefers-reduced-motion` で止める
- 鳴らした音の名前は `window.__lsSounds`、中央の知らせは `window.__lsBanners` に残す（画面のテスト `e2e/fx.spec.ts` で確かめるため。音そのものは聞けない）

### 通知（Web Push）

```
pg_cron（10分ごと、supabase/cron/ls-push-dispatch.sql）
  └─ pg_net で POST /functions/v1/ls-push-dispatch（x-cron-secret：Vault の ls_push_cron_secret）
        └─ Edge Function（supabase/functions/ls-push-dispatch）
              ├─ 鍵がなければ作って ls_push_server にしまう（最初の1回だけ）
              ├─ rpc ls_push_take_due()：いま声かけする人を選び、ls_push_deliveries に記録（1日1回）
              ├─ webpush.ts：VAPID の署名（ES256）と本文の暗号化（aes128gcm）を WebCrypto だけで行い、送る
              └─ 404・410 の端末は ls_push_subscriptions から消す
```

- 開くたびの登録し直し：`syncPush`（`push-sync.tsx` がアプリを開いたときと画面に戻ったとき、設定の画面も同じものを呼ぶ）。状態は on・off・lost（iPhone 側で外れた）・unknown（確かめられなかった。オフと決めつけない）。オンにしたかどうかは端末の `listen-shorts:v1:push-wanted` に覚える
- 端末の登録：`src/lib/push/subscribe.ts`（公開鍵は rpc `ls_push_public_key`）。設定の `notify-settings.tsx`。通知の表示とタップは `public/sw.js`
- 時刻の決め方（8〜19時のランダム）・連続日数・「今日もう解いたか」は SQL の関数（`ls_nudge_at`・`ls_streak_before`・`ls_local_day`）。アプリ側の連続記録は `src/lib/domain/streak.ts`（同じ決まり：午前4時区切り）
- テスト：SQL は `supabase/tests/push.test.sql`、暗号化と署名は `webpush.test.ts`（別の実装 http_ece で復号して確かめる）、画面は偽の Supabase と偽の通知の機能で `e2e/supabase.spec.ts`
- 鍵（VAPID の秘密鍵）と合言葉は、データベースの中で作ってしまうので、誰の目にも触れない。リポジトリにも書かない
- Supabase のセキュリティ診断の指摘のうち、`ls_push_deliveries`・`ls_push_server` に規則がない（サーバー専用なのでわざと）と、`ls_push_public_key()` を誰でも呼べる（公開鍵だけを返すのでわざと）は意図どおり
- 調べるとき：`select status_code, content::text, created from net._http_response order by created desc limit 5;`（定期実行の返事）、`select * from public.ls_push_deliveries order by sent_at desc limit 5;`（送った記録）

### 日付と時刻

- 日付の区切り（午前4時）は端末のタイムゾーンで計算する（`logicalDayStart`）。保存は UTC の ISO 文字列
- 単体テストは `vitest.config.mts` で `TZ=Asia/Tokyo` に固定する。画面のテストは Playwright の `timezoneId: Asia/Tokyo` と `page.clock.setFixedTime` で日をまたがせる
- Next.js 16 では、事前描画（ビルド時）に `new Date()` を呼ぶとビルドが失敗する。時刻を使う部品は、ブラウザで描画したあと（`useHydrated` が true）にだけ描く

### 集計はアプリ側で

個人のデータ量なので、解答記録を全部読んでブラウザで集計する。週は月曜始まり、端末のタイムゾーンで区切る。

## 5. Supabase（M8）

### 表（`supabase/migrations/`。作業記録アプリと同じプロジェクトなので `ls_` を付ける）

| 表 | 主キー | 中身 |
|---|---|---|
| `ls_packs` | (user_id, id=packId) | パックの JSON（`data jsonb`）、読み込んだ日時 |
| `ls_answers` | (user_id, id) | 解答の記録（F8 のとおり） |
| `ls_clip_results` | (user_id, id=sessionId) | クリップ1本の結果 |
| `ls_review_entries` | (user_id, id="packId/itemId") | 復習キュー |
| `ls_progress` | user_id | コンボ・バッジ（jsonb）・フィードの絞り込み（jsonb） |

- RLS：`user_id = auth.uid()` の行だけ読み書き。未ログイン（anon）は権限ごと外す。値の範囲は check 制約でも守る
- テスト：`npm run test:db`（`scripts/test-db.sh`。一時的な PostgreSQL に Supabase の最小限 `supabase/tests/supabase-stub.sql` を作り、`supabase/tests/*.test.sql` を流す）
- 本番への適用：Claude が Supabase の接続（MCP）の `apply_migration` で行う（So の許可）。適用済みのファイルは書き換えず、新しいファイルを足す

### アプリ側

```
src/lib/supabase/client.ts   環境変数から Supabase クライアントを作る（未設定ならブラウザ内保存のまま）
src/lib/supabase/auth.ts     ログイン状態を見て、保存先（SwitchableAppStore の中身）を切り替える
src/lib/store/supabase-store.ts  Supabase に保存するストア
src/lib/sync/rows.ts         AppData ⇔ 行の変換、差分、取り込み（mergeAppData）
src/lib/sync/pack-sql.ts     検査済みのパックを ls_packs に書き込む SQL（Claude が MCP で実行。scripts/pack.ts から使う）
src/components/auth-gate.tsx ログイン画面、同期エラーの帯、取り込みの案内
```

- 環境変数：`NEXT_PUBLIC_SUPABASE_URL`・`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`（どちらも公開してよい値）。Secret key は使わない
- 同期の流れ：画面はすぐ更新（楽観的更新）→ 差分を順番に送る（追加・更新 → 削除、500行ずつ）→ 失敗したらサーバーから読み直して戻し、状態を error に。送信中の読み直しは後回し
- 解答の記録・クリップの結果は書いたら変えないので、差分は「ID が増えた分」だけを見る（数が多くても速い）
- 画面のテスト：`playwright.config.ts` の `supabase` プロジェクトは、偽の接続先を入れた別のビルド（`.next-supabase-test`、ポート 3101）を使い、`e2e/fake-supabase.ts` がブラウザの通信を横取りしてメモリ上の表で応える
