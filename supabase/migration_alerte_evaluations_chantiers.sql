-- Alerte de fin d'année : le 31.12, e-mail à l'administrateur avec les chantiers ayant une dépense dans l'année
-- mais aucune évaluation (Edge Function « controle-evaluations-chantiers »).
-- À LANCER À LA MAIN dans Supabase > SQL Editor, après avoir :
--   1. déployé la fonction :  supabase functions deploy controle-evaluations-chantiers
--   2. ajouté les secrets (Edge Functions > Secrets) : CRON_SECRET (texte aléatoire de votre choix) ; RESEND_API_KEY, MAIL_FROM et APP_URL
--      existent déjà pour « admin-users » ; ALERT_EMAIL est facultatif (défaut : pomontaut@induni.ch).
-- Remplacer ci-dessous <PROJECT_REF>, <ANON_KEY> (clé « anon » publique du projet) et <CRON_SECRET> (même valeur que le secret).

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('controle-evaluations-chantiers')
where exists (select 1 from cron.job where jobname = 'controle-evaluations-chantiers');

-- 31 décembre à 17:00 UTC (18:00 à Genève en hiver).
select cron.schedule(
  'controle-evaluations-chantiers',
  '0 17 31 12 *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/controle-evaluations-chantiers',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <ANON_KEY>',
      'x-cron-secret', '<CRON_SECRET>'
    ),
    body := '{}'::jsonb
  );
  $$
);
