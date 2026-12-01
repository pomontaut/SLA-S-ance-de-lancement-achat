import { useEffect, useMemo, useState } from 'react'
import type { DepenseFournisseur } from '../data/depenses'
import { loadDepensesFournisseurs, loadDepensesGlobal } from '../data/depenses'
import { MOIS_COURTS, SEUIL_QUEUE_CHF, dernierMois, lignesSpend, variation } from '../data/spend'
import { entiteLabel } from '../data/palette'
import { dateFichier, exportXlsx } from '../lib/exportExcel'
import { EvolutionChart } from './DepenseCharts'
import type { LigneDetailChantier } from './DetailChantierEntite'
import DetailChantierEntite, { MatriceEntiteAnnee } from './DetailChantierEntite'
import { useFiltresSpend } from './FiltresSpend'
import Top50Fournisseurs from './Top50Fournisseurs'
import ActiviteFournisseurs from './ActiviteFournisseurs'
import HaussesBaisses from './HaussesBaisses'
import Top20Depense from './Top20Depense'
import ConcentrationFournisseurs, { RappelDepense } from './ConcentrationFournisseurs'
import { contratDe, sousContrat } from '../data/sousContrat'

// Analyse fournisseurs : qui sont nos fournisseurs, combien, et que se passe-t-il (nouveaux, sortis du panel, hausses,
// baisses, petits fournisseurs à regrouper, fournisseurs communs à plusieurs entités = levier de négociation groupe).
// Même périmètre que les autres onglets (barre du haut) ; comparaison à période égale quand l'année est partielle.

const fmt = (v: number) => Math.round(v).toLocaleString('fr-CH')
const fmt1 = (v: number) => v.toLocaleString('fr-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

type Etiquette = 'nouveau' | 'perdu' | 'hausse' | 'baisse' | 'queue' | 'multi'
const ETIQUETTES: Record<Etiquette, { label: string; classe: string; aide: string }> = {
  nouveau: { label: 'Nouveau', classe: 'bg-sky-100 text-sky-700', aide: "Jamais utilisé avant la période" },
  perdu: { label: 'Sorti du panel', classe: 'bg-slate-200 text-slate-700', aide: "Dans le panel l'an dernier (dépense), plus aucune dépense cette année" },
  hausse: { label: '▲ Hausse', classe: 'bg-orange-100 text-orange-700', aide: "+30 % et plus (écart d'au moins 10'000 CHF)" },
  baisse: { label: '▼ Baisse', classe: 'bg-teal-100 text-teal-700', aide: "−30 % et plus (écart d'au moins 10'000 CHF)" },
  queue: { label: 'Petit fournisseur', classe: 'bg-amber-100 text-amber-700', aide: `Moins de ${SEUIL_QUEUE_CHF.toLocaleString('fr-CH')} CHF sur la période` },
  multi: { label: 'Multi-entités', classe: 'bg-violet-100 text-violet-700', aide: 'Utilisé par plusieurs entités : levier de négociation groupe' },
}

interface Ligne {
  nfr: number
  nom: string
  famille: string
  entites: string[]
  nbChantiers: number
  cur: number
  prev: number
  part: number
  cumul: number
  etiquettes: Etiquette[]
}

export default function AnalyseFournisseursTab({ onZoom }: { onZoom?: (nom: string) => void }) {
  const f = useFiltresSpend()
  const [fournisseurs, setFournisseurs] = useState<DepenseFournisseur[] | null>(null)
  const [partielles, setPartielles] = useState<string[]>([])
  const [recherche, setRecherche] = useState('')
  const [famille, setFamille] = useState('')
  const [contratFiltre, setContratFiltre] = useState<'' | 'oui' | 'non'>('')
  const [filtreEtiquette, setFiltreEtiquette] = useState<Etiquette | ''>('')
  const [tri, setTri] = useState<{ col: 'nom' | 'cur' | 'prev' | 'evol' | 'part'; asc: boolean }>({ col: 'cur', asc: false })
  const [nbAffiche, setNbAffiche] = useState(50)
  const [sel, setSel] = useState<number | null>(null)

  useEffect(() => {
    loadDepensesFournisseurs().then(setFournisseurs)
    loadDepensesGlobal().then((g) => setPartielles(Object.keys(g.anneesPartielles ?? {})))
  }, [])

  const toutes = useMemo(() => (fournisseurs ? lignesSpend(fournisseurs) : []), [fournisseurs])
  const entite = f?.entite ?? ''
  const base = useMemo(() => (entite ? toutes.filter((l) => l.entite === entite) : toutes), [toutes, entite])
  const annees = useMemo(() => [...new Set(toutes.map((l) => l.annee))].sort(), [toutes])
  const comparer = !!f && f.annee !== 'toutes'
  const an = comparer ? f!.annee : annees[annees.length - 1] ?? ''
  const an1 = String(Number(an) - 1)
  const partielle = comparer && partielles.includes(an)
  const moisMax = partielle ? dernierMois(toutes, an) : 11
  const libPeriode = comparer ? (partielle ? `janv.–${MOIS_COURTS[moisMax]} ${an}` : an) : 'Toutes années'
  const libPrev = partielle ? `janv.–${MOIS_COURTS[moisMax]} ${an1}` : an1

  const lignes = useMemo<Ligne[]>(() => {
    const m = new Map<number, { nom: string; famille: string; ent: Set<string>; chant: Set<string>; cur: number; prev: number; avant: boolean }>()
    const get = (nfr: number, nom: string, fam: string) => {
      let e = m.get(nfr)
      if (!e) m.set(nfr, (e = { nom, famille: fam, ent: new Set(), chant: new Set(), cur: 0, prev: 0, avant: false }))
      return e
    }
    for (const l of base) {
      const dansPeriode = comparer ? l.annee === an && l.mois <= moisMax : true
      const dansPrev = comparer && l.annee === an1 && l.mois <= moisMax
      if (comparer && l.annee < an && l.montant !== 0) get(l.nfr, l.nom, l.famille).avant = true
      if (!dansPeriode && !dansPrev) continue
      const e = get(l.nfr, l.nom, l.famille)
      if (dansPeriode) {
        e.cur += l.montant
        e.ent.add(l.entite ?? 'AUTRES')
        if (l.chantier) e.chant.add(l.chantier)
      }
      if (dansPrev) e.prev += l.montant
    }
    const arr = [...m.entries()]
      .filter(([, e]) => e.cur !== 0 || e.prev !== 0)
      .map(([nfr, e]) => {
        const et: Etiquette[] = []
        if (comparer) {
          if (e.cur > 0 && !e.avant && e.prev <= 0) et.push('nouveau')
          if (e.prev > 0 && e.cur <= 0) et.push('perdu')
          if (e.cur > 0 && e.prev > 0 && e.cur - e.prev >= 10000 && e.cur / e.prev >= 1.3) et.push('hausse')
          if (e.cur > 0 && e.prev > 0 && e.prev - e.cur >= 10000 && e.cur / e.prev <= 0.7) et.push('baisse')
        }
        if (e.cur > 0 && e.cur < SEUIL_QUEUE_CHF) et.push('queue')
        if (e.ent.size >= 2) et.push('multi')
        return { nfr, nom: e.nom, famille: e.famille, entites: [...e.ent].sort(), nbChantiers: e.chant.size, cur: e.cur, prev: e.prev, part: 0, cumul: 0, etiquettes: et }
      })
      .sort((a, b) => b.cur - a.cur)
    const total = arr.reduce((t, e) => t + Math.max(0, e.cur), 0)
    let cum = 0
    for (const e of arr) {
      e.part = total > 0 ? (Math.max(0, e.cur) / total) * 100 : 0
      cum += e.part
      e.cumul = cum
    }
    return arr
  }, [base, comparer, an, an1, moisMax])

  // Poids de chaque fournisseur dans les achats de sa famille d'achat (période courante).
  const totalFamille = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lignes) m.set(l.famille, (m.get(l.famille) ?? 0) + Math.max(0, l.cur))
    return m
  }, [lignes])

  const familles = useMemo(() => [...new Set(lignes.map((l) => l.famille))].sort(), [lignes])
  const compteurs = useMemo(() => {
    const c: Record<Etiquette, { nb: number; montant: number }> = { nouveau: { nb: 0, montant: 0 }, perdu: { nb: 0, montant: 0 }, hausse: { nb: 0, montant: 0 }, baisse: { nb: 0, montant: 0 }, queue: { nb: 0, montant: 0 }, multi: { nb: 0, montant: 0 } }
    for (const l of lignes) for (const e of l.etiquettes) {
      c[e].nb++
      c[e].montant += e === 'perdu' ? l.prev : l.cur
    }
    return c
  }, [lignes])

  const filtrees = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    const l = lignes.filter((x) => (!q || x.nom.toLowerCase().includes(q)) && (!famille || x.famille === famille) && (!contratFiltre || (contratFiltre === 'oui') === sousContrat(x.nfr, comparer ? an : undefined)) && (!filtreEtiquette || x.etiquettes.includes(filtreEtiquette)))
    const cle = (x: Ligne) => (tri.col === 'nom' ? x.nom.toLowerCase() : tri.col === 'cur' ? x.cur : tri.col === 'prev' ? x.prev : tri.col === 'part' ? x.part : variation(x.cur, x.prev) ?? -1e9)
    return [...l].sort((a, b) => {
      const va = cle(a), vb = cle(b)
      return (va < vb ? -1 : va > vb ? 1 : 0) * (tri.asc ? 1 : -1)
    })
  }, [lignes, recherche, famille, contratFiltre, filtreEtiquette, tri, comparer, an])

  const detail = sel != null ? lignes.find((l) => l.nfr === sel) ?? null : null
  const evolution = useMemo(() => {
    if (sel == null) return []
    const m = new Map<string, number>()
    for (const l of base) if (l.nfr === sel) m.set(l.annee, (m.get(l.annee) ?? 0) + l.montant)
    return [...m.keys()].sort().map((a) => ({ annee: a, valeur: Math.round(m.get(a)! * 100) / 100, partielle: partielles.includes(a) }))
  }, [sel, base, partielles])
  // Détail du fournisseur sélectionné : par entité et par chantier, une colonne par année.
  const detailAnnees = useMemo(() => {
    if (sel == null) return null
    const anSet = new Set<string>()
    const entA = new Map<string, Record<string, number>>()
    const m = new Map<string, LigneDetailChantier & { ent: Map<string, number> }>()
    for (const l of base) {
      if (l.nfr !== sel) continue
      anSet.add(l.annee)
      const code = l.chantier ?? 'NON RENSEIGNE'
      const k = l.entite ?? 'AUTRES'
      const e = m.get(code) ?? { code, nom: null, entites: [], cur: 0, prev: 0, parAnnee: {}, ent: new Map<string, number>() }
      if (l.chantierNom) e.nom = l.chantierNom
      e.cur += l.montant
      e.parAnnee![l.annee] = (e.parAnnee![l.annee] ?? 0) + l.montant
      e.ent.set(k, (e.ent.get(k) ?? 0) + l.montant)
      m.set(code, e)
      const ea = entA.get(k) ?? {}
      ea[l.annee] = (ea[l.annee] ?? 0) + l.montant
      entA.set(k, ea)
    }
    const rows: LigneDetailChantier[] = [...m.values()]
      .map((e) => ({ code: e.code, nom: e.nom, cur: e.cur, prev: 0, parAnnee: e.parAnnee, entites: [...e.ent.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k) }))
      .filter((e) => e.cur !== 0)
      .sort((a, b) => b.cur - a.cur)
    const tot = (r: Record<string, number>) => Object.values(r).reduce((t, v) => t + v, 0)
    return { annees: [...anSet].sort(), rows, entites: [...entA.entries()].map(([entite, parAnnee]) => ({ entite, parAnnee })).sort((a, b) => tot(b.parAnnee) - tot(a.parAnnee)) }
  }, [sel, base])

  function exporter() {
    exportXlsx(`analyse_fournisseurs_${dateFichier()}`, [
      {
        nom: 'Fournisseurs',
        lignes: [
          [`${entite ? entiteLabel(entite) : 'Toutes entités'} · ${libPeriode}${comparer ? ` vs ${libPrev}` : ''} · CHF HT`],
          ['Fournisseur', 'N° fournisseur', "Famille d'achat", 'Sous contrat', 'Entités', 'Chantiers servis', comparer ? libPrev : '', libPeriode, 'Évolution %', 'Part %', 'Étiquettes'],
          ...filtrees.map((l) => [l.nom, l.nfr, l.famille, sousContrat(l.nfr, comparer ? an : undefined) ? 'oui' : 'non', l.entites.map(entiteLabel).join(', '), l.nbChantiers, comparer ? Math.round(l.prev) : null, Math.round(l.cur), comparer && variation(l.cur, l.prev) != null ? Math.round(variation(l.cur, l.prev)! * 10) / 10 : null, Math.round(l.part * 10) / 10, l.etiquettes.map((e) => ETIQUETTES[e].label).join(' · ')] as (string | number | null)[]),
        ],
      },
    ])
  }

  if (!fournisseurs || !f) return <p className="text-sm text-slate-500">Chargement des fournisseurs…</p>

  const th = (col: typeof tri.col, label: string, droite = true) => (
    <th className={`py-1.5 px-2 ${droite ? 'text-right' : ''} cursor-pointer select-none hover:text-slate-800 whitespace-nowrap`} onClick={() => setTri((t) => ({ col, asc: t.col === col ? !t.asc : false }))}>
      {label}
      {tri.col === col ? (tri.asc ? ' ▲' : ' ▼') : ''}
    </th>
  )

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">
        <strong>{libPeriode}</strong>
        {comparer ? ` comparé à ${libPrev} (même période)` : ''} — {entite ? entiteLabel(entite) : 'toutes entités'} — montants HT — {fmt(lignes.length)} fournisseurs.
      </p>

      <RappelDepense />

      <ActiviteFournisseurs onZoom={onZoom} />

      <ConcentrationFournisseurs />

      <HaussesBaisses onZoom={onZoom} />

      <Top50Fournisseurs onZoom={onZoom} />

      <Top20Depense onZoom={onZoom ?? (() => {})} />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {(Object.keys(ETIQUETTES) as Etiquette[])
          .filter((e) => comparer || e === 'queue' || e === 'multi')
          .map((e) => (
            <button
              key={e}
              title={ETIQUETTES[e].aide}
              onClick={() => {
                setFiltreEtiquette(filtreEtiquette === e ? '' : e)
                setNbAffiche(50)
              }}
              className={`card !p-2 text-left border-2 ${filtreEtiquette === e ? 'border-indigo-500' : 'border-transparent'}`}
            >
              <div className={`inline-block text-[10px] font-semibold rounded px-1.5 py-0.5 ${ETIQUETTES[e].classe}`}>{ETIQUETTES[e].label}</div>
              <div className="text-lg font-bold text-slate-800 leading-tight">{fmt(compteurs[e].nb)}</div>
              <div className="text-[11px] text-slate-500">{fmt(compteurs[e].montant)} CHF</div>
            </button>
          ))}
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input className="input !w-56" placeholder="Rechercher un fournisseur…" value={recherche} onChange={(e) => { setRecherche(e.target.value); setNbAffiche(50) }} />
          <select className="input !w-auto" value={contratFiltre} onChange={(e) => { setContratFiltre(e.target.value as '' | 'oui' | 'non'); setNbAffiche(50) }}>
            <option value="">Sous contrat et hors contrat</option>
            <option value="oui">Sous contrat uniquement</option>
            <option value="non">Hors contrat uniquement</option>
          </select>
          <select className="input !w-auto" value={famille} onChange={(e) => { setFamille(e.target.value); setNbAffiche(50) }}>
            <option value="">Toutes les familles d'achat</option>
            {familles.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
          {filtreEtiquette && (
            <button className="text-xs text-indigo-600 hover:underline" onClick={() => setFiltreEtiquette('')}>
              ✕ {ETIQUETTES[filtreEtiquette].label}
            </button>
          )}
          <span className="text-xs text-slate-400 ml-auto">{fmt(filtrees.length)} fournisseur(s)</span>
          <button className="px-2 py-0.5 rounded-full text-xs font-medium border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100" onClick={exporter}>
            ⬇ Excel
          </button>
        </div>

        {detail && (
          <div className="border border-indigo-200 bg-indigo-50/40 rounded-lg p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h5 className="font-semibold text-sm">
                {detail.nom} <span className="text-xs font-normal text-slate-500">· {detail.famille} · n° {detail.nfr}</span>
              </h5>
              <div className="flex items-center gap-3">
                {onZoom && (
                  <button className="text-xs text-indigo-600 hover:underline" onClick={() => onZoom(detail.nom)}>
                    🔍 Ouvrir la fiche fournisseur
                  </button>
                )}
                <button className="text-xs text-slate-500 hover:text-slate-800" onClick={() => setSel(null)}>
                  ✕ Fermer
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <div className="text-xs font-semibold text-slate-600 mb-1">Évolution année après année (HT)</div>
                <EvolutionChart points={evolution} />
              </div>
              <div>
                {detailAnnees && <MatriceEntiteAnnee titre="Par entité et par année" rows={detailAnnees.entites} annees={detailAnnees.annees} partielles={partielles} />}
              </div>
            </div>
            {detailAnnees && (
              <>
                <DetailChantierEntite rows={detailAnnees.rows} libPeriode="Toutes années" libPrev={null} annees={detailAnnees.annees} partielles={partielles} />
              </>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="text-xs w-full">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                {th('nom', 'Fournisseur', false)}
                <th className="py-1.5 px-2">Famille d'achat</th>
                <th className="py-1.5 px-2 text-right">Part de la famille</th>
                <th className="py-1.5 px-2 text-right">Entités</th>
                <th className="py-1.5 px-2 text-right">Chantiers servis</th>
                {comparer && th('prev', libPrev)}
                {th('cur', libPeriode)}
                {comparer && th('evol', 'Évolution')}
                {th('part', 'Part / cumul')}
                <th className="py-1.5 px-2">Étiquettes</th>
              </tr>
            </thead>
            <tbody>
              {filtrees.slice(0, nbAffiche).map((l) => {
                const v = variation(l.cur, l.prev)
                return (
                  <tr key={l.nfr} className={`border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${sel === l.nfr ? 'bg-indigo-50' : ''}`} onClick={() => setSel(sel === l.nfr ? null : l.nfr)}>
                    <td className="py-1 px-2 font-medium whitespace-nowrap">{l.nom}</td>
                    <td className="py-1 px-2 text-slate-500">{l.famille}</td>
                    <td className="py-1 px-2 text-right tabular-nums text-slate-500">
                      {totalFamille.get(l.famille) ? `${fmt1((Math.max(0, l.cur) / totalFamille.get(l.famille)!) * 100)} %` : '—'}
                    </td>
                    <td className="py-1 px-2 text-right tabular-nums" title={l.entites.map(entiteLabel).join(', ')}>
                      {l.entites.length}
                    </td>
                    <td className="py-1 px-2 text-right tabular-nums">{l.nbChantiers || '—'}</td>
                    {comparer && <td className="py-1 px-2 text-right tabular-nums text-slate-500">{fmt(l.prev)}</td>}
                    <td className="py-1 px-2 text-right tabular-nums font-semibold">{fmt(l.cur)}</td>
                    {comparer && (
                      <td className="py-1 px-2 text-right">
                        {v == null ? <span className="text-slate-300">—</span> : <span className={`font-semibold ${v >= 0 ? 'text-orange-600' : 'text-teal-600'}`}>{v >= 0 ? '▲' : '▼'} {fmt1(Math.abs(v))} %</span>}
                      </td>
                    )}
                    <td className="py-1 px-2 text-right tabular-nums text-slate-500">
                      {fmt1(l.part)} % <span className="text-slate-300">/ {fmt1(l.cumul)} %</span>
                    </td>
                    <td className="py-1 px-2">
                      <div className="flex flex-wrap gap-1">
                        {sousContrat(l.nfr, comparer ? an : undefined) && (
                          <span title={`Contrat ${contratDe(l.nfr)}`} className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-green-100 text-green-700">
                            Sous contrat
                          </span>
                        )}
                        {l.etiquettes.map((e) => (
                          <span key={e} title={ETIQUETTES[e].aide} className={`text-[10px] font-semibold rounded px-1.5 py-0.5 ${ETIQUETTES[e].classe}`}>
                            {ETIQUETTES[e].label}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {filtrees.length > nbAffiche && (
          <button className="text-xs text-indigo-600 hover:underline" onClick={() => setNbAffiche((n) => n + 100)}>
            Afficher 100 de plus ({fmt(filtrees.length - nbAffiche)} restants — l'export Excel les contient tous)
          </button>
        )}
      </div>
    </div>
  )
}
