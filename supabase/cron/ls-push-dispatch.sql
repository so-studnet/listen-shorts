-- ListenShorts：毎日の練習の声かけを、10分ごとに Edge Function（ls-push-dispatch）に送らせる。
-- Claude が Supabase の接続（MCP）の execute_sql で実行する。<PROJECT_REF> はプロジェクトの ID に置き換える
-- （リポジトリには書かない）。マイグレーション 20261229120000_listen_shorts_push.sql を適用したあとに実行する。

-- 1. 定期実行の合言葉を、データベースの中で作って Vault にしまう（誰の目にも触れない。1回だけ）
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'ls_push_cron_secret',
  'ListenShorts の通知の定期実行の合言葉')
where not exists (select 1 from vault.decrypted_secrets where name = 'ls_push_cron_secret');

-- 2. 10分ごとに Edge Function を呼ぶ（合言葉はヘッダーで渡す）
select cron.schedule(
  'ls-push-dispatch',
  '*/10 * * * *',
  $job$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/ls-push-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ls_push_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $job$
);

-- 確かめる：select jobname, schedule, active from cron.job where jobname = 'ls-push-dispatch';
-- 結果を見る：select status_code, content::text, created from net._http_response order by created desc limit 5;
-- 止める：select cron.unschedule('ls-push-dispatch');
