// Edge Function "envoyer-evaluation" — envoie par e-mail (Resend) le lien d'évaluation d'une invitation au
// conducteur de travaux. Réservée aux comptes ayant le droit « Envoi et suivi des évaluations » (ou admin).
// Body JSON : { invitationId, appUrl? }. Secrets : RESEND_API_KEY, MAIL_FROM, APP_URL (les mêmes qu'admin-users).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } })

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const PERMANENT_ADMIN_EMAILS = ['pomontaut@induni.ch']
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const libMois = (m: string) => `${MOIS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  // Jeton de la session de l'acheteur, vérifié explicitement (plus fiable que getUser() sans argument).
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  const { data: u, error: uErr } = token ? await admin.auth.getUser(token) : { data: { user: null }, error: new Error('jeton absent') }
  if (uErr || !u.user) return json({ error: `Non authentifié (${uErr?.message ?? 'utilisateur introuvable'}).` }, 401)
  let ok = PERMANENT_ADMIN_EMAILS.includes((u.user.email ?? '').toLowerCase())
  if (!ok) {
    const { data: p } = await admin.from('profiles').select('is_admin, can_view_envoi_evaluations').eq('id', u.user.id).maybeSingle()
    ok = Boolean(p?.is_admin || p?.can_view_envoi_evaluations)
  }
  if (!ok) return json({ error: 'Accès refusé.' }, 403)

  let payload: { invitationId?: string; appUrl?: string }
  try { payload = await req.json() } catch { return json({ error: 'Corps JSON invalide.' }, 400) }
  const { data: inv } = await admin.from('evaluation_invitations').select('*').eq('id', payload.invitationId ?? '').maybeSingle()
  if (!inv) return json({ error: 'Invitation introuvable.' }, 404)
  if (inv.statut === 'termine') return json({ error: 'Évaluation déjà terminée : le lien est fermé.' }, 400)

  const apiKey = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('MAIL_FROM')
  if (!apiKey) return json({ error: 'secret RESEND_API_KEY absent dans Supabase (Edge Functions > Secrets)' }, 500)
  if (!from) return json({ error: 'secret MAIL_FROM absent dans Supabase (Edge Functions > Secrets)' }, 500)
  let appUrl = ((Deno.env.get('APP_URL') ?? '').trim() || (payload.appUrl ?? req.headers.get('origin') ?? '').trim())
  if (appUrl && !/^https?:\/\//i.test(appUrl)) appUrl = `https://${appUrl}`
  appUrl = appUrl.replace(/\/+$/, '')
  if (!appUrl) return json({ error: "Adresse de l'app inconnue (secret APP_URL)." }, 500)
  const lien = `${appUrl}/?eval=${inv.token}`

  const html = `
    <p>Bonjour,</p>
    <p>${esc(inv.envoye_par_nom || 'Le service achats')} vous demande d'évaluer les fournisseurs du chantier
       <strong>${esc(inv.numero_chantier)} — ${esc(inv.nom_chantier)}</strong>
       pour la période <strong>${esc(libMois(inv.periode_de))} à ${esc(libMois(inv.periode_a))}</strong>.</p>
    <p><a href="${esc(lien)}">Cliquez ici pour ouvrir l'évaluation</a><br>${esc(lien)}</p>
    <p>Vous pouvez mettre l'évaluation en pause et la reprendre plus tard avec le même lien. Une fois terminée, le lien est fermé.</p>`
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [inv.evaluateur_email], subject: `Évaluation des fournisseurs — chantier ${inv.numero_chantier}`, html }),
    })
    if (!res.ok) return json({ error: `Resend a refusé l'envoi (HTTP ${res.status}) : ${(await res.text().catch(() => '')).slice(0, 300)}`, lien }, 502)
  } catch (e) {
    return json({ error: `Resend injoignable : ${(e as Error).message}`, lien }, 502)
  }
  await admin.from('evaluation_invitations').update({ sent_at: new Date().toISOString() }).eq('id', inv.id)
  return json({ ok: true, lien })
})
