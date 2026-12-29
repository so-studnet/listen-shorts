---
name: listen-shorts-pack
description: So の英語学習アプリ ListenShorts 用のクリップパック（JSON）を作るときに使う。「パックを作って」「今週の問題を作って」と頼まれたら最初に読む。動画の選び方・字幕の直し方・問題の作り方・検証・アプリへの反映までの手順。
---

# ListenShorts クリップパックの作り方

So の英語学習アプリ ListenShorts（GitHub：so-studnet/listen-shorts、公開リポジトリ）に読み込むクリップパック（JSON）を作る手順。

- 形式の正式な定義：リポジトリの `docs/pack-format.md`（必ず最新版を読む。形式が変わっていればそちらに従う）
- 選び方・作り方の詳細と**使用済み区間の一覧**：claude.ai の「英語の習得」プロジェクトのドキュメント `claude/ListenShorts_パック作成手順.md`。読める環境なら最初に読み、納品後に使用済み区間を追記する（このリポジトリには入れていない）

## 合意済みの決定

- **週1回・8本**、1本5問（合計40問前後）
- 動画は Claude が選ぶ。英語用 YouTube アカウントの登録チャンネルが中心。**1チャンネル2本まで**
- 難易度（1〜5）は Claude の判断
- 問題の配分は成績に合わせて変えない。4つの弱点をまんべんなく出す
- 本物のパックは**リポジトリにコミットしない**（他人の動画の文字起こしを含むため。リポジトリは公開）

## 手順

1. **準備**：PC の内蔵ブラウザ（英語用アカウントで YouTube にログイン済み）が使えるか確かめる。使えないときは、会話の中で取得済みの文字起こし（So が貼ったものなど）から作り、そのことを納品時に伝える。使用済み区間を確認する
2. **動画を選ぶ**：登録チャンネル（`/feed/channels`）と視聴履歴（`/feed/history`）から8本
   - まだ見ていない動画、または使っていない区間
   - 1チャンネル2本まで。イギリス英語を2本以上、2人以上の会話を2本以上
   - 興味のあるジャンル中心（ネット文化・ゲーム・アニメの解説、大学生活 Vlog、科学・歴史の解説）
   - 避ける：暴言や下品な表現が続く区間、伏せ字のある区間、政治的な主張が中心の区間、映画・ドラマの台詞、BGM で声が聞き取りにくい区間
   - 区間は15〜40秒、文の頭から始める
3. **字幕を取る**：動画ページで再生を止め、概要欄の「文字起こしを表示」を押し、各行（`ytd-transcript-segment-renderer` / `transcript-segment-view-model`）の時刻と文を読む。時刻は1秒単位
4. **字幕を直す**：固有名詞・誤認識・句読点を直し、um / uh / [music] を消す。自信のない部分からは問題を作らない
5. **文に分ける**：本当の文の区切りで分ける（字幕の行が文の途中で終わるなら次の行とつなぐ）。12秒を超えるなら字幕の1行を1文にしてよい。`start` は字幕の時刻 −0.3秒、`end` は次の行の時刻 +0.3秒。クリップの区間は最初と最後の文にそろえる
6. **問題を作る**（1本5問：穴埋め3、聞き分け1、並べ替え1）
   - 空欄の優先：`l_r`（L と R）、`function_word`（a / the / was / were / been / we're / can）、`final_consonant`（-ed、語末の d / t）、`linking`（want to、a lot of）、`vocab`（5,000語族超え。Anki に入れた語：bizarre, folklore, enraged, cursed, trite, prescribe, cryptic, accuse, feast, battle, spat, reportedly, supportive, straightforward）
   - 8本全体で `l_r`・`function_word`・`final_consonant`・`linking` が各6問以上
   - 語数：穴埋め1〜4語、聞き分け1〜3語、並べ替え3〜8語。`answer` は文中の連続した語
   - 聞き分けは**実在する語・自然な言い回しの組だけ**（list / wrist、fire back / fly back、light / right、code / coke、walk / work、collect / correct、play / pray、glass / grass）。意味の通らない組（glow food、clackers など）は作らない
   - `note`：何が起きる音かを日本語1〜2文。`ja`：全文に自然な和訳
   - `itemId`：`<packId>-<clipId>-q<番号>`。packId は `YYYY-MM-weekN`
7. **難易度とアクセント**：1 学習者向け／2 ふつうの解説（1人）／3 ふつうの会話・速めの解説／4 速い雑談（2人以上）／5 映画並み。アクセントは推測なら納品時にそう書く
8. **検証**：アプリと同じ検査でエラー・警告ゼロにする
   - **このリポジトリの中なら**（Claude Code）：
     ```bash
     npm run pack -- check <パックのファイル>
     ```
     誤りは行番号つきで出る。通ればクリップごとのアクセント・難易度・長さ、形式ごと・タグごとの問題数を出す
   - **リポジトリの外なら**（claude.ai のチャットなど）：
     ```bash
     git clone --depth 1 https://github.com/so-studnet/listen-shorts /tmp/ls
     mkdir -p /tmp/val && cd /tmp/val
     cp /tmp/ls/src/lib/domain/{pack,json-locate,text}.ts .
     npm init -y >/dev/null && npm i zod@4 tsx >/dev/null
     cat > run.ts <<'TS'
     import { readFileSync } from "node:fs";
     import { parsePackJson } from "./pack";
     const r = parsePackJson(readFileSync(process.argv[2], "utf8"));
     console.log(JSON.stringify(r.ok ? { ok: true, clips: r.pack.clips.length, warnings: r.warnings } : r, null, 1));
     TS
     npx tsx run.ts <パックのファイル>
     ```
   - あわせて数える：形式ごとの問題数、タグごとの問題数（各6問以上）、チャンネルごとの本数（2本まで）、イギリス英語と会話の本数（各2本以上）
9. **納品**：どちらかで届ける
   - **Claude Code（このリポジトリと Supabase の接続があるセッション）**：`docs/pack-format.md` の「Claude がアプリに直接反映する手順」で、Supabase の `ls_packs` に直接書き込む。So はアプリを開き直すだけ
   - **それ以外**：`listen-shorts_<packId>.json` を送る。So がアプリの「設定 → パックを読み込む」で読み込む
   - どちらでも、中身（動画・区間・アクセント・難易度）と問題数の内訳を短い表で伝え、未確認の点（秒数は耳で確かめていない、アクセントは推測など）を書く。プロジェクトの手順書の「使用済み区間」に追記する

## 修正依頼を受けたとき

「cXXX の頭が切れている」などの報告には、その文の `start` / `end` を直し、パックの `version` を1つ上げて同じ `packId` で出し直す。itemId は変えない。繰り返し起きる問題は手順書に反映する（例：余裕を 0.3秒 → 0.5秒に）。
