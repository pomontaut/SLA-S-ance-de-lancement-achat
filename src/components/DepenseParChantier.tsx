import { Fragment, useEffect, useMemo, useState } from 'react'
import type { DepenseChantierStats, DepenseDocument, DepenseFournisseur, DepensesGlobal } from '../data/depenses'
import {
  anneeComptable,
  chantierColor,
  chantierLabel,
  computeBucketStats,
  formatCurrency,
  loadDepensesFournisseurs,
  loadDepensesGlobal,
  pct,
} from '../data/depenses'
import { entiteLabel } from '../data/palette'
import { dateFichier, exportXlsx } from '../lib/exportExcel'
import { Camembert } from './DepenseCharts'
import { useFiltresSpend } from './FiltresSpend'

// Dépense par chantier (camembert + tableau avec fournisseurs du chantier), déplacée d'Analyse de la dépense vers Analyse chantier.
// Périmètre commun (entité / année) de la barre du haut.

function CardHead({ titre, onExcel }: { titre: string; onExcel?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-1">
      <h3 className="font-semibold">{titre}</h3>
      {onExcel && (
        <button className="px-2 py-0.5 rounded-full text-xs font-medium border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 whitespace-nowrap" onClick={onExcel}>
          ⬇ Excel
        </button>
      )}
    </div>
  )
}

type ChantierDetail = DepenseChantierStats & {
  entites: { entite: string; montant: number }[]
  fournisseursDetail: { nfr: number; nom: string; montant: number; nbDocuments: number }[]
}

function ChantierTable({
  onZoom,
  parChantier,
  nbChantiers,
  nbChantiersAvecNom,
  montantTotal,
}: {
  onZoom?: (nom: string) => void
  parChantier: ChantierDetail[]
  nbChantiers: number
  nbChantiersAvecNom: number
  montantTotal: number
}) {
  const [showAll, setShowAll] = useState(false)
  const [ouvert, setOuvert] = useState<string | null>(null)
  const rows = showAll ? parChantier : parChantier.slice(0, 20)
  return (
    <div className="overflow-x-auto">
      <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-xs text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: chantierColor(false) }} />
          Chantier Induni
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: chantierColor(true) }} />
          Consortium
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ backgroundColor: chantierColor(null) }} />
          Non identifié
        </span>
      </div>
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="text-left text-xs uppercase text-slate-500 border-b border-slate-200">
            <th className="py-2 pr-3">Chantier</th>
            <th className="py-2 pr-3">Entité</th>
            <th className="py-2 pr-3">Technicien</th>
            <th className="py-2 pr-3">Montant</th>
            <th className="py-2 pr-3">% du total</th>
            <th className="py-2 pr-3">Documents</th>
            <th className="py-2 pr-3">Nb factures</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <Fragment key={c.code}>
              <tr className="border-b border-slate-100 cursor-pointer hover:bg-slate-50" onClick={() => setOuvert(ouvert === c.code ? null : c.code)}>
                <td className="py-1.5 pr-3">
                  <span className="text-slate-400 mr-1">{ouvert === c.code ? '▾' : '▸'}</span>
                  <span
                    className="inline-block w-2 h-2 rounded-full mr-1.5 align-middle"
                    style={{ backgroundColor: chantierColor(c.consortium) }}
                  />
                  {chantierLabel(c.code, c.nom)}
                </td>
                <td className="py-1.5 pr-3 text-slate-600">{c.entites.map((e) => entiteLabel(e.entite)).join(', ') || '—'}</td>
                <td className="py-1.5 pr-3 text-slate-500">{c.technicien ?? '—'}</td>
                <td className="py-1.5 pr-3 font-medium">{formatCurrency(c.montantTotal)}</td>
                <td className="py-1.5 pr-3">{pct(c.montantTotal, montantTotal)}%</td>
                <td className="py-1.5 pr-3">{c.nbDocuments}</td>
                <td className="py-1.5 pr-3">{c.nbFactures}</td>
              </tr>
              {ouvert === c.code && (
                <tr className="bg-slate-50 border-b border-slate-100">
                  <td colSpan={7} className="px-4 py-2">
                    <div className="text-xs font-semibold text-slate-600 mb-1">
                      Fournisseurs du chantier ({c.fournisseursDetail.length}) — entité :{' '}
                      {c.entites.map((e) => `${entiteLabel(e.entite)} (${formatCurrency(e.montant)})`).join(' · ') || '—'}
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        {c.fournisseursDetail.map((f) => (
                          <tr key={f.nfr} className="border-b border-slate-200/60">
                            <td className="py-1 pr-3">{onZoom ? <button className="hover:text-indigo-600 hover:underline text-left" onClick={() => onZoom(f.nom)}>{f.nom}</button> : f.nom}</td>
                            <td className="py-1 pr-3 text-right tabular-nums font-medium">{formatCurrency(f.montant)}</td>
                            <td className="py-1 pr-3 text-right tabular-nums text-slate-500">{pct(f.montant, c.montantTotal)}%</td>
                            <td className="py-1 text-right text-slate-500">{f.nbDocuments} doc.</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {parChantier.length > 20 && (
        <button className="text-xs text-indigo-600 hover:underline mt-2" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Réduire' : `Afficher les ${parChantier.length} chantiers`}
        </button>
      )}
      <p className="text-xs text-slate-400 mt-2">
        {nbChantiers} chantier(s) pour cette sélection, triés par montant décroissant — noms retrouvés pour {nbChantiersAvecNom} d'entre eux
        (référentiel des chantiers). Le code consortium/Induni est celui du chantier, qui ne coïncide pas toujours avec le champ « Aff. » du
        document (~18 % d'écart constaté).
      </p>
    </div>
  )
}

export default function DepenseParChantier({ onZoom }: { onZoom?: (nom: string) => void }) {
  const [data, setData] = useState<DepensesGlobal | null>(null)
  const [fournisseurs, setFournisseurs] = useState<DepenseFournisseur[] | null>(null)
  const partage = useFiltresSpend()
  const selectedEntite = partage?.entite || null
  const selectedAnnee = partage ? (partage.annee === 'toutes' ? null : partage.annee || null) : null

  useEffect(() => {
    loadDepensesGlobal().then(setData)
    loadDepensesFournisseurs().then(setFournisseurs)
  }, [])

  const entrees = useMemo(() => {
    if (!fournisseurs) return null
    const out: { d: DepenseDocument; f: DepenseFournisseur }[] = []
    for (const f of fournisseurs) {
      for (const d of f.documents) {
        if (selectedEntite && d.entite !== selectedEntite) continue
        if (selectedAnnee && anneeComptable(d) !== selectedAnnee) continue
        out.push({ d, f })
      }
    }
    return out
  }, [fournisseurs, selectedEntite, selectedAnnee])

  function grouper<K extends string>(cle: (e: { d: DepenseDocument; f: DepenseFournisseur }) => K | null) {
    const m = new Map<K, { d: DepenseDocument; f: DepenseFournisseur }[]>()
    for (const e of entrees ?? []) {
      const k = cle(e)
      if (k == null) continue
      const l = m.get(k)
      if (l) l.push(e)
      else m.set(k, [e])
    }
    return m
  }

  const chantierEff = useMemo(() => {
    if (!entrees) return null
    const techniciens = new Map((data?.parChantier ?? []).map((c) => [c.code, c.technicien]))
    const m = grouper((e) => e.d.chantier ?? 'NON RENSEIGNE')
    const rows: ChantierDetail[] = [...m].map(([code, l]) => {
      const docs = l.map((e) => e.d)
      const parEnt = new Map<string, number>()
      const parFour = new Map<number, { nfr: number; nom: string; montant: number; nbDocuments: number }>()
      for (const { d, f } of l) {
        const k = d.entite ?? 'AUTRES'
        parEnt.set(k, (parEnt.get(k) ?? 0) + (d.montant ?? 0))
        const x = parFour.get(f.nfr) ?? { nfr: f.nfr, nom: f.nom, montant: 0, nbDocuments: 0 }
        x.montant += d.montant ?? 0
        x.nbDocuments += 1
        parFour.set(f.nfr, x)
      }
      return {
        entites: [...parEnt].map(([entite, montant]) => ({ entite, montant })).sort((a, b) => b.montant - a.montant),
        fournisseursDetail: [...parFour.values()].sort((a, b) => b.montant - a.montant),
        ...computeBucketStats(docs, true),
        nbFournisseurs: new Set(l.map((e) => e.f.nfr)).size,
        code,
        nom: docs.find((d) => d.chantierNom)?.chantierNom ?? null,
        consortium: docs.find((d) => d.chantierConsortium != null)?.chantierConsortium ?? null,
        technicien: techniciens.get(code) ?? null,
      }
    })
    rows.sort((a, b) => b.montantTotal - a.montantTotal)
    return { rows, nbAvecNom: rows.filter((r) => r.nom).length }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entrees, data])

  const g = useMemo(() => {
    if (selectedEntite && selectedAnnee) return entrees ? computeBucketStats(entrees.map((e) => e.d), false) : undefined
    if (selectedAnnee) return data?.parAnnee[selectedAnnee]
    if (selectedEntite) return data?.parEntite[selectedEntite]
    return data?.global
  }, [entrees, data, selectedEntite, selectedAnnee])
  const contexteXls = [selectedEntite ? entiteLabel(selectedEntite) : 'Toutes entités', selectedAnnee ?? 'Toutes années'].join(' · ')

  if (!g) return <p className="text-sm text-slate-500">Chargement…</p>

  return (
      <div className="card">
        <CardHead
          titre="Dépense par chantier"
          onExcel={
            chantierEff
              ? () =>
                  exportXlsx(`depense_par_chantier_${dateFichier()}`, [
                    {
                      nom: 'Par chantier',
                      lignes: [
                        [contexteXls],
                        ['Chantier', 'Entité', 'Technicien', 'Montant CHF HT', '% du total', 'Documents', 'Factures'],
                        ...chantierEff.rows.map((c) => [chantierLabel(c.code, c.nom), c.entites.map((e) => entiteLabel(e.entite)).join(', '), c.technicien, c.montantTotal, pct(c.montantTotal, g.montantTotal), c.nbDocuments, c.nbFactures] as (string | number | null)[]),
                      ],
                    },
                  ])
              : undefined
          }
        />
        <p className="text-xs text-slate-500 mb-3">
          {contexteXls}. « Chantier » = numéro « SECT Débit » du journal comptable.
        </p>
        {chantierEff ? (
          <div className="space-y-4">
            <Camembert lignes={chantierEff.rows.map((c) => ({ label: chantierLabel(c.code, c.nom), valeur: c.montantTotal }))} />
            <ChantierTable onZoom={onZoom} parChantier={chantierEff.rows} nbChantiers={chantierEff.rows.length} nbChantiersAvecNom={chantierEff.nbAvecNom} montantTotal={g.montantTotal} />
          </div>
        ) : (
          <p className="text-sm text-slate-500">Chargement…</p>
        )}
      </div>
  )
}
