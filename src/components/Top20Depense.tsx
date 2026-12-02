import { useEffect, useMemo, useState } from 'react'
import type { DepenseDocument, DepenseFournisseur, DepensesGlobal, GroupeFournisseur, GroupeTotal } from '../data/depenses'
import {
  anneeComptable,
  computeBucketStats,
  formatCurrency,
  loadDepensesFournisseurs,
  loadDepensesGlobal,
  loadGroupesFournisseurs,
  pct,
} from '../data/depenses'
import { entiteLabel } from '../data/palette'
import { dateFichier, exportXlsx } from '../lib/exportExcel'
import { useFiltresSpend } from './FiltresSpend'
import ParetoDepense from './ParetoDepense'

// Pareto + Top 20 fournisseurs + Top 20 groupes fournisseurs par dépense (Analyse fournisseurs).
// Périmètre commun (entité / année) de la barre du haut ; repli « toutes entités / toutes années ».

function ExcelBtn({ onClick }: { onClick: () => void }) {
  return (
    <button className="px-2 py-0.5 rounded-full text-xs font-medium border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 whitespace-nowrap" onClick={onClick}>
      ⬇ Excel
    </button>
  )
}

function CardHead({ titre, onExcel }: { titre: string; onExcel?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-1">
      <h3 className="font-semibold">{titre}</h3>
      {onExcel && <ExcelBtn onClick={onExcel} />}
    </div>
  )
}

interface GroupeAvecMembres extends GroupeTotal {
  /** Noms des fournisseurs du groupe ayant une dépense dans la sélection, du plus gros au plus petit. */
  membres: string[]
}

function TopFournisseursTable({ top20, montantTotal, onZoom }: { top20: { nfr: number; nom: string; montant: number }[]; montantTotal: number; onZoom?: (nom: string) => void }) {
  let cumul = 0
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="text-left text-xs uppercase text-slate-500 border-b border-slate-200">
            <th className="py-2 pr-3">#</th>
            <th className="py-2 pr-3">Fournisseur</th>
            <th className="py-2 pr-3">Montant</th>
            <th className="py-2 pr-3">% du total</th>
            <th className="py-2">% cumulé</th>
          </tr>
        </thead>
        <tbody>
          {top20.map((f, i) => {
            cumul += f.montant
            return (
              <tr key={f.nfr} className="border-b border-slate-100">
                <td className="py-1.5 pr-3 text-slate-400">{i + 1}</td>
                <td className="py-1.5 pr-3 font-medium">{onZoom ? <button className="hover:text-indigo-600 hover:underline text-left" onClick={() => onZoom(f.nom)}>{f.nom}</button> : f.nom}</td>
                <td className="py-1.5 pr-3">{formatCurrency(f.montant)}</td>
                <td className="py-1.5 pr-3">{pct(f.montant, montantTotal)}%</td>
                <td className="py-1.5">{pct(cumul, montantTotal)}%</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="text-xs text-slate-400 mt-2">
        Les écritures intercompagnie (INDUNI &amp; CIE — loyers, refacturations internes) et la caisse de
        compensation (cotisations sociales) sont exclues de toute l'analyse de la dépense, ici comme
        ailleurs dans cet onglet.
      </p>
    </div>
  )
}

function TopGroupesTable({ groupes, montantTotal }: { groupes: GroupeAvecMembres[]; montantTotal: number }) {
  const top20 = groupes.slice(0, 20)
  let cumul = 0
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="text-left text-xs uppercase text-slate-500 border-b border-slate-200">
            <th className="py-2 pr-3">#</th>
            <th className="py-2 pr-3">Groupe</th>
            <th className="py-2 pr-3">Entités</th>
            <th className="py-2 pr-3">Montant</th>
            <th className="py-2 pr-3">% du total</th>
            <th className="py-2">% cumulé</th>
          </tr>
        </thead>
        <tbody>
          {top20.map((g, i) => {
            cumul += g.montantTotal
            return (
              <tr key={g.nom} className="border-b border-slate-100">
                <td className="py-1.5 pr-3 text-slate-400">{i + 1}</td>
                <td className="py-1.5 pr-3 font-medium">
                  {g.nom}
                  {g.parent && <span className="ml-1.5 font-normal text-slate-400">(filiale du {g.parent})</span>}
                  {g.membres.length > 0 && <div className="text-[9px] font-normal leading-tight text-slate-400 mt-0.5 max-w-md">{g.membres.join(' · ')}</div>}
                </td>
                <td className="py-1.5 pr-3">{g.nbEntites}</td>
                <td className="py-1.5 pr-3">{formatCurrency(g.montantTotal)}</td>
                <td className="py-1.5 pr-3">{pct(g.montantTotal, montantTotal)}%</td>
                <td className="py-1.5">{pct(cumul, montantTotal)}%</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="text-xs text-slate-400 mt-2">
        Regroupements de fournisseurs distincts appartenant au même groupe (holding, filiales, entreprises
        sœurs), validés manuellement — voir le fichier de détection de doublons/groupes.
      </p>
    </div>
  )
}


export default function Top20Depense({ onZoom }: { onZoom: (nom: string) => void }) {
  const [data, setData] = useState<DepensesGlobal | null>(null)
  const [groupes, setGroupes] = useState<GroupeFournisseur[] | null>(null)
  const [fournisseurs, setFournisseurs] = useState<DepenseFournisseur[] | null>(null)
  const partage = useFiltresSpend()
  const selectedEntite = partage?.entite || null
  const selectedAnnee = partage ? (partage.annee === 'toutes' ? null : partage.annee || null) : null

  useEffect(() => {
    loadDepensesGlobal().then(setData)
    loadGroupesFournisseurs().then(setGroupes)
    loadDepensesFournisseurs().then(setFournisseurs)
  }, [])

  const filtered = useMemo(() => {
    if (!fournisseurs || !selectedEntite || !selectedAnnee) return null
    const docs: DepenseDocument[] = []
    let nbFournisseurs = 0
    for (const f of fournisseurs) {
      let has = false
      for (const d of f.documents) {
        if (d.entite !== selectedEntite) continue
        if (anneeComptable(d) !== selectedAnnee) continue
        docs.push(d)
        has = true
      }
      if (has) nbFournisseurs++
    }
    return { docs, nbFournisseurs }
  }, [fournisseurs, selectedEntite, selectedAnnee])

  const g = useMemo(() => {
    if (selectedEntite && selectedAnnee) {
      if (!filtered) return undefined
      return { ...computeBucketStats(filtered.docs, false), nbFournisseurs: filtered.nbFournisseurs }
    }
    if (selectedAnnee) return data?.parAnnee[selectedAnnee]
    if (selectedEntite) return data?.parEntite[selectedEntite]
    return data?.global
  }, [filtered, data, selectedEntite, selectedAnnee])

  const top20ForEntite = useMemo(() => {
    if (!selectedEntite && !selectedAnnee) return data?.top20Fournisseurs ?? null
    if (!fournisseurs) return null
    return fournisseurs
      .map((f) => {
        const docs = f.documents.filter(
          (d) => (!selectedEntite || d.entite === selectedEntite) && (!selectedAnnee || anneeComptable(d) === selectedAnnee),
        )
        return { nfr: f.nfr, nom: f.nom, montant: Math.round(docs.reduce((s, d) => s + (d.montant ?? 0), 0) * 100) / 100 }
      })
      .filter((f) => f.montant > 0)
      .sort((a, b) => b.montant - a.montant)
      .slice(0, 20)
  }, [data, fournisseurs, selectedEntite, selectedAnnee])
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

  // Groupes de fournisseurs : somme des membres sur la sélection (masqué quand une seule entité est choisie).
  const groupesEff = useMemo<GroupeAvecMembres[] | null>(() => {
    if (!groupes || !entrees) return null
    const parNfr = new Map<number, number>()
    const noms = new Map<number, string>()
    for (const { d, f } of entrees) {
      parNfr.set(f.nfr, (parNfr.get(f.nfr) ?? 0) + (d.montant ?? 0))
      noms.set(f.nfr, f.nom)
    }
    return groupes
      .map((gr) => {
        const actifs = gr.membres.filter((m) => (parNfr.get(m.nfr) ?? 0) !== 0).sort((a, b) => (parNfr.get(b.nfr) ?? 0) - (parNfr.get(a.nfr) ?? 0))
        const montantTotal = Math.round(gr.membres.reduce((t, m) => t + (parNfr.get(m.nfr) ?? 0), 0) * 100) / 100
        return { nom: gr.nom, parent: gr.parent, montantTotal, nbEntites: gr.membres.length, membres: (actifs.length ? actifs : gr.membres).map((m) => noms.get(m.nfr) ?? m.nom) }
      })
      .filter((gr) => gr.montantTotal !== 0)
      .sort((a, b) => b.montantTotal - a.montantTotal)
  }, [groupes, entrees])

  const contexteXls = [selectedEntite ? entiteLabel(selectedEntite) : 'Toutes entités', selectedAnnee ?? 'Toutes années'].join(' · ')

  if (!g) return <p className="text-sm text-slate-500">Chargement…</p>

  return (
    <>
      <ParetoDepense onZoom={onZoom} />

      <div className="card">
        <CardHead
          titre="Top 20 fournisseurs par dépense"
          onExcel={
            top20ForEntite
              ? () => {
                  let cum = 0
                  exportXlsx(`top20_fournisseurs_${dateFichier()}`, [
                    {
                      nom: 'Top 20',
                      lignes: [[contexteXls], ['Rang', 'Fournisseur', 'Montant CHF HT', '% du total', '% cumulé'], ...top20ForEntite.map((f, i) => { cum += f.montant; return [i + 1, f.nom, f.montant, pct(f.montant, g.montantTotal), pct(cum, g.montantTotal)] as (string | number | null)[] })],
                    },
                  ])
                }
              : undefined
          }
        />
        <p className="text-xs text-slate-500 mb-3">Cliquez un nom pour ouvrir sa fiche fournisseur.</p>
        {top20ForEntite ? (
          <>
            <TopFournisseursTable top20={top20ForEntite} montantTotal={g.montantTotal} onZoom={onZoom} />
            <div className="mt-2 flex flex-wrap gap-2">
              {top20ForEntite.map((f) => (
                <button key={f.nfr} className="text-xs text-indigo-600 hover:underline" onClick={() => onZoom(f.nom)}>
                  {f.nom} →
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-500">Chargement…</p>
        )}
      </div>

      {/* Top 20 groupes : masqué quand on est sur une seule entité. */}
      {!selectedEntite && groupesEff && groupesEff.length > 0 && (
        <div className="card">
          <CardHead
            titre="Top 20 groupes fournisseurs par dépense"
            onExcel={() => {
              let cum = 0
              exportXlsx(`top20_groupes_${dateFichier()}`, [
                {
                  nom: 'Top 20 groupes',
                  lignes: [[contexteXls], ['Rang', 'Groupe', 'Filiale du', 'Fournisseurs du groupe', 'Montant CHF HT', '% du total', '% cumulé'], ...groupesEff.slice(0, 20).map((gr, i) => { cum += gr.montantTotal; return [i + 1, gr.nom, gr.parent ?? null, gr.membres.join(' ; '), gr.montantTotal, pct(gr.montantTotal, g.montantTotal), pct(cum, g.montantTotal)] as (string | number | null)[] })],
                },
              ])
            }}
          />
          <p className="text-xs text-slate-500 mb-3">
            Fournisseurs distincts appartenant au même groupe, agrégés — {contexteXls}. Les fournisseurs du groupe sont indiqués en petit sous son nom.
          </p>
          <TopGroupesTable groupes={groupesEff} montantTotal={g.montantTotal} />
        </div>
      )}
    </>
  )
}
