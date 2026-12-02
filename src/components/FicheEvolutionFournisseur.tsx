import { useEffect, useMemo, useState } from 'react'
import type { EvaluationFormulaire } from '../types'
import { listEvaluationsFormulaire } from '../data/db'
import { normNom } from '../data/evaluationsHistorique'
import type { EvalRecord } from '../data/evaluationsHistorique'
import { noteColor } from '../data/palette'
import { usePeriodeSpend } from '../data/usePeriodeSpend'
import { EvolutionChart } from './DepenseCharts'
import type { LigneDetailChantier } from './DetailChantierEntite'
import DetailChantierEntite, { MatriceEntiteAnnee } from './DetailChantierEntite'

// Page « Évolution » d'un fournisseur (toutes entités, toutes années) : dépense par année, par entité et par chantier,
// et ses 3 dernières notes d'évaluation moyennes. Ouverte au clic sur un nom de fournisseur dans les tableaux de l'Analyse Dépense.

const proche = (a: string, n: string) => a === n || (Math.min(a.length, n.length) >= 8 && (a.startsWith(n) || n.startsWith(a)))
const note2 = (v: number) => v.toLocaleString('fr-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function FicheEvolutionFournisseur({ nom, all, onClose, onFiche }: { nom: string; all: EvalRecord[]; onClose: () => void; onFiche?: (nom: string) => void }) {
  const { toutes, partielles, charge } = usePeriodeSpend()
  const [formulaire, setFormulaire] = useState<EvaluationFormulaire[]>([])
  useEffect(() => { listEvaluationsFormulaire().then(setFormulaire).catch(() => setFormulaire([])) }, [])
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const n = normNom(nom)
  const lignes = useMemo(() => {
    const exact = toutes.find((l) => l.nom === nom)
    const nfr = exact?.nfr
    return toutes.filter((l) => (nfr != null ? l.nfr === nfr : proche(normNom(l.nom), n)))
  }, [toutes, nom, n])
  const nfrs = useMemo(() => new Set(lignes.map((l) => l.nfr)), [lignes])
  const nomDepense = lignes[0]?.nom ?? nom

  const donnees = useMemo(() => {
    const parAnnee = new Map<string, number>()
    const entA = new Map<string, Record<string, number>>()
    const chan = new Map<string, LigneDetailChantier & { ent: Map<string, number> }>()
    for (const l of lignes) {
      parAnnee.set(l.annee, (parAnnee.get(l.annee) ?? 0) + l.montant)
      const k = l.entite ?? 'AUTRES'
      const ea = entA.get(k) ?? {}
      ea[l.annee] = (ea[l.annee] ?? 0) + l.montant
      entA.set(k, ea)
      const code = l.chantier ?? 'NON RENSEIGNE'
      const c = chan.get(code) ?? { code, nom: null, entites: [], cur: 0, prev: 0, parAnnee: {}, ent: new Map<string, number>() }
      if (l.chantierNom) c.nom = l.chantierNom
      c.cur += l.montant
      c.parAnnee![l.annee] = (c.parAnnee![l.annee] ?? 0) + l.montant
      c.ent.set(k, (c.ent.get(k) ?? 0) + l.montant)
      chan.set(code, c)
    }
    const annees = [...parAnnee.keys()].sort()
    return {
      annees,
      points: annees.map((a) => ({ annee: a, valeur: Math.round(parAnnee.get(a)! * 100) / 100, partielle: partielles.includes(a) })),
      entites: [...entA.entries()].map(([entite, pa]) => ({ entite, parAnnee: pa })).sort((a, b) => Object.values(b.parAnnee).reduce((t, v) => t + v, 0) - Object.values(a.parAnnee).reduce((t, v) => t + v, 0)),
      rows: [...chan.values()]
        .map((c) => ({ code: c.code, nom: c.nom, cur: c.cur, prev: 0, parAnnee: c.parAnnee, entites: [...c.ent.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k) }))
        .filter((c) => c.cur !== 0)
        .sort((a, b) => b.cur - a.cur),
    }
  }, [lignes, partielles])

  // 3 dernières notes moyennes (toutes entités confondues) : historique des évaluations + évaluations du formulaire, par année.
  const notes = useMemo(() => {
    const m = new Map<number, number[]>()
    const ajoute = (y: number, v: number | null) => { if (v != null && !Number.isNaN(v)) m.set(y, [...(m.get(y) ?? []), v]) }
    for (const r of all) if (r.note != null && (r.nom === nom || proche(normNom(r.nom), normNom(nomDepense)) || proche(normNom(r.nom), n))) ajoute(r.annee, r.note)
    for (const e of formulaire) if ((e.fournisseurId != null && nfrs.has(e.fournisseurId)) || proche(normNom(e.fournisseurNom), normNom(nomDepense)) || proche(normNom(e.fournisseurNom), n)) ajoute(new Date(e.createdAt).getFullYear(), e.moyenne)
    return [...m.entries()].sort((a, b) => b[0] - a[0]).slice(0, 3).map(([y, v]) => ({ annee: y, note: v.reduce((s, x) => s + x, 0) / v.length, nb: v.length }))
  }, [all, formulaire, nom, nomDepense, n, nfrs])

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-5xl my-6 p-5 space-y-4" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Évolution ${nomDepense}`}>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-lg font-semibold">📈 Évolution — {nomDepense}</h3>
            <p className="text-xs text-slate-500">Montants HT, toutes entités, toutes années.</p>
          </div>
          <div className="flex items-start gap-3">
            <div className="text-right">
              <div className="text-[10px] uppercase text-slate-400">3 dernières notes (moyenne, toutes entités)</div>
              {notes.length === 0 ? (
                <div className="text-xs text-slate-400">Aucune évaluation</div>
              ) : (
                <div className="flex justify-end gap-1.5 mt-0.5">
                  {notes.map((x) => (
                    <span key={x.annee} className="rounded-lg border border-slate-200 px-2 py-0.5 text-xs" title={`${x.nb} évaluation(s)`}>
                      <span className="text-slate-500">{x.annee}</span>{' '}
                      <b style={{ color: noteColor(x.note) }}>{note2(x.note)}</b><span className="text-slate-400"> / 4</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
            {onFiche && <button className="px-2.5 py-1 rounded-lg border border-slate-300 text-sm hover:bg-slate-100 whitespace-nowrap" onClick={() => { onClose(); onFiche(nom) }}>Fiche complète →</button>}
            <button className="px-2.5 py-1 rounded-lg border border-slate-300 text-sm hover:bg-slate-100 whitespace-nowrap" onClick={onClose}>✕ Fermer</button>
          </div>
        </div>
        {!charge ? (
          <p className="text-sm text-slate-500">Chargement…</p>
        ) : lignes.length === 0 ? (
          <p className="text-sm text-slate-500">Aucune dépense trouvée pour ce fournisseur.</p>
        ) : (
          <>
            <EvolutionChart points={donnees.points} />
            <MatriceEntiteAnnee titre="Par entité et par année" rows={donnees.entites} annees={donnees.annees} partielles={partielles} />
            <DetailChantierEntite rows={donnees.rows} libPeriode="Toutes années" libPrev={null} annees={donnees.annees} partielles={partielles} />
          </>
        )}
      </div>
    </div>
  )
}
