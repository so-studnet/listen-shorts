#!/usr/bin/env bash
# 一時的な PostgreSQL を起動し、マイグレーションと RLS のテストを実行する。
# 必要: PostgreSQL 15 以上のサーバーとクライアント（initdb, pg_ctl, psql）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(dirname "$(command -v initdb 2>/dev/null || ls /usr/lib/postgresql/*/bin/initdb | tail -1)")}"
TMP="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
trap '"$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT

RUN=()
if [ "$(id -u)" = "0" ]; then
  # root では PostgreSQL を起動できないので postgres ユーザーで動かす
  chown -R postgres "$TMP"
  RUN=(runuser -u postgres --)
fi

"${RUN[@]}" "$PGBIN/initdb" -D "$TMP/data" -U postgres -A trust --locale=C.UTF-8 >/dev/null
"${RUN[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/log" -w start >/dev/null

PSQL=("${RUN[@]}" psql -h "$TMP" -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -c "create database app"
"${PSQL[@]}" -d app -f "$ROOT/supabase/tests/supabase-stub.sql"
# Supabase と同じく、新しい表にはアプリ用のロールの権限が既定で付く（実際に読み書きできるかは RLS が決める）。
# マイグレーションでの anon からの revoke を確かめるため、マイグレーションより前に設定する
"${PSQL[@]}" -d app -c "grant usage on schema public to anon, authenticated, service_role; alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;"
for f in "$ROOT"/supabase/migrations/*.sql; do
  "${PSQL[@]}" -d app -f "$f"
done
for f in "$ROOT"/supabase/tests/*.test.sql; do
  # テストごとにデータを空にする
  "${PSQL[@]}" -d app -c "truncate public.ls_packs, public.ls_answers, public.ls_clip_results, public.ls_review_entries, public.ls_progress, auth.users cascade"
  "${PSQL[@]}" -d app -f "$f"
done

# Claude がパックを直接書き込むときの SQL（scripts/pack.ts sql）を、実際に流して確かめる
"${PSQL[@]}" -d app -c "truncate public.ls_packs, public.ls_review_entries, auth.users cascade"
"${PSQL[@]}" -d app -c "insert into auth.users values ('11111111-1111-1111-1111-111111111111')"
"${PSQL[@]}" -d app -c "insert into public.ls_review_entries (user_id, id, pack_id, clip_id, item_id, stage, due_at, last_answered_at) values
  ('11111111-1111-1111-1111-111111111111', 'sample/sample-c001-q1', 'sample', 'c001', 'sample-c001-q1', 0, now(), now()),
  ('11111111-1111-1111-1111-111111111111', 'sample/gone-item', 'sample', 'c001', 'gone-item', 0, now(), now())"
(cd "$ROOT" && npx tsx scripts/pack.ts sql src/data/sample-pack.json --user 11111111-1111-1111-1111-111111111111 --out "$TMP/pack.sql" >/dev/null)
chmod a+r "$TMP/pack.sql"
"${PSQL[@]}" -d app -f "$TMP/pack.sql"
"${PSQL[@]}" -d app -f "$TMP/pack.sql"   # 2回流しても同じ（置き換え）
"${PSQL[@]}" -d app -c "do \$\$ begin
  assert (select count(*) from public.ls_packs) = 1, 'パックは1行';
  assert (select data->>'title' from public.ls_packs) = 'サンプル（架空の英文）', 'JSON がそのまま入る';
  assert (select jsonb_array_length(data->'clips') from public.ls_packs) = 3, 'クリップ3本';
  assert (select count(*) from public.ls_review_entries) = 1, '新しい版にない問題は復習から外れる';
end \$\$"
echo "pack SQL tests passed"
