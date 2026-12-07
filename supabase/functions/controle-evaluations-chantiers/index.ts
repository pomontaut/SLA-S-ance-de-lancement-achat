// Edge Function "controle-evaluations-chantiers" — contrôle de fin d'année : liste, par entité, les chantiers
// qui ont une dépense dans l'année mais AUCUNE évaluation du formulaire (aucun fournisseur évalué sur le chantier
// pendant l'année), puis l'envoie par e-mail à l'administrateur (ALERT_EMAIL, par défaut pomontaut@induni.ch).
//
// Déclenchement :
//   - automatique le 31.12 : pg_cron (supabase/migration_alerte_evaluations_chantiers.sql) avec l'en-tête x-cron-secret ;
//   - manuel : bouton « Contrôle des évaluations par chantier » dans Administration (JWT d'un administrateur).
// Body JSON facultatif : { annee?: "2026", dryRun?: true }  (dryRun = renvoie la liste sans envoyer d'e-mail).
//
// Données de dépense : petit fichier public/data/chantiersDepenseAnnuelle.json (script/generer_chantiers_depense_annuelle.py),
// lu sur l'application (APP_URL). Les évaluations viennent de la table evaluations_formulaire (n° de chantier + année de saisie).
// Secrets (Edge Functions > Secrets) : RESEND_API_KEY, MAIL_FROM, APP_URL (déjà utilisés par admin-users), CRON_SECRET,
// ALERT_EMAIL (facultatif).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const PERMANENT_ADMIN_EMAILS = ['pomontaut@induni.ch']

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } })
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const chf = (v: number) => Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "'")
const anneeZurich = () => Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric' }).format(new Date()))

interface Chantier { code: string; nom: string; entite: string; montant: number }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  // Autorisation : secret du cron, sinon administrateur connecté.
  const cronSecret = Deno.env.get('CRON_SECRET')
  const fromCron = !!cronSecret && req.headers.get('x-cron-secret') === cronSecret
  if (!fromCron) {
    const callerClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: caller, error } = await callerClient.auth.getUser()
    if (error || !caller.user) return json({ error: 'Non authentifié.' }, 401)
    let isAdmin = PERMANENT_ADMIN_EMAILS.includes((caller.user.email ?? '').toLowerCase())
    if (!isAdmin) {
      const { data: p } = await admin.from('profiles').select('is_admin').eq('id', caller.user.id).maybeSingle()
      isAdmin = Boolean(p?.is_admin)
    }
    if (!isAdmin) return json({ error: 'Accès réservé aux administrateurs.' }, 403)
  }

  let payload: { annee?: string; dryRun?: boolean } = {}
  try { payload = await req.json() } catch { /* corps vide autorisé */ }
  const annee = String(payload.annee || anneeZurich())
  const dryRun = Boolean(payload.dryRun)

  const appUrl = (Deno.env.get('APP_URL') ?? '').trim().replace(/\/+$/, '')
  if (!appUrl) return json({ error: 'Secret APP_URL absent (adresse de l\'application, pour lire les chantiers).' }, 500)
  const res = await fetch(`${appUrl}/data/chantiersDepenseAnnuelle.json`)
  if (!res.ok) return json({ error: `Lecture des chantiers impossible (${res.status}).` }, 502)
  const chantiers: Chantier[] = (await res.json()).annees?.[annee] ?? []

  // Chantiers déjà évalués pendant l'année (n° de chantier saisi dans le formulaire).
  const debut = `${annee}-01-01T00:00:00+01:00`
  const fin = `${Number(annee) + 1}-01-01T00:00:00+01:00`
  const { data: evals, error: evErr } = await admin
    .from('evaluations_formulaire').select('numero_chantier').gte('created_at', debut).lt('created_at', fin)
  if (evErr) return json({ error: evErr.message }, 500)
  const evalues = new Set((evals ?? []).map((e: { numero_chantier: string }) => String(e.numero_chantier).trim()))

  const sans = chantiers.filter((c) => !evalues.has(c.code))
  const parEntite = new Map<string, Chantier[]>()
  for (const c of sans) parEntite.set(c.entite, [...(parEntite.get(c.entite) ?? []), c])
  const entites = [...parEntite.keys()].sort((a, b) => a.localeCompare(b))
  const resume = {
    annee,
    chantiersAvecDepense: chantiers.length,
    chantiersSansEvaluation: sans.length,
    parEntite: Object.fromEntries(entites.map((e) => [e, parEntite.get(e)!.length])),
  }
  if (dryRun) return json({ ok: true, dryRun: true, ...resume, chantiers: sans })

  const sujet = sans.length
    ? `Évaluations fournisseurs — ${sans.length} chantier(s) sans évaluation en ${annee}`
    : `Évaluations fournisseurs — tous les chantiers ont une évaluation en ${annee}`
  const blocs = entites.map((e) => {
    const l = parEntite.get(e)!
    const total = l.reduce((s, c) => s + c.montant, 0)
    return `<h3 style="margin:18px 0 4px">${esc(e)} — ${l.length} chantier(s), ${chf(total)} CHF HT</h3>
<table cellpadding="5" cellspacing="0" style="border-collapse:collapse;font-size:13px;min-width:420px">
<tr style="background:#f1f5f9;text-align:left"><th>N° chantier</th><th>Nom</th><th style="text-align:right">Dépense ${annee} (CHF HT)</th></tr>
${l.map((c) => `<tr style="border-top:1px solid #e2e8f0"><td>${esc(c.code)}</td><td>${esc(c.nom || '—')}</td><td style="text-align:right">${chf(c.montant)}</td></tr>`).join('')}
</table>`
  }).join('')
  const html = `<div style="font-family:Arial,sans-serif;color:#0f172a">
<h2 style="margin:0 0 6px">Contrôle des évaluations par chantier — ${annee}</h2>
<p style="margin:0">${chantiers.length} chantiers ont une dépense en ${annee} ; <b>${sans.length}</b> n'ont aucune évaluation (aucun fournisseur évalué sur le chantier).</p>
${blocs || '<p>Tous les chantiers avec dépense ont au moins une évaluation. 👍</p>'}
<p style="color:#94a3b8;font-size:11px;margin-top:20px">Montants HT. Dépense issue des journaux importés dans l'outil Évaluations fournisseurs ; évaluations = Formulaire d'évaluation saisi en ${annee}.</p></div>`

  const apiKey = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('MAIL_FROM')
  if (!apiKey || !from) return json({ error: 'Secrets RESEND_API_KEY / MAIL_FROM absents (Edge Functions > Secrets).', ...resume }, 500)
  const to = (Deno.env.get('ALERT_EMAIL') ?? 'pomontaut@induni.ch').trim()
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject: sujet, html }),
  })
  if (!r.ok) return json({ error: `Envoi de l'e-mail refusé (${r.status}) : ${(await r.text()).slice(0, 300)}`, ...resume }, 502)
  return json({ ok: true, envoyeA: to, ...resume })
})
