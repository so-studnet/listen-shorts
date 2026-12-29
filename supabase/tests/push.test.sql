-- ListenShorts：通知（声かけ）の選び方と権限のテスト。失敗すると例外で止まる。
\set ON_ERROR_STOP on

insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into vault.decrypted_secrets values ('ls_push_cron_secret', 'right-secret');

-- A の端末を登録する（本人として）
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
insert into public.ls_push_subscriptions (endpoint, p256dh, auth, time_zone)
  values ('https://web.push.apple.com/aaa', 'p', 'a', 'Asia/Tokyo');
do $$ begin
  assert (select user_id from public.ls_push_subscriptions) = '00000000-0000-0000-0000-00000000000a', 'user_id は自動で入る';
end $$;
-- A は送る処理を呼べない・サーバーの鍵を読めない
do $$ begin
  begin
    perform * from public.ls_push_take_due();
    raise exception 'FAIL: ログインした人が ls_push_take_due を呼べてしまった';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.ls_push_server;
    raise exception 'FAIL: ログインした人が ls_push_server を読めてしまった';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ls_push_check_secret('right-secret');
    raise exception 'FAIL: ログインした人が合言葉を確かめられてしまった';
  exception when insufficient_privilege then null;
  end;
end $$;

-- B から A の端末は見えない
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false);
do $$ begin
  assert (select count(*) from public.ls_push_subscriptions) = 0, 'B から A の端末は見えない';
end $$;
delete from public.ls_push_subscriptions;

-- 未ログインは端末の表を読めない。公開鍵は読める（まだないので null）
reset role;
set role anon;
do $$ begin
  begin
    perform * from public.ls_push_subscriptions;
    raise exception 'FAIL: 未ログインで ls_push_subscriptions を読めてしまった';
  exception when insufficient_privilege then null;
  end;
  assert public.ls_push_public_key() is null, '公開鍵はまだない';
end $$;

-- ここからはサーバー（service_role）として
reset role;
set role service_role;
insert into public.ls_push_server (vapid_public, vapid_private, subject) values ('PUBKEY', '{"kty":"EC"}', 'https://example.com');
do $$ begin
  assert (select count(*) from public.ls_push_subscriptions) = 1, 'B の削除は効いていない';
  assert public.ls_push_check_secret('right-secret'), '合言葉が一致';
  assert not public.ls_push_check_secret('wrong'), '合言葉が違う';
  assert not public.ls_push_check_secret(''), '空の合言葉は通さない';
end $$;

-- 声かけの時刻は 8:00〜18:59（東京）で、日ごとに変わる
do $$
declare t timestamptz; local_time time; differs boolean := false; i integer;
begin
  for i in 0..30 loop
    t := public.ls_nudge_at('00000000-0000-0000-0000-00000000000a', date '2026-12-01' + i, 'Asia/Tokyo');
    local_time := (t at time zone 'Asia/Tokyo')::time;
    assert local_time >= time '08:00' and local_time < time '19:00', '声かけは 8〜19時: ' || local_time;
    assert (t at time zone 'Asia/Tokyo')::date = date '2026-12-01' + i, 'その日のうち';
    if i > 0 and local_time <> ((public.ls_nudge_at('00000000-0000-0000-0000-00000000000a', date '2026-12-01', 'Asia/Tokyo')) at time zone 'Asia/Tokyo')::time then
      differs := true;
    end if;
  end loop;
  assert differs, '日によって時刻が変わる';
end $$;

-- 選び方：時刻の前は送らない → 過ぎたら1回だけ → 同じ日の2回目は送らない
do $$
declare t timestamptz := public.ls_nudge_at('00000000-0000-0000-0000-00000000000a', date '2026-12-29', 'Asia/Tokyo');
        n integer; streak integer; rev integer;
begin
  -- 昨日まで3日続けて解いた。復習の期日が来た問題が2問
  insert into public.ls_clip_results (user_id, id, finished_at, pack_id, clip_id, source, total, correct, points, lives_left, max_combo)
  values ('00000000-0000-0000-0000-00000000000a', 'r1', '2026-12-26T12:00:00+09', 'p', 'c', 'feed', 4, 4, 0, 0, 0),
         ('00000000-0000-0000-0000-00000000000a', 'r2', '2026-12-27T12:00:00+09', 'p', 'c', 'feed', 4, 4, 0, 0, 0),
         ('00000000-0000-0000-0000-00000000000a', 'r3', '2026-12-29T02:00:00+09', 'p', 'c', 'feed', 4, 4, 0, 0, 0); -- 深夜2時は 12/28 の扱い
  insert into public.ls_review_entries (user_id, id, pack_id, clip_id, item_id, stage, due_at, last_answered_at)
  values ('00000000-0000-0000-0000-00000000000a', 'p/q1', 'p', 'c', 'q1', 0, t - interval '1 day', t),
         ('00000000-0000-0000-0000-00000000000a', 'p/q2', 'p', 'c', 'q2', 0, t - interval '1 hour', t),
         ('00000000-0000-0000-0000-00000000000a', 'p/q3', 'p', 'c', 'q3', 0, t + interval '2 days', t);

  select count(*) into n from public.ls_push_take_due(t - interval '1 minute');
  assert n = 0, '時刻の前は送らない';

  select count(*), max(sub_streak), max(sub_review_due) into n, streak, rev from public.ls_push_take_due(t + interval '1 minute');
  assert n = 1, '時刻を過ぎたら送る';
  assert streak = 3, '昨日までの連続は3日: ' || streak;
  assert rev = 2, '期日の来た復習は2問: ' || rev;

  select count(*) into n from public.ls_push_take_due(t + interval '15 minutes');
  assert n = 0, '同じ日の2回目は送らない';
end $$;

-- 19時を過ぎたら送らない（その日を逃したら翌日）
do $$
declare n integer;
begin
  select count(*) into n from public.ls_push_take_due('2026-12-30T19:30:00+09');
  assert n = 0, '19時を過ぎたら送らない';
end $$;

-- その日にもう解いていたら送らない
do $$
declare t timestamptz := public.ls_nudge_at('00000000-0000-0000-0000-00000000000a', date '2026-12-31', 'Asia/Tokyo');
        n integer;
begin
  insert into public.ls_clip_results (user_id, id, finished_at, pack_id, clip_id, source, total, correct, points, lives_left, max_combo)
  values ('00000000-0000-0000-0000-00000000000a', 'r4', (date '2026-12-31' + time '07:00') at time zone 'Asia/Tokyo', 'p', 'c', 'feed', 4, 4, 0, 0, 0);
  select count(*) into n from public.ls_push_take_due(t + interval '1 minute');
  assert n = 0, 'その日にもう解いていたら送らない';
end $$;

reset role;
select 'push tests passed' as result;
