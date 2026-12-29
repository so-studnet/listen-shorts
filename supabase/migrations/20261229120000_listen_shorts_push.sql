-- ListenShorts：毎日の練習の声かけ（Web Push）
--
-- ・ls_push_subscriptions：端末ごとの購読（本人だけ読み書き）
-- ・ls_push_deliveries：送った記録（1日1回だけ送るため。サーバー専用）
-- ・ls_push_server：VAPID の鍵と送り主の連絡先（1行だけ。サーバー専用。誰にも見せない）
-- ・ls_push_take_due()：いま声かけする人を選び、送った記録を付けて返す（Edge Function が呼ぶ）
--
-- 声かけ：その日（午前4時区切り）にまだ1本も解いていなければ、8時〜19時の間の
-- 日ごとにランダムな時刻（ユーザーと日付から決まる）を過ぎたあとで1回だけ送る。

create table public.ls_push_subscriptions (
  endpoint      text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh        text not null check (char_length(p256dh) between 1 and 200),
  auth          text not null check (char_length(auth) between 1 and 100),
  time_zone     text not null default 'Asia/Tokyo' check (char_length(time_zone) between 1 and 64),
  created_at    timestamptz not null default now()
);
create index ls_push_subscriptions_user_idx on public.ls_push_subscriptions (user_id);

create table public.ls_push_deliveries (
  user_id  uuid not null references auth.users (id) on delete cascade,
  kind     text not null check (kind in ('nudge')),
  day      date not null,
  sent_at  timestamptz not null default now(),
  primary key (user_id, kind, day)
);

create table public.ls_push_server (
  id             smallint primary key default 1 check (id = 1),
  vapid_public   text not null,
  vapid_private  jsonb not null,
  subject        text check (subject ~ '^(mailto:|https://)'),
  created_at     timestamptz not null default now()
);

alter table public.ls_push_subscriptions enable row level security;
alter table public.ls_push_deliveries enable row level security;
alter table public.ls_push_server enable row level security;

create policy "own ls_push_subscriptions" on public.ls_push_subscriptions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- ls_push_deliveries と ls_push_server はポリシーを作らない（サーバー（service_role）だけが使う）
revoke all on public.ls_push_subscriptions, public.ls_push_deliveries, public.ls_push_server from anon;
revoke all on public.ls_push_deliveries, public.ls_push_server from authenticated;

-- 公開鍵だけは誰でも読める（ブラウザの購読に使う）
create function public.ls_push_public_key() returns text
language sql stable security definer set search_path = '' as $$
  select vapid_public from public.ls_push_server where id = 1
$$;
revoke all on function public.ls_push_public_key() from public;
grant execute on function public.ls_push_public_key() to anon, authenticated, service_role;

-- その時刻が属する日（午前4時区切り、そのタイムゾーンで）
create function public.ls_local_day(p_at timestamptz, p_tz text) returns date
language sql stable set search_path = '' as $$
  select ((p_at at time zone p_tz) - interval '4 hours')::date
$$;

-- その日の声かけの時刻：8:00〜18:59 のどこか（ユーザーと日付から決まる。毎日変わる）
create function public.ls_nudge_at(p_user uuid, p_day date, p_tz text) returns timestamptz
language sql stable set search_path = '' as $$
  select (p_day::timestamp + interval '8 hours'
          + make_interval(mins => (abs(hashtext(p_user::text || p_day::text)) % 660)))
         at time zone p_tz
$$;

-- 昨日までの連続日数（今日を含めない）
create function public.ls_streak_before(p_user uuid, p_tz text, p_today date) returns integer
language plpgsql stable security definer set search_path = '' as $$
declare
  n integer := 0;
  d date := p_today - 1;
begin
  while n < 3650 and exists (
    select 1 from public.ls_clip_results c
    where c.user_id = p_user and public.ls_local_day(c.finished_at, p_tz) = d
  ) loop
    n := n + 1;
    d := d - 1;
  end loop;
  return n;
end;
$$;

-- いま声かけする人を選び、送った記録を付けて、その人の端末の一覧を返す（サーバー専用）
create function public.ls_push_take_due(p_now timestamptz default now())
returns table (
  sub_endpoint text,
  sub_p256dh text,
  sub_auth text,
  sub_user_id uuid,
  sub_streak integer,
  sub_review_due integer
)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with users as (
    -- 1人につき、いちばん古い端末のタイムゾーンで「その日」を決める
    select distinct on (s.user_id) s.user_id as uid, s.time_zone as tz,
           public.ls_local_day(p_now, s.time_zone) as today
    from public.ls_push_subscriptions s
    order by s.user_id, s.created_at
  ),
  due as (
    select u.uid, u.tz, u.today from users u
    where p_now >= public.ls_nudge_at(u.uid, u.today, u.tz)
      and p_now < ((u.today::timestamp + interval '19 hours') at time zone u.tz)
      and not exists (
        select 1 from public.ls_clip_results c
        where c.user_id = u.uid and public.ls_local_day(c.finished_at, u.tz) = u.today
      )
  ),
  claimed as (
    insert into public.ls_push_deliveries (user_id, kind, day)
    select d.uid, 'nudge', d.today from due d
    on conflict do nothing
    returning user_id
  )
  select s.endpoint, s.p256dh, s.auth, s.user_id,
         public.ls_streak_before(d.uid, d.tz, d.today),
         (select count(*)::integer from public.ls_review_entries r
           where r.user_id = d.uid and r.due_at <= p_now)
  from claimed c
  join due d on d.uid = c.user_id
  join public.ls_push_subscriptions s on s.user_id = c.user_id;
end;
$$;

-- 定期実行の合言葉（Vault の ls_push_cron_secret）と一致するか（サーバー専用）
create function public.ls_push_check_secret(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p, '') <> '' and exists (
    select 1 from vault.decrypted_secrets
    where name = 'ls_push_cron_secret' and decrypted_secret = p
  )
$$;

revoke all on function public.ls_local_day(timestamptz, text) from public;
revoke all on function public.ls_nudge_at(uuid, date, text) from public;
revoke all on function public.ls_streak_before(uuid, text, date) from public, anon, authenticated;
revoke all on function public.ls_push_take_due(timestamptz) from public, anon, authenticated;
revoke all on function public.ls_push_check_secret(text) from public, anon, authenticated;
grant execute on function public.ls_local_day(timestamptz, text) to service_role, authenticated;
grant execute on function public.ls_nudge_at(uuid, date, text) to service_role;
grant execute on function public.ls_streak_before(uuid, text, date) to service_role;
grant execute on function public.ls_push_take_due(timestamptz) to service_role;
grant execute on function public.ls_push_check_secret(text) to service_role;
