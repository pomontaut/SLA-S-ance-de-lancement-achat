// Fusion des évaluations saisies via le Formulaire d'évaluation (table evaluations_formulaire)
// dans l'historique des évaluations : tous les tableaux / graphiques d'évaluation et le zoom
// fournisseur sont ainsi mis à jour avec l'année de l'évaluation (année de saisie).
import type { EvaluationFormulaire } from '../types'
import type { EvalRecord } from './evaluationsHistorique'
import { canonicalizeCriteres, normNom } from './evaluationsHistorique'

export function secteurDeEntite(entite: string): string {
  if (entite === 'GC') return 'GC'
  if (entite.startsWith('BAT GE')) return 'BAT GE'
  if (entite.startsWith('BAT VD')) return 'BAT VD'
  if (entite === 'EG GE' || entite === 'EG VD') return 'EG GE/VD'
  if (entite === 'EG VS') return 'EG VS'
  return 'Général'
}

export function typeDeFamille(famille: string): string {
  const f = famille.toUpperCase()
  if (f.startsWith('SOUS-TRAIT')) return 'Sous-traitant'
  if (f.startsWith('TRANSPORT')) return 'Transporteur'
  if (f.startsWith('MARCHAND')) return 'Marchand'
  if (f.startsWith('LEVAGE')) return 'Location'
  if (f.startsWith('INTERIM')) return 'Intérimaire'
  return 'Fournisseur'
}

const moy = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
const r2 = (n: number) => Math.round(n * 100) / 100

/** Une ligne d'historique par (fournisseur, section, année) : moyenne des évaluations du formulaire
 * de l'année ; si l'historique a déjà cette ligne, les deux sont combinés (pondérés par évaluateurs). */
export function fusionnerFormulaire(base: EvalRecord[], formulaire: EvaluationFormulaire[]): EvalRecord[] {
  if (formulaire.length === 0) return base
  type G = { nom: string; secteur: string; annee: number; type: string; evs: EvaluationFormulaire[] }
  const groupes = new Map<string, G>()
  const nomParNorm = new Map<string, string>()
  for (const r of base) if (!nomParNorm.has(normNom(r.nom))) nomParNorm.set(normNom(r.nom), r.nom)
  for (const e of formulaire) {
    if (e.moyenne == null) continue
    const annee = e.anneeEvaluation ?? new Date(e.createdAt).getFullYear()
    if (Number.isNaN(annee)) continue
    const secteur = secteurDeEntite(e.entite ?? '')
    const nom = nomParNorm.get(normNom(e.fournisseurNom)) ?? e.fournisseurNom
    const k = `${normNom(nom)}|${secteur}|${annee}`
    const g = groupes.get(k) ?? { nom, secteur, annee, type: typeDeFamille(e.famille), evs: [] }
    g.evs.push(e)
    groupes.set(k, g)
  }
  const out = base.map((r) => ({ ...r }))
  const index = new Map<string, number>()
  out.forEach((r, i) => index.set(`${normNom(r.nom)}|${r.secteur}|${r.annee}`, i))
  for (const [k, g] of groupes) {
    const notes = g.evs.map((e) => e.moyenne as number)
    const cr = new Map<string, number[]>()
    for (const e of g.evs) for (const [c, v] of Object.entries(canonicalizeCriteres(e.criteres as Record<string, number>))) if (v != null) cr.set(c, [...(cr.get(c) ?? []), v])
    const criteres: Record<string, number> = {}
    for (const [c, v] of cr) criteres[c] = r2(moy(v))
    const evaluateurs = new Set(g.evs.map((e) => e.evaluateur.trim().toLowerCase()).filter(Boolean)).size || 1
    const remarques = g.evs.map((e) => e.remarques).filter(Boolean).join(' | ')
    const i = index.get(k)
    if (i == null) {
      out.push({ nom: g.nom, type: g.type, categorie: '', secteur: g.secteur, annee: g.annee, note: r2(moy(notes)), ca: null, caInduni: null, nbEvaluateurs: evaluateurs, remarques, famille: '', criteres })
    } else {
      const h = out[i]
      const wh = h.nbEvaluateurs ?? 1
      h.note = h.note != null ? r2((h.note * wh + moy(notes) * evaluateurs) / (wh + evaluateurs)) : r2(moy(notes))
      h.nbEvaluateurs = wh + evaluateurs
      h.remarques = [h.remarques, remarques].filter(Boolean).join(' | ')
      h.criteres = { ...criteres, ...(h.criteres ?? {}) }
    }
  }
  return out
}
