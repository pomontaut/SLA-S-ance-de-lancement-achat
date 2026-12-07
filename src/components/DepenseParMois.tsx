import { useEffect, useMemo, useRef, useState } from 'react'
import { chantierLabel } from '../data/depenses'
import { entiteLabel } from '../data/palette'
import { MOIS_COURTS, groupeAchat, totaux, variation } from '../data/spend'
import type { LigneSpend } from '../data/spend'
import { usePeriodeSpend } from '../data/usePeriodeSpend'
import { MoisChart } from './DepenseCharts'

// Dépense par mois (histogramme, plusieurs années en perspective à iso périmètre sur la même période) ;
// un clic sur une barre ouvre le détail du mois : top fournisseurs / chantiers, fournitures, sous-traitants, entités, tranches de factures.

const fmt = (v: number) => Math.round(v).toLocaleString('fr-CH')
const MOIS_LONGS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

function Evo({ cur, prev }: { cur: number; prev: number }) {
  const v = variation(cur, prev)
  if (v == null) return <span className="text-slate-300">—</span>
  const hausse = v >= 0
  return (
    <span className={`font-semibold whitespace-nowrap ${hausse ? 'text-green-600' : 'text-red-600'}`}>
      {hausse ? '▲ +' : '▼ −'}{Math.abs(v).toLocaleString('fr-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %
    </span>
  )
}

const TRANCHES = [
  { label: "< 2'000", min: 0, max: 2000 },
  { label: "2'001 – 5'000", min: 2000, max: 5000 },
  { label: "5'001 – 10'000", min: 5000, max: 10000 },
  { label: "10'001 – 50'000", min: 10000, max: 50000 },
  { label: "> 50'000", min: 50000, max: Infinity },
]

interface Rang { cle: string; nom: string; cur: number; prev: number; nfr?: number }

function classement(cur: LigneSpend[], prev: LigneSpend[], cle: (l: LigneSpend) => string | null, nom: (l: LigneSpend) => string, n: number): Rang[] {
  const m = new Map<string, Rang>()
  for (const l of cur) {
    const k = cle(l); if (k == null) continue
    const e = m.get(k) ?? { cle: k, nom: nom(l), cur: 0, prev: 0, nfr: l.nfr }
    e.cur += l.montant
    m.set(k, e)
  }
  for (const l of prev) {
    const k = cle(l); if (k == null) continue
    const e = m.get(k) ?? { cle: k, nom: nom(l), cur: 0, prev: 0, nfr: l.nfr }
    e.prev += l.montant
    m.set(k, e)
  }
  return [...m.values()].filter((r) => r.cur > 0).sort((a, b) => b.cur - a.cur).slice(0, n)
}

function Classement({ titre, rangs, total, onZoom, libPrev }: { titre: string; rangs: Rang[]; total: number; onZoom?: (nom: string) => void; libPrev: string }) {
  return (
    <div>
      <h4 className="font-semibold text-sm mb-1">{titre}</h4>
      {rangs.length === 0 ? (
        <p className="text-xs text-slate-400">Aucune dépense.</p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[10px] uppercase text-slate-400 border-b border-slate-200">
              <th className="py-1 pr-2">#</th><th className="pr-2">Nom</th><th className="pr-2 text-right">Montant HT</th><th className="pr-2 text-right">%</th><th className="text-right" title={`vs ${libPrev}`}>vs N-1</th>
            </tr>
          </thead>
          <tbody>
            {rangs.map((r, i) => (
              <tr key={r.cle} className="border-b border-slate-100">
                <td className="py-1 pr-2 text-slate-400">{i + 1}</td>
                <td className="pr-2 font-medium">
                  {onZoom && r.nfr != null ? <button className="text-left hover:underline text-indigo-700" onClick={() => onZoom(r.nom)}>{r.nom}</button> : r.nom}
                </td>
                <td className="pr-2 text-right tabular-nums">{fmt(r.cur)}</td>
                <td className="pr-2 text-right tabular-nums text-slate-500">{total > 0 ? ((r.cur / total) * 100).toFixed(1) : '—'} %</td>
                <td className="text-right"><Evo cur={r.cur} prev={r.prev} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function DetailMois({ lignes, annee, mois, onClose, onZoom }: { lignes: LigneSpend[]; annee: string; mois: number; onClose: () => void; onZoom?: (nom: string) => void }) {
  const an1 = String(Number(annee) - 1)
  const cur = useMemo(() => lignes.filter((l) => l.annee === annee && l.mois === mois), [lignes, annee, mois])
  const prev = useMemo(() => lignes.filter((l) => l.annee === an1 && l.mois === mois), [lignes, an1, mois])
  const tCur = useMemo(() => totaux(cur), [cur])
  const tPrev = useMemo(() => totaux(prev), [prev])
  const libPrev = `${MOIS_COURTS[mois]} ${an1}`
  const contenu = useRef<HTMLDivElement>(null)
  /** Export PDF : ouvre le détail dans une fenêtre d'impression A4 (« Enregistrer au format PDF »). */
  function exporterPdf() {
    const el = contenu.current
    if (!el) return
    const w = window.open('', '_blank')
    if (!w) { window.alert("Le navigateur a bloqué la fenêtre : autorisez les pop-ups pour ce site."); return }
    const styles = [...document.querySelectorAll('link[rel="stylesheet"], style')].map((n) => n.outerHTML).join('\n')
    const titre = `Dépense ${MOIS_LONGS[mois]} ${annee}`
    w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><base href="${document.baseURI}"><title>${titre}</title>${styles}
<style>@page{size:A4;margin:12mm}body{background:#fff;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.no-print{display:none!important}.grid>div{break-inside:avoid}</style></head>
<body><div style="padding:8px 4px">${el.innerHTML}<p style="font-size:10px;color:#94a3b8;margin-top:12px">Évaluations fournisseurs — édité le ${new Date().toLocaleDateString('fr-CH')} — montants HT</p></div></body></html>`)
    w.document.close()
    const lancer = () => { w.focus(); w.print() }
    if (w.document.readyState === 'complete') setTimeout(lancer, 400)
    else w.addEventListener('load', () => setTimeout(lancer, 400))
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const fournisseurs = useMemo(() => classement(cur, prev, (l) => String(l.nfr), (l) => l.nom, 10), [cur, prev])
  const chantiers = useMemo(() => classement(cur, prev, (l) => l.chantier ?? 'NON RENSEIGNE', (l) => chantierLabel(l.chantier ?? 'NON RENSEIGNE', l.chantierNom), 10), [cur, prev])
  const fournitures = useMemo(() => classement(cur.filter((l) => groupeAchat(l.famille) === 'fournitures'), prev.filter((l) => groupeAchat(l.famille) === 'fournitures'), (l) => String(l.nfr), (l) => l.nom, 5), [cur, prev])
  const soustraitants = useMemo(() => classement(cur.filter((l) => groupeAchat(l.famille) === 'soustraitance'), prev.filter((l) => groupeAchat(l.famille) === 'soustraitance'), (l) => String(l.nfr), (l) => l.nom, 5), [cur, prev])
  const entites = useMemo(() => classement(cur, prev, (l) => l.entite ?? 'AUTRES', (l) => entiteLabel(l.entite ?? 'AUTRES'), 50), [cur, prev])
  const typologie = useMemo(() => {
    const ents = [...new Set(cur.filter((l) => l.facture).map((l) => l.entite ?? 'AUTRES'))].sort((a, b) => entiteLabel(a).localeCompare(entiteLabel(b)))
    const cellule = (l: LigneSpend[], t: (typeof TRANCHES)[number]) => l.filter((x) => x.facture && Math.abs(x.montant) >= t.min && Math.abs(x.montant) < t.max).length
    return { ents, lignes: ents.map((e) => { const l = cur.filter((x) => (x.entite ?? 'AUTRES') === e); return { e, cells: TRANCHES.map((t) => cellule(l, t)), tot: l.filter((x) => x.facture).length } }), totaux: TRANCHES.map((t) => cellule(cur, t)), tot: cur.filter((x) => x.facture).length }
  }, [cur])

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto" onClick={onClose}>
      <div ref={contenu} className="bg-white rounded-xl shadow-xl w-full max-w-5xl my-6 p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`Détail ${MOIS_LONGS[mois]} ${annee}`}>
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h3 className="text-lg font-semibold capitalize">{MOIS_LONGS[mois]} {annee}</h3>
            <p className="text-sm text-slate-600">
              <b className="tabular-nums">{fmt(tCur.total)} CHF HT</b> · {fmt(tCur.nbFournisseurs)} fournisseurs · {fmt(tCur.nbFactures)} factures
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              vs {libPrev} ({fmt(tPrev.total)} CHF) : <Evo cur={tCur.total} prev={tPrev.total} /> · fournisseurs : <Evo cur={tCur.nbFournisseurs} prev={tPrev.nbFournisseurs} /> · factures : <Evo cur={tCur.nbFactures} prev={tPrev.nbFactures} />
            </p>
          </div>
          <div className="no-print flex gap-2 shrink-0">
            <button className="px-2.5 py-1 rounded-lg border border-slate-300 text-sm hover:bg-slate-100 whitespace-nowrap" onClick={exporterPdf}>⬇ PDF</button>
            <button className="px-2.5 py-1 rounded-lg border border-slate-300 text-sm hover:bg-slate-100 whitespace-nowrap" onClick={onClose}>✕ Fermer</button>
          </div>
        </div>
        <div className="grid md:grid-cols-2 gap-x-6 gap-y-5">
          <Classement titre="Top 10 fournisseurs" rangs={fournisseurs} total={tCur.total} onZoom={onZoom} libPrev={libPrev} />
          <Classement titre="Top 10 chantiers" rangs={chantiers} total={tCur.total} libPrev={libPrev} />
          <Classement titre="Top 5 fournisseurs de fournitures" rangs={fournitures} total={tCur.total} onZoom={onZoom} libPrev={libPrev} />
          <Classement titre="Top 5 sous-traitants" rangs={soustraitants} total={tCur.total} onZoom={onZoom} libPrev={libPrev} />
          <Classement titre="Répartition par entité" rangs={entites} total={tCur.total} libPrev={libPrev} />
          <div>
            <h4 className="font-semibold text-sm mb-1">Typologie des factures par entité (nombre, CHF)</h4>
            {typologie.tot === 0 ? (
              <p className="text-xs text-slate-400">Aucune facture.</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[10px] uppercase text-slate-400 border-b border-slate-200">
                    <th className="py-1 pr-2">Entité</th>
                    {TRANCHES.map((t) => <th key={t.label} className="pr-2 text-right whitespace-nowrap">{t.label}</th>)}
                    <th className="text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {typologie.lignes.map((r) => (
                    <tr key={r.e} className="border-b border-slate-100">
                      <td className="py-1 pr-2 font-medium">{entiteLabel(r.e)}</td>
                      {r.cells.map((c, i) => <td key={i} className="pr-2 text-right tabular-nums">{c || '·'}</td>)}
                      <td className="text-right tabular-nums font-semibold">{r.tot}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-1 pr-2">Total</td>
                    {typologie.totaux.map((c, i) => <td key={i} className="pr-2 text-right tabular-nums">{c}</td>)}
                    <td className="text-right tabular-nums">{typologie.tot}</td>
                  </tr>
                </tbody>
              </table>
            )}
            <p className="text-[10px] text-slate-400 mt-1">Nombre de factures par tranche de montant (CHF HT) — documents de genre « Facture ».</p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function DepenseParMois({ onZoom }: { onZoom?: (nom: string) => void }) {
  const P = usePeriodeSpend()
  const { base, annees, partielles, charge, entite } = P
  const anneeEnCours = annees.length ? annees[annees.length - 1] : ''
  const [choix, setChoix] = useState<string[] | null>(null)
  const [memePeriode, setMemePeriode] = useState(true)
  const [glissant, setGlissant] = useState(false)
  const [detail, setDetail] = useState<{ annee: string; mois: number } | null>(null)
  const selection = choix ?? (anneeEnCours ? [anneeEnCours, String(Number(anneeEnCours) - 1)].filter((a) => annees.includes(a)) : [])

  const moisMax = useMemo(() => {
    // Borne de la « même période » : dernier mois de l'année partielle (année en cours).
    if (!anneeEnCours || !partielles.includes(anneeEnCours)) return 11
    let m = -1
    for (const l of base) if (l.annee === anneeEnCours && l.montant !== 0 && l.mois > m) m = l.mois
    return m < 0 ? 11 : m
  }, [base, anneeEnCours, partielles])

  // 12 mois glissants : les 12 derniers mois (du plus ancien au plus récent) vs les 12 mois précédents.
  const glis = useMemo(() => {
    if (!anneeEnCours) return null
    const fin = Number(anneeEnCours) * 12 + moisMax
    const idx = (decal: number) => Array.from({ length: 12 }, (_, k) => fin - decal - (11 - k))
    const val = (ids: number[]) => ids.map((i) => base.filter((l) => l.annee === String(Math.floor(i / 12)) && l.mois === i % 12).reduce((t, l) => t + l.montant, 0))
    const cur = idx(0), prev = idx(12)
    return {
      cur, prev,
      etiquettes: cur.map((i) => `${MOIS_COURTS[i % 12].replace('.', '')} ${String(Math.floor(i / 12)).slice(2)}`),
      series: [
        { cle: 'prev', label: '12 mois précédents', valeurs: val(prev) },
        { cle: 'cur', label: `12 derniers mois (jusqu'à ${MOIS_COURTS[moisMax]} ${anneeEnCours})`, valeurs: val(cur) },
      ],
    }
  }, [base, anneeEnCours, moisMax])

  const series = useMemo(() => {
    const dernier = memePeriode ? moisMax : 11
    return [...selection].sort().map((a) => {
      const v = Array<number>(12).fill(0)
      for (const l of base) if (l.annee === a && l.mois <= dernier) v[l.mois] += l.montant
      return { cle: a, label: partielles.includes(a) ? `${a} (partielle)` : a, valeurs: v }
    })
  }, [base, selection.join(','), memePeriode, moisMax, partielles]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!charge) return null
  const basculer = (a: string) => setChoix((c) => { const cur = c ?? selection; return cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a] })
  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h3 className="font-semibold">Dépense par mois (CHF HT){entite ? ` — ${entiteLabel(entite)}` : ''}</h3>
      </div>
      <p className="text-xs text-slate-500 mb-2">Cliquez une barre pour le détail du mois. Cochez plusieurs années pour les comparer.</p>
      <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
        <label className="inline-flex items-center gap-1 mr-2 text-slate-600">
          <input type="checkbox" checked={glissant} onChange={(e) => setGlissant(e.target.checked)} />
          12 mois glissants
        </label>
        {!glissant && annees.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => basculer(a)}
            className={`rounded-full border px-2.5 py-0.5 ${selection.includes(a) ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white border-slate-300 text-slate-600'}`}
          >
            {a}{partielles.includes(a) ? ' (partielle)' : ''}
          </button>
        ))}
        {!glissant && partielles.includes(anneeEnCours) && (
          <label className="inline-flex items-center gap-1 ml-2 text-slate-600">
            <input type="checkbox" checked={memePeriode} onChange={(e) => setMemePeriode(e.target.checked)} />
            Même période pour toutes les années (janv.–{MOIS_COURTS[moisMax]})
          </label>
        )}
      </div>
      {glissant && glis ? (
        <MoisChart
          mois={glis.etiquettes}
          series={glis.series}
          onBarre={(c, m) => { const i = (c === 'cur' ? glis.cur : glis.prev)[m]; setDetail({ annee: String(Math.floor(i / 12)), mois: i % 12 }) }}
        />
      ) : series.length === 0 ? (
        <p className="text-sm text-slate-500">Sélectionnez au moins une année.</p>
      ) : (
        <MoisChart mois={MOIS_COURTS.map((m) => m.replace('.', ''))} series={series} onBarre={(a, m) => setDetail({ annee: a, mois: m })} />
      )}
      {detail && <DetailMois lignes={base} annee={detail.annee} mois={detail.mois} onClose={() => setDetail(null)} onZoom={onZoom ? (n) => { setDetail(null); onZoom(n) } : undefined} />}
    </div>
  )
}
