import { supabase } from '../lib/supabase'

// Envoi et suivi des évaluations : un acheteur crée une invitation (chantier + conducteur + période) et envoie un lien
// au conducteur de travaux, qui évalue les fournisseurs de SON chantier sans compte. Tables et fonctions : voir
// supabase/migration_envoi_evaluations.sql.

export type StatutInvitation = 'envoye' | 'commence' | 'en_pause' | 'termine'

export const STATUT_LABELS: Record<StatutInvitation, string> = {
  envoye: 'Lien envoyé',
  commence: 'Commencée',
  en_pause: 'En pause',
  termine: 'Terminée',
}

/** Aucune période avant janvier 2026 : l'outil a déjà les évaluations 2025 et antérieures. */
export const PERIODE_MIN = '2026-01'

export interface EtatSerie {
  /** Fournisseurs retenus pour l'évaluation (numéro, nom, famille proposée) et position courante. */
  liste: { nfr: number; nom: string; familleAchat: string | null }[]
  index: number
}

export interface Invitation {
  id: string
  token: string
  numeroChantier: string
  nomChantier: string
  entite: string
  evaluateur: string
  evaluateurEmail: string
  periodeDe: string
  periodeA: string
  anneeEvaluation: number
  envoyeParNom: string
  statut: StatutInvitation
  etat: Partial<EtatSerie>
  createdAt: string
  sentAt: string | null
  startedAt: string | null
  pausedAt: string | null
  completedAt: string | null
  lastActivityAt: string | null
}

interface Row {
  id: string
  token: string
  numero_chantier: string
  nom_chantier: string
  entite: string
  evaluateur: string
  evaluateur_email: string
  periode_de: string
  periode_a: string
  annee_evaluation: number
  envoye_par_nom: string
  statut: StatutInvitation
  etat: Partial<EtatSerie> | null
  created_at: string
  sent_at: string | null
  started_at: string | null
  paused_at: string | null
  completed_at: string | null
  last_activity_at: string | null
}

const fromRow = (r: Row): Invitation => ({
  id: r.id,
  token: r.token,
  numeroChantier: r.numero_chantier,
  nomChantier: r.nom_chantier,
  entite: r.entite,
  evaluateur: r.evaluateur,
  evaluateurEmail: r.evaluateur_email,
  periodeDe: r.periode_de,
  periodeA: r.periode_a,
  anneeEvaluation: r.annee_evaluation,
  envoyeParNom: r.envoye_par_nom,
  statut: r.statut,
  etat: r.etat ?? {},
  createdAt: r.created_at,
  sentAt: r.sent_at,
  startedAt: r.started_at,
  pausedAt: r.paused_at,
  completedAt: r.completed_at,
  lastActivityAt: r.last_activity_at,
})

function client() {
  if (!supabase) throw new Error('Supabase non configuré.')
  return supabase
}

// ---- Règles métier -----------------------------------------------------------------------------------------

/** Nombre de mois (inclus) de la période de chaque année, ex. 2026-01 → 2026-05 : { 2026: 5 }. */
export function moisParAnnee(de: string, a: string): Record<number, number> {
  const out: Record<number, number> = {}
  let y = Number(de.slice(0, 4))
  let m = Number(de.slice(5, 7))
  const yf = Number(a.slice(0, 4))
  const mf = Number(a.slice(5, 7))
  while (y < yf || (y === yf && m <= mf)) {
    out[y] = (out[y] ?? 0) + 1
    if (++m > 12) {
      m = 1
      y++
    }
  }
  return out
}

export function nbMois(de: string, a: string): number {
  return Object.values(moisParAnnee(de, a)).reduce((s, v) => s + v, 0)
}

/** Année comptabilisée pour l'évaluation (règle du propriétaire) : période sur 1 an à 1 an et demi = année de fin ;
 * au-delà (ex. 2 ans et demi, janv. 2024 → mai 2026) = l'avant-dernière année, SAUF si elle a déjà une évaluation
 * pour ce chantier (alors la dernière année). `anneesDejaEvaluees` = années déjà comptabilisées pour ce chantier. */
export function anneeComptabilisee(de: string, a: string, anneesDejaEvaluees: number[] = []): number {
  const fin = Number(a.slice(0, 4))
  const debut = Number(de.slice(0, 4))
  if (fin - debut < 2 && nbMois(de, a) <= 24) return fin
  const avantDerniere = fin - 1
  return anneesDejaEvaluees.includes(avantDerniere) ? fin : avantDerniere
}

/** Valide la période (AAAA-MM, pas avant janvier 2026, début ≤ fin). Retourne un message d'erreur ou null. */
export function erreurPeriode(de: string, a: string): string | null {
  if (!/^\d{4}-\d{2}$/.test(de) || !/^\d{4}-\d{2}$/.test(a)) return 'Choisissez le mois de début et le mois de fin.'
  if (de < PERIODE_MIN) return 'La période ne peut pas commencer avant janvier 2026 (les évaluations 2025 sont déjà dans l’outil).'
  if (de > a) return 'Le mois de début doit précéder le mois de fin.'
  return null
}

/** Nom de l'évaluateur : NOM PRÉNOM en majuscules, sans initiales. Retourne { valeur, erreur }. */
export function normaliserEvaluateur(saisie: string): { valeur: string; erreur: string | null } {
  const valeur = saisie.trim().replace(/\s+/g, ' ').toLocaleUpperCase('fr-CH')
  const mots = valeur.split(' ').filter(Boolean)
  if (mots.length < 2) return { valeur, erreur: 'Indiquez le nom puis le prénom (NOM PRÉNOM).' }
  if (mots.some((m) => m.replace(/[.\-']/g, '').length < 2 || /\.$/.test(m))) return { valeur, erreur: 'Pas d’initiales : écrivez le nom et le prénom en entier.' }
  return { valeur, erreur: null }
}

export const LIBELLES_MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
export const libMois = (m: string) => `${LIBELLES_MOIS[Number(m.slice(5, 7)) - 1] ?? ''} ${m.slice(0, 4)}`

export const lienEvaluation = (token: string) => `${window.location.origin}${window.location.pathname}?eval=${token}`

// ---- Côté acheteur (compte connecté) -------------------------------------------------------------------------

export async function listInvitations(): Promise<Invitation[]> {
  const { data, error } = await client().from('evaluation_invitations').select('*').order('created_at', { ascending: false })
  if (error) throw error
  return (data as Row[]).map(fromRow)
}

export interface NouvelleInvitation {
  numeroChantier: string
  nomChantier: string
  entite: string
  evaluateur: string
  evaluateurEmail: string
  periodeDe: string
  periodeA: string
  anneeEvaluation: number
  envoyeParNom: string
}

export async function createInvitation(i: NouvelleInvitation): Promise<Invitation> {
  const { data: u } = await client().auth.getUser()
  const { data, error } = await client()
    .from('evaluation_invitations')
    .insert({
      numero_chantier: i.numeroChantier,
      nom_chantier: i.nomChantier,
      entite: i.entite,
      evaluateur: i.evaluateur,
      evaluateur_email: i.evaluateurEmail,
      periode_de: i.periodeDe,
      periode_a: i.periodeA,
      annee_evaluation: i.anneeEvaluation,
      envoye_par: u.user?.id ?? null,
      envoye_par_nom: i.envoyeParNom,
    })
    .select()
    .single()
  if (error) throw error
  return fromRow(data as Row)
}

/** Envoie (ou renvoie) le lien par e-mail via l'Edge Function « envoyer-evaluation ». */
export async function envoyerLien(invitationId: string): Promise<void> {
  const { data, error } = await client().functions.invoke('envoyer-evaluation', { body: { invitationId, appUrl: window.location.origin } })
  if (error) {
    // Le vrai message est dans le corps de la réponse quand l'Edge Function a répondu ; sinon (fonction non déployée,
    // réseau) `context` n'est pas une réponse HTTP : on le dit clairement plutôt que d'afficher « r.json is not a function ».
    const ctx = (error as { context?: unknown }).context
    let detail: string | undefined
    if (ctx && typeof (ctx as Response).json === 'function') {
      // Corps lu une seule fois en texte : { error } (notre fonction), { message } (passerelle Supabase : JWT invalide,
      // fonction introuvable, erreur au démarrage…) ou texte brut ; avec le code HTTP pour le diagnostic.
      const r = ctx as Response
      const brut = await r.text().catch(() => '')
      let msg = brut.slice(0, 300)
      try {
        const j = JSON.parse(brut) as { error?: string; message?: string }
        msg = j.error ?? j.message ?? msg
      } catch {
        /* texte brut */
      }
      detail = `HTTP ${r.status}${msg ? ` — ${msg}` : ''}`
    } else {
      detail = "la fonction d'envoi « envoyer-evaluation » est injoignable (non déployée dans Supabase ?)"
    }
    throw new Error(detail ?? (error as Error).message)
  }
  if (data?.error) throw new Error(data.error)
}

// ---- Côté conducteur (lien, sans compte) ---------------------------------------------------------------------

export interface LienEvaluation {
  numero_chantier: string
  nom_chantier: string
  entite: string
  evaluateur: string
  periode_de: string
  periode_a: string
  annee_evaluation: number
  envoye_par_nom: string
  statut: StatutInvitation
  etat: Partial<EtatSerie>
  evaluations: { fournisseur_id: number | null; fournisseur_nom: string; moyenne: number | null }[]
}

export async function lienGet(token: string): Promise<LienEvaluation | null> {
  const { data, error } = await client().rpc('eval_lien_get', { p_token: token })
  if (error) throw error
  return (data as LienEvaluation | null) ?? null
}

export async function lienAction(token: string, action: 'start' | 'pause' | 'resume' | 'progress' | 'complete', etat?: Partial<EtatSerie>): Promise<StatutInvitation> {
  const { data, error } = await client().rpc('eval_lien_action', { p_token: token, p_action: action, p_etat: etat ?? null })
  if (error) throw error
  return data as StatutInvitation
}

export async function lienSave(
  token: string,
  e: { famille: string; fournisseurId: number | null; fournisseurNom: string; criteres: Record<string, number | null>; moyenne: number | null; remarques: string },
): Promise<void> {
  const { error } = await client().rpc('eval_lien_save', {
    p_token: token,
    p_payload: { famille: e.famille, fournisseur_id: e.fournisseurId, fournisseur_nom: e.fournisseurNom, criteres: e.criteres, moyenne: e.moyenne, remarques: e.remarques },
  })
  if (error) throw error
}
