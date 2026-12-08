import { useEffect, useMemo, useState } from 'react'
import type { DepenseFournisseur } from '../data/depenses'
import { anneeComptable, formatCurrency, loadDepensesFournisseurs } from '../data/depenses'
import { dateFichier, exportXlsx } from '../lib/exportExcel'
import { MOIS_COURTS, PART_INDUNI } from '../data/spend'
import { MoisChart } from './DepenseCharts'
import { useFiltresSpend } from './FiltresSpend'
import partsData from '../data/consortiumsParts.json'

const NOM_CHANTIER = new Map<string, string>((partsData as { chantier: string; nom: string }[]).map((c) => [c.chantier, c.nom]))
import { contratDe, sousContrat } from '../data/sousContrat'

// Part INDUNI de chaque consortium (tableau « Consortiums 2026 », fourni par le propriétaire) : n° de chantier → % INDUNI.
// Un chantier absent de ce tableau (ou une dépense sans chantier) = « part inconnue ».

// Onglet « Consortium » : dépense HT des documents rattachés au CONSORTIUM (champ `aff`), détaillée pour l'année
// choisie (par défaut l'année en cours, 2026 = janv.–sept.) et comparée à l'année précédente À PÉRIODE ÉGALE
// (même cumul janv.–dernier mois de l'année partielle). Année = date COFI.

interface Ligne {
  nfr: number
  fournisseur: string
  famille: string
  entite: string
  chantier: string
  code: string | null
  /** Part INDUNI (0-100) du chantier d'après le tableau des consortiums ; null = inconnue. */
  part: number | null
  annee: string
  mois: number
  montant: number
  facture: boolean
}

const fmt = (v: number) => Math.round(v).toLocaleString('fr-CH')
const evol = (cur: number, prev: number): number | null => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null)

function Evol({ v }: { v: number | null }) {
  if (v == null) return <span className="text-slate-300">—</span>
  return (
    <span className={`font-semibold ${v < 0 ? 'text-red-600' : v > 0 ? 'text-green-600' : 'text-slate-500'}`}>
      {v > 0 ? '+' : ''}
      {v.toLocaleString('fr-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %
    </span>
  )
}

function Tuile({ titre, cur, prev, annee, prevAnnee, format = fmt }: { titre: string; cur: number | null; prev: number | null; annee: string; prevAnnee: string; format?: (v: number) => string }) {
  return (
    <div className="card">
      <div className="text-xs uppercase text-slate-500">{titre}</div>
      <div className="flex items-baseline gap-2 mt-1">
        <span className="text-2xl font-semibold tabular-nums">{cur != null ? format(cur) : '—'}</span>
        {cur != null && prev != null && <Evol v={evol(cur, prev)} />}
      </div>
      <div className="text-xs text-slate-500 mt-0.5">
        {prevAnnee} (même période) : {prev != null ? format(prev) : '—'}
      </div>
      <div className="text-[10px] text-slate-400">{annee}</div>
    </div>
  )
}

function Section({ titre, onExcel, children }: { titre: string; onExcel?: () => void; children: React.ReactNode }) {
  return (
    <div className="card overflow-x-auto space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="font-semibold">{titre}</h4>
        {onExcel && (
          <button className="px-2 py-0.5 rounded-full text-xs font-medium border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100" onClick={onExcel}>
            ⬇ Excel
          </button>
        )}
      </div>
      {children}
    </div>
  )
}

interface Agg {
  cle: string
  cur: number
  prev: number
  prevPleine: number
  nb: number
  nfr: number
  /** Part INDUNI (CHF) de la période courante, sur les lignes dont la part est connue. */
  induni: number
  /** Part INDUNI (CHF) de la période de comparaison. */
  induniPrev: number
  /** Montant consortium (période courante / comparaison) dont la part INDUNI est inconnue. */
  inconnu: number
  inconnuPrev: number
}

function agreger(lignes: Ligne[], annee: string, prevAnnee: string, moisMax: number, cle: (l: Ligne) => string): Agg[] {
  const m = new Map<string, Agg>()
  for (const l of lignes) {
    const k = cle(l)
    let a = m.get(k)
    if (!a) m.set(k, (a = { cle: k, cur: 0, prev: 0, prevPleine: 0, nb: 0, nfr: l.nfr, induni: 0, induniPrev: 0, inconnu: 0, inconnuPrev: 0 }))
    if (l.annee === annee && l.mois <= moisMax) {
      a.cur += l.montant
      if (l.part == null) a.inconnu += l.montant
      else a.induni += (l.montant * l.part) / 100
      if (l.facture) a.nb++
    } else if (l.annee === prevAnnee) {
      a.prevPleine += l.montant
      if (l.mois <= moisMax) {
        a.prev += l.montant
        if (l.part == null) a.inconnuPrev += l.montant
        else a.induniPrev += (l.montant * l.part) / 100
      }
    }
  }
  return [...m.values()].filter((a) => Math.abs(a.cur) > 0.5 || Math.abs(a.prev) > 0.5).sort((a, b) => b.cur - a.cur || b.prev - a.prev)
}

const fmtPct = (p: number | null) => (p == null ? '' : `${p.toLocaleString('fr-CH', { maximumFractionDigits: 1 })} %`)
/** Aucune part INDUNI connue sur la période courante alors qu'il y a de la dépense. */
const partInconnue = (a: Agg) => a.inconnu > 0.5 && a.induni <= 0.5
/** % INDUNI : celui du consortium (tableau par chantier) sinon part INDUNI ÷ montant à part connue. */
function pctPart(a: Agg, pctChantier?: (a: Agg) => number | null): number | null {
  if (pctChantier) return pctChantier(a)
  const connu = a.cur - a.inconnu
  return partInconnue(a) || connu <= 0 ? null : Math.round((a.induni / connu) * 1000) / 10
}

function TableauComparatif({ titre, lignes, annee, prevAnnee, total, limite, onZoom, colonne, excelNom, onExcel, etiquette, pctChantier }: {
  titre: string
  lignes: Agg[]
  annee: string
  prevAnnee: string
  total: number
  limite?: number
  onZoom?: (nom: string) => void
  colonne: string
  excelNom: string
  onExcel: (nom: string, rows: (string | number | null)[][]) => void
  /** Texte sous le nom (ex. nom du contrat). */
  etiquette?: (a: Agg) => string | null
  /** Tableau par chantier : affiche le % INDUNI du consortium. */
  pctChantier?: (a: Agg) => number | null
}) {
  const [tout, setTout] = useState(false)
  const visibles = limite && !tout ? lignes.slice(0, limite) : lignes
  const excel = () =>
    onExcel(excelNom, [
      [colonne, ...(etiquette ? ['Contrat'] : []), `${annee} consortium 100 % (CHF HT)`, `${prevAnnee} même période`, 'Écart CHF', 'Évolution %', '% du total', `${prevAnnee} année pleine`, 'Nb factures', 'Part INDUNI %', `Part INDUNI ${annee} (CHF)`, `dont part inconnue ${annee} (CHF, consortium 100 %)`, `Part INDUNI ${prevAnnee} même période (CHF)`],
      ...lignes.map((a) => [a.cle, ...(etiquette ? [etiquette(a) ?? ''] : []), Math.round(a.cur), Math.round(a.prev), Math.round(a.cur - a.prev), evol(a.cur, a.prev), total > 0 ? Math.round((a.cur / total) * 1000) / 10 : null, Math.round(a.prevPleine), a.nb, pctPart(a, pctChantier), partInconnue(a) ? 'Part inconnue' : Math.round(a.induni), Math.round(a.inconnu), Math.round(a.induniPrev)]),
    ])
  return (
    <Section titre={titre} onExcel={excel}>
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="text-left text-xs uppercase text-slate-500 border-b border-slate-200">
            <th className="py-2 pr-3">{colonne}</th>
            <th className="py-2 pr-3 text-right">{annee}</th>
            <th className="py-2 pr-3 text-right">{prevAnnee} (même période)</th>
            <th className="py-2 pr-3 text-right">Écart</th>
            <th className="py-2 pr-3 text-right">Évol.</th>
            <th className="py-2 pr-3 text-right">% {annee}</th>
            <th className="py-2 pr-3 text-right">{prevAnnee} année pleine</th>
            <th className="py-2 pr-3 text-right text-indigo-700">Part INDUNI %</th>
            <th className="py-2 pr-3 text-right text-indigo-700">Part INDUNI {annee}</th>
            <th className="py-2 text-right text-indigo-700">Part INDUNI {prevAnnee}</th>
          </tr>
        </thead>
        <tbody>
          {visibles.map((a) => (
            <tr key={a.cle} className="border-b border-slate-100">
              <td className="py-1.5 pr-3">
                {onZoom ? (
                  <button className="text-left text-indigo-700 hover:underline" onClick={() => onZoom(a.cle)}>
                    {a.cle}
                  </button>
                ) : (
                  a.cle
                )}
                {etiquette && etiquette(a) && <div className="text-[10px] text-slate-400">{etiquette(a)}</div>}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums font-medium">{fmt(a.cur)}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">{fmt(a.prev)}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{fmt(a.cur - a.prev)}</td>
              <td className="py-1.5 pr-3 text-right">
                <Evol v={evol(a.cur, a.prev)} />
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-slate-500">{total > 0 ? `${((a.cur / total) * 100).toLocaleString('fr-CH', { maximumFractionDigits: 1 })} %` : ''}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums text-slate-400">{fmt(a.prevPleine)}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{partInconnue(a) ? <span className="text-amber-600">inconnue</span> : fmtPct(pctPart(a, pctChantier))}</td>
              <td className="py-1.5 pr-3 text-right tabular-nums font-medium text-indigo-700">
                {partInconnue(a) ? <span className="text-amber-600 font-normal">Part inconnue</span> : fmt(a.induni)}
                {!partInconnue(a) && a.inconnu > 0.5 && <div className="text-[10px] text-amber-600 font-normal">+ {fmt(a.inconnu)} part inconnue</div>}
              </td>
              <td className="py-1.5 text-right tabular-nums text-slate-500">{a.inconnuPrev > 0.5 && a.induniPrev <= 0.5 ? <span className="text-amber-600">inconnue</span> : fmt(a.induniPrev)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {limite && lignes.length > limite && (
        <button className="text-xs text-indigo-700 hover:underline" onClick={() => setTout(!tout)}>
          {tout ? 'Réduire' : `Voir les ${lignes.length} lignes`}
        </button>
      )}
    </Section>
  )
}

export default function ConsortiumTab({ onZoom }: { onZoom?: (nom: string) => void }) {
  const [fournisseurs, setFournisseurs] = useState<DepenseFournisseur[] | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const partage = useFiltresSpend()
  const [localAnnee, setLocalAnnee] = useState('')

  useEffect(() => {
    loadDepensesFournisseurs().then(setFournisseurs).catch((e) => setErreur(String(e.message ?? e)))
  }, [])

  const lignes = useMemo<Ligne[]>(() => {
    if (!fournisseurs) return []
    const out: Ligne[] = []
    for (const f of fournisseurs) {
      for (const d of f.documents) {
        // Consortium = documents classés CONSORTIUM dans les journaux + tout document d'un chantier du tableau « Consortiums 2026 »
        // (quand la compta du consortium est tenue par un partenaire, les achats d'INDUNI y sont classés « chantier INDUNI »).
        if (d.aff !== 'CONSORTIUM' && !(d.chantier && PART_INDUNI.has(d.chantier))) continue
        const a = anneeComptable(d)
        const date = d.dateCofi || d.dateDoc
        if (!a || !/^\d{4}$/.test(a) || !date) continue
        const m = Number(date.slice(5, 7)) - 1
        out.push({
          nfr: f.nfr,
          fournisseur: f.nom,
          famille: f.familleAchat || 'Non classé',
          entite: d.entite || 'AUTRES',
          chantier: d.chantier ? `${d.chantier}${NOM_CHANTIER.get(d.chantier) ?? d.chantierNom ? ' — ' + (NOM_CHANTIER.get(d.chantier) ?? d.chantierNom) : ''}` : 'Sans chantier',
          code: d.chantier ?? null,
          part: d.chantier && PART_INDUNI.has(d.chantier) ? PART_INDUNI.get(d.chantier)! : null,
          annee: a,
          mois: m >= 0 && m < 12 ? m : 0,
          montant: d.montant ?? 0,
          facture: d.genre === 'Facture' && d.montant != null,
        })
      }
    }
    return out
  }, [fournisseurs])

  const annees = useMemo(() => [...new Set(lignes.filter((l) => Math.abs(l.montant) > 0).map((l) => l.annee))].sort(), [lignes])
  const annee = partage && partage.annee !== 'toutes' && annees.includes(partage.annee) ? partage.annee : localAnnee || annees[annees.length - 1] || ''
  const prevAnnee = String(Number(annee) - 1)

  const moisMax = useMemo(() => {
    let m = -1
    for (const l of lignes) if (l.annee === annee && l.mois > m && l.montant !== 0) m = l.mois
    return m < 0 ? 11 : m
  }, [lignes, annee])
  const partielle = moisMax < 11

  const periode = partielle ? `janv.–${MOIS_COURTS[moisMax]}` : 'année pleine'

  const stats = useMemo(() => {
    const calc = (a: string) => {
      const ls = lignes.filter((l) => l.annee === a && l.mois <= moisMax)
      const fact = ls.filter((l) => l.facture)
      const total = ls.reduce((s, l) => s + l.montant, 0)
      return {
        total,
        nbFactures: fact.length,
        nbFournisseurs: new Set(ls.filter((l) => l.montant > 0).map((l) => l.nfr)).size,
        nbChantiers: new Set(ls.filter((l) => l.montant > 0 && l.chantier !== 'Sans chantier').map((l) => l.chantier)).size,
        moyenne: fact.length ? fact.reduce((s, l) => s + l.montant, 0) / fact.length : null,
      }
    }
    return { cur: calc(annee), prev: calc(prevAnnee) }
  }, [lignes, annee, prevAnnee, moisMax])

  const parMois = useMemo(() => {
    const vals = (a: string) => {
      const v = new Array<number>(12).fill(0)
      for (const l of lignes) if (l.annee === a) v[l.mois] += l.montant
      return v
    }
    return { cur: vals(annee), prev: vals(prevAnnee) }
  }, [lignes, annee, prevAnnee])

  // Part du Consortium dans la dépense totale, même période (le reste = chantiers Induni).
  const partTotale = useMemo(() => {
    if (!fournisseurs) return null
    const tot = (a: string) => {
      let c = 0, t = 0
      for (const f of fournisseurs)
        for (const d of f.documents) {
          if (anneeComptable(d) !== a) continue
          const date = d.dateCofi || d.dateDoc
          const m = date ? Number(date.slice(5, 7)) - 1 : 0
          if (m > moisMax) continue
          const v = d.montant ?? 0
          t += v
          if (d.aff === 'CONSORTIUM') c += v
        }
      return t > 0 ? Math.round((c / t) * 1000) / 10 : null
    }
    return { cur: tot(annee), prev: tot(prevAnnee) }
  }, [fournisseurs, annee, prevAnnee, moisMax])

  const parFournisseur = useMemo(() => agreger(lignes, annee, prevAnnee, moisMax, (l) => l.fournisseur), [lignes, annee, prevAnnee, moisMax])
  // Tous les chantiers du tableau des consortiums apparaissent, même sans dépense sur la période.
  const parChantier = useMemo(() => {
    const liste = agreger(lignes, annee, prevAnnee, moisMax, (l) => l.chantier)
    const codes = new Set(liste.map((a) => a.cle.split(' — ')[0]))
    for (const [code, nom] of NOM_CHANTIER)
      if (!codes.has(code)) liste.push({ cle: `${code} — ${nom}`, cur: 0, prev: 0, prevPleine: 0, nb: 0, nfr: 0, induni: 0, induniPrev: 0, inconnu: 0, inconnuPrev: 0 })
    return liste
  }, [lignes, annee, prevAnnee, moisMax])
  // Tableau spécifique : fournisseurs sous contrat (liste du propriétaire, contrat en vigueur l'année choisie).
  const parContrat = useMemo(() => parFournisseur.filter((a) => sousContrat(a.nfr, annee)), [parFournisseur, annee])
  const parFamille = useMemo(() => agreger(lignes, annee, prevAnnee, moisMax, (l) => l.famille), [lignes, annee, prevAnnee, moisMax])
  const parEntite = useMemo(() => agreger(lignes, annee, prevAnnee, moisMax, (l) => l.entite), [lignes, annee, prevAnnee, moisMax])

  // Fournisseurs nouveaux (dépense en `annee`, aucune avant) et sortis (dépense N-1, plus rien sur la période).
  const mouvements = useMemo(() => {
    const avant = new Set(lignes.filter((l) => l.annee < annee && l.montant > 0).map((l) => l.nfr))
    const nouveaux = parFournisseur.filter((a) => a.cur > 0 && !avant.has(lignes.find((l) => l.fournisseur === a.cle)?.nfr ?? -1))
    const sortis = parFournisseur.filter((a) => a.prev > 0 && a.cur <= 0.5)
    return { nouveaux, sortis }
  }, [lignes, annee, parFournisseur])

  const exporter = (nom: string, rows: (string | number | null)[][]) => exportXlsx(`consortium_${nom}_${annee}_${dateFichier()}`, [{ nom, lignes: rows }])

  if (erreur) return <p className="text-sm text-red-600">{erreur}</p>
  if (!fournisseurs) return <p className="text-sm text-slate-500">Chargement des données de dépense…</p>
  if (!annee) return <p className="text-sm text-slate-500">Aucune dépense Consortium.</p>

  const total = stats.cur.total
  const inconnuTotal = parFournisseur.reduce((s, a) => s + a.inconnu, 0)
  const induniTotal = parFournisseur.reduce((s, a) => s + a.induni, 0)
  const induniPrevTotal = parFournisseur.reduce((s, a) => s + a.induniPrev, 0)
  const inconnuPrevTotal = parFournisseur.reduce((s, a) => s + a.inconnuPrev, 0)

  return (
    <div className="space-y-4">
      <div className="card flex items-center gap-3 flex-wrap">
        <h3 className="font-semibold">Consortium {annee}</h3>
        {!partage && (
          <select className="border rounded px-2 py-1 text-sm" value={annee} onChange={(e) => setLocalAnnee(e.target.value)}>
            {annees.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        )}
        <p className="text-xs text-slate-500">
          Dépense HT des documents rattachés au Consortium, {annee} ({periode}) comparée à {prevAnnee} sur la même période ({periode}). Année = date COFI. Une
          évolution en vert = dépense en hausse, en rouge = dépense en baisse.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Tuile titre="Dépense HT" cur={stats.cur.total} prev={stats.prev.total} annee={annee} prevAnnee={prevAnnee} format={(v) => formatCurrency(v)} />
        <Tuile titre="Factures" cur={stats.cur.nbFactures} prev={stats.prev.nbFactures} annee={annee} prevAnnee={prevAnnee} />
        <Tuile titre="Fournisseurs actifs" cur={stats.cur.nbFournisseurs} prev={stats.prev.nbFournisseurs} annee={annee} prevAnnee={prevAnnee} />
        <Tuile titre="Chantiers actifs" cur={stats.cur.nbChantiers} prev={stats.prev.nbChantiers} annee={annee} prevAnnee={prevAnnee} />
        <Tuile titre="Facture moyenne" cur={stats.cur.moyenne} prev={stats.prev.moyenne} annee={annee} prevAnnee={prevAnnee} format={(v) => formatCurrency(v)} />
      </div>

      <div className="card border-indigo-200 bg-indigo-50/40">
        <div className="text-xs uppercase text-indigo-700">Part INDUNI dans le Consortium (selon le tableau « Consortiums 2026 »)</div>
        <div className="flex items-baseline gap-3 flex-wrap mt-1">
          <span className="text-2xl font-semibold tabular-nums">{formatCurrency(induniTotal)}</span>
          {induniPrevTotal > 0 && <Evol v={evol(induniTotal, induniPrevTotal)} />}
          <span className="text-xs text-slate-500">
            {prevAnnee} (même période) : {formatCurrency(induniPrevTotal)}
          </span>
        </div>
        <div className="text-xs text-amber-700 mt-1">
          Part inconnue : {formatCurrency(inconnuTotal)} de dépense consortium ({total > 0 ? Math.round((inconnuTotal / total) * 100) : 0} %) sans chantier ou sur un chantier absent du tableau —
          non comptés dans la part INDUNI ({prevAnnee} : {formatCurrency(inconnuPrevTotal)}). Les montants « consortium » ailleurs dans l'onglet sont à 100 %.
        </div>
      </div>

      {partTotale && (
        <p className="text-xs text-slate-500">
          Part du Consortium dans la dépense totale ({periode}) : <strong>{partTotale.cur != null ? `${partTotale.cur.toLocaleString('fr-CH')} %` : '—'}</strong> en {annee} contre{' '}
          {partTotale.prev != null ? `${partTotale.prev.toLocaleString('fr-CH')} %` : '—'} en {prevAnnee}.
        </p>
      )}

      <Section
        titre={`Dépense par mois : ${annee} vs ${prevAnnee}`}
        onExcel={() =>
          exporter('par mois', [
            ['Mois', `${annee}`, `${prevAnnee}`, 'Écart', 'Évolution %', `Cumul ${annee}`, `Cumul ${prevAnnee}`],
            ...MOIS_COURTS.map((m, i) => [
              m,
              Math.round(parMois.cur[i]),
              Math.round(parMois.prev[i]),
              Math.round(parMois.cur[i] - parMois.prev[i]),
              evol(parMois.cur[i], parMois.prev[i]),
              Math.round(parMois.cur.slice(0, i + 1).reduce((s, v) => s + v, 0)),
              Math.round(parMois.prev.slice(0, i + 1).reduce((s, v) => s + v, 0)),
            ]),
          ])
        }
      >
        <MoisChart
          mois={MOIS_COURTS}
          series={[
            { cle: prevAnnee, label: prevAnnee, valeurs: parMois.prev },
            { cle: annee, label: annee, valeurs: parMois.cur },
          ]}
        />
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="text-slate-500 border-b border-slate-200">
              <th className="py-1 pr-2 text-left">Mois</th>
              {MOIS_COURTS.map((m) => (
                <th key={m} className="py-1 px-1 text-right">
                  {m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              { l: annee, v: parMois.cur },
              { l: prevAnnee, v: parMois.prev },
            ].map((r) => (
              <tr key={r.l} className="border-b border-slate-100">
                <td className="py-1 pr-2 font-medium">{r.l}</td>
                {r.v.map((v, i) => (
                  <td key={i} className={`py-1 px-1 text-right tabular-nums ${Math.abs(v) < 0.5 ? 'text-slate-300' : ''}`}>
                    {Math.abs(v) < 0.5 ? '—' : fmt(v)}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <td className="py-1 pr-2 text-slate-500">Évol.</td>
              {parMois.cur.map((v, i) => (
                <td key={i} className="py-1 px-1 text-right">
                  {i <= moisMax ? <Evol v={evol(v, parMois.prev[i])} /> : ''}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </Section>

      <TableauComparatif titre="Par fournisseur" lignes={parFournisseur} annee={annee} prevAnnee={prevAnnee} total={total} limite={20} onZoom={onZoom} colonne="Fournisseur" excelNom="par fournisseur" onExcel={exporter} />
      <TableauComparatif titre={`Par chantier : liste complète (${parChantier.length})`} lignes={parChantier} annee={annee} prevAnnee={prevAnnee} total={total} colonne="Chantier" excelNom="par chantier" onExcel={exporter} pctChantier={(a) => PART_INDUNI.get(a.cle.split(' — ')[0]) ?? null} />
      <TableauComparatif
        titre={`Fournisseurs sous contrat (${parContrat.length})`}
        lignes={parContrat}
        annee={annee}
        prevAnnee={prevAnnee}
        total={total}
        onZoom={onZoom}
        colonne="Fournisseur"
        excelNom="sous contrat"
        onExcel={exporter}
        etiquette={(a) => contratDe(a.nfr)}
      />
      <TableauComparatif titre="Par famille d'achat" lignes={parFamille} annee={annee} prevAnnee={prevAnnee} total={total} colonne="Famille" excelNom="par famille" onExcel={exporter} />
      <TableauComparatif titre="Par entité" lignes={parEntite} annee={annee} prevAnnee={prevAnnee} total={total} colonne="Entité" excelNom="par entité" onExcel={exporter} />

      <Section
        titre={`Mouvements de fournisseurs ${annee} vs ${prevAnnee}`}
        onExcel={() =>
          exporter('mouvements', [
            ['Type', 'Fournisseur', `${annee}`, `${prevAnnee} même période`],
            ...mouvements.nouveaux.map((a) => ['Nouveau', a.cle, Math.round(a.cur), Math.round(a.prev)]),
            ...mouvements.sortis.map((a) => ['Sorti', a.cle, Math.round(a.cur), Math.round(a.prev)]),
          ])
        }
      >
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          {[
            { t: `Nouveaux en ${annee} (aucune dépense Consortium avant)`, l: mouvements.nouveaux, k: 'cur' as const },
            { t: `Sortis : dépense en ${prevAnnee}, plus rien en ${annee}`, l: mouvements.sortis, k: 'prev' as const },
          ].map((b) => (
            <div key={b.t}>
              <div className="text-xs uppercase text-slate-500 mb-1">
                {b.t} ({b.l.length})
              </div>
              <ul className="space-y-0.5">
                {b.l
                  .slice()
                  .sort((x, y) => y[b.k] - x[b.k])
                  .slice(0, 15)
                  .map((a) => (
                    <li key={a.cle} className="flex justify-between gap-2">
                      <span className="truncate">{a.cle}</span>
                      <span className="tabular-nums text-slate-600">{fmt(a[b.k])}</span>
                    </li>
                  ))}
                {b.l.length === 0 && <li className="text-slate-400">Aucun</li>}
              </ul>
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}
