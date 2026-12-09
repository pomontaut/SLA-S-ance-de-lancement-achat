-- Migration additive : « Envoi et suivi des évaluations » (liens d'évaluation envoyés par les acheteurs aux
-- conducteurs de travaux). À LANCER UNE FOIS à la main (Supabase > SQL Editor > New query > Run). Ne supprime rien.
--
-- Sécurité : le conducteur n'a PAS de compte. Il n'a accès à rien d'autre qu'à son lien (jeton secret) : la table
-- evaluation_invitations est réservée aux comptes connectés (RLS) ; le lien passe uniquement par les 3 fonctions
-- eval_lien_* ci-dessous (security definer), qui valident le jeton, imposent le chantier / l'évaluateur / l'année
-- de l'invitation et refusent toute écriture une fois l'évaluation terminée.

alter table profiles add column if not exists can_view_envoi_evaluations boolean not null default false;

create table if not exists evaluation_invitations (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  numero_chantier text not null,
  nom_chantier text not null default '',
  entite text not null default '',
  evaluateur text not null,               -- NOM PRÉNOM en majuscules
  evaluateur_email text not null,
  periode_de text not null,               -- 'AAAA-MM' (pas avant 2026-01)
  periode_a text not null,                -- 'AAAA-MM'
  annee_evaluation int not null,          -- année comptabilisée (règle du propriétaire)
  envoye_par uuid references auth.users(id) on delete set null,
  envoye_par_nom text not null default '',
  statut text not null default 'envoye' check (statut in ('envoye', 'commence', 'en_pause', 'termine')),
  etat jsonb not null default '{}',       -- progression (fournisseurs retenus, index courant) pour reprendre
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  started_at timestamptz,
  paused_at timestamptz,
  completed_at timestamptz,
  last_activity_at timestamptz
);
create index if not exists evaluation_invitations_chantier_idx on evaluation_invitations(numero_chantier);

alter table evaluations_formulaire add column if not exists invitation_id uuid references evaluation_invitations(id) on delete set null;
alter table evaluations_formulaire add column if not exists annee_evaluation int;

alter table evaluation_invitations enable row level security;
drop policy if exists "evaluation_invitations_auth" on evaluation_invitations;
create policy "evaluation_invitations_auth" on evaluation_invitations for all to authenticated using (true) with check (true);

-- Lecture d'une invitation par son jeton (le jeton lui-même n'est pas renvoyé).
create or replace function eval_lien_get(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv evaluation_invitations; evs jsonb;
begin
  select * into inv from evaluation_invitations where token = p_token;
  if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('fournisseur_id', fournisseur_id, 'fournisseur_nom', fournisseur_nom, 'moyenne', moyenne)), '[]')
    into evs from evaluations_formulaire where invitation_id = inv.id;
  return jsonb_build_object(
    'numero_chantier', inv.numero_chantier, 'nom_chantier', inv.nom_chantier, 'entite', inv.entite,
    'evaluateur', inv.evaluateur, 'periode_de', inv.periode_de, 'periode_a', inv.periode_a,
    'annee_evaluation', inv.annee_evaluation, 'envoye_par_nom', inv.envoye_par_nom,
    'statut', inv.statut, 'etat', inv.etat, 'evaluations', evs);
end $$;

-- Changement d'état : start / pause / resume / complete (+ sauvegarde de la progression `etat`).
create or replace function eval_lien_action(p_token uuid, p_action text, p_etat jsonb default null) returns text
language plpgsql security definer set search_path = public as $$
declare inv evaluation_invitations;
begin
  select * into inv from evaluation_invitations where token = p_token for update;
  if not found then raise exception 'Lien invalide'; end if;
  if inv.statut = 'termine' then raise exception 'Évaluation terminée : le lien n''est plus modifiable'; end if;
  if p_action = 'start' then
    update evaluation_invitations set statut = 'commence', started_at = coalesce(started_at, now()), last_activity_at = now(), etat = coalesce(p_etat, etat) where id = inv.id;
  elsif p_action = 'pause' then
    update evaluation_invitations set statut = 'en_pause', paused_at = now(), last_activity_at = now(), etat = coalesce(p_etat, etat) where id = inv.id;
  elsif p_action = 'resume' then
    update evaluation_invitations set statut = 'commence', last_activity_at = now() where id = inv.id;
  elsif p_action = 'progress' then
    update evaluation_invitations set last_activity_at = now(), etat = coalesce(p_etat, etat) where id = inv.id;
  elsif p_action = 'complete' then
    update evaluation_invitations set statut = 'termine', completed_at = now(), last_activity_at = now(), etat = coalesce(p_etat, etat) where id = inv.id;
  else raise exception 'Action inconnue';
  end if;
  return (select statut from evaluation_invitations where id = inv.id);
end $$;

-- Enregistre l'évaluation d'UN fournisseur : chantier, entité, évaluateur et année sont imposés par l'invitation.
create or replace function eval_lien_save(p_token uuid, p_payload jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv evaluation_invitations; new_id uuid;
begin
  select * into inv from evaluation_invitations where token = p_token for update;
  if not found then raise exception 'Lien invalide'; end if;
  if inv.statut = 'termine' then raise exception 'Évaluation terminée : le lien n''est plus modifiable'; end if;
  insert into evaluations_formulaire (famille, entite, fournisseur_id, fournisseur_nom, numero_chantier, nom_chantier, criteres, moyenne, remarques, evaluateur, invitation_id, annee_evaluation)
  values (coalesce(p_payload->>'famille', ''), inv.entite, nullif(p_payload->>'fournisseur_id', '')::bigint, coalesce(p_payload->>'fournisseur_nom', ''),
          inv.numero_chantier, inv.nom_chantier, coalesce(p_payload->'criteres', '{}'), nullif(p_payload->>'moyenne', '')::numeric,
          coalesce(p_payload->>'remarques', ''), inv.evaluateur, inv.id, inv.annee_evaluation)
  returning id into new_id;
  update evaluation_invitations set last_activity_at = now(), started_at = coalesce(started_at, now()),
    statut = case when statut = 'envoye' then 'commence' else statut end where id = inv.id;
  return new_id;
end $$;

grant execute on function eval_lien_get(uuid) to anon, authenticated;
grant execute on function eval_lien_action(uuid, text, jsonb) to anon, authenticated;
grant execute on function eval_lien_save(uuid, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
