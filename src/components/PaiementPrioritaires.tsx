import { useMemo, useState } from 'react'
import type { FacturePaiement } from '../data/paiement'
import { ajouteJours, jours, moy } from '../data/paiement'
import prioritaires from '../data/fournisseursPrioritaires.json'
import { dateFichier, exportXlsx } from '../lib/exportExcel'

// Contrôle du paiement des fournisseurs prioritaires (liste « Conditions de paiement — Fournisseurs prioritaires »).
// Pour chaque ligne : condition annoncée (fichier), vérification des acheteurs (X = correcte, sinon la bonne condition),
// condition enregistrée au journal, puis comportement RÉEL de paiement mesuré contre la condition retenue
// (échéance = date de facture + délai ; escompte pris si payé dans le délai d'escompte).

const fmt = (v: number) => Math.round(v).toLocaleString('fr-CH')
const fmt1 = (v: number) => v.toLocaleString('fr-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

interface Prio { nom: string; nfr: number | null; condition: string; acheteur: string; verification: string; accord: boolean; montantTotal: number | null; criticite: string; remarque: string }
const LISTE = prioritaires as Prio[]

const COND = /(\d+)\s*JOURS\s*(NET|(\d+(?:[.,]\d+)?)\s*%)/i
export function lireCondition(c: string | null | undefined): { jours: number; esc: number } | null {
  const m = c ? COND.exec(c) : null
  return m ? { jours: +m[1], esc: m[3] ? +m[3].replace(',', '.') : 0 } : null
}
const norm = (c: string | null | undefined) => { const k = lireCondition(c); return k ? `${k.jours}|${k.esc}` : '' }

type Statut = 'ok' | 'corrigee' | 'non verifiee'

export default function PaiementPrioritaires({ factures, arret, libelle, onZoom }: { factures: FacturePaiement[]; arret: Record<string, string>; libelle: string; onZoom?: (nom: string) => void }) {
  const [acheteur, setAcheteur] = useState('')
  const [seulementEcarts, setSeulementEcarts] = useState(false)

  const lignes = useMemo(() => {
    const parNfr = new Map<number, FacturePaiement[]>()
    for (const f of factures) (parNfr.get(f.nfr) ?? parNfr.set(f.nfr, []).get(f.nfr)!).push(f)
    return LISTE.map((p) => {
      const l = (p.nfr != null ? parNfr.get(p.nfr) : undefined) ?? []
      const statut: Statut = /^x$/i.test(p.verification) ? 'ok' : p.verification ? 'corrigee' : 'non verifiee'
      const retenue = statut === 'corrigee' ? p.verification : p.condition
      const k = lireCondition(retenue)
      // Condition la plus fréquente au journal.
      const freq = new Map<string, number>()
      for (const f of l) if (f.cond) freq.set(f.cond, (freq.get(f.cond) ?? 0) + 1)
      const journal = [...freq.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
      const ecart = !!journal && !!k && norm(journal) !== norm(retenue)
      // Mesure contre la condition retenue.
      let nbATemps = 0, nbRetard = 0, nbImp = 0, htImp = 0, nbEscOk = 0, nbEsc = 0
      const delais: number[] = [], retards: number[] = []
      for (const f of l) {
        if (!f.doc || !k) continue
        const ech = ajouteJours(f.doc, k.jours)
        if (f.pay) {
          delais.push(jours(f.doc, f.pay))
          const r = jours(ech, f.pay)
          if (r <= 0) nbATemps++; else { nbRetard++; retards.push(r) }
          if (k.esc > 0) { nbEsc++; if (jours(f.doc, f.pay) <= k.jours) nbEscOk++ }
        } else if (ech <= (arret[f.annee] ?? '0000')) { nbImp++; htImp += f.ht }
      }
      const base = nbATemps + nbRetard + nbImp
      return {
        ...p, statut, retenue, journal, ecart,
        nb: l.length, ht: l.reduce((t, f) => t + f.ht, 0),
        delai: moy(delais), retardMoyen: moy(retards), nbImp, htImp,
        taux: base ? (nbATemps / base) * 100 : null,
        tauxEsc: k && k.esc > 0 && nbEsc ? (nbEscOk / nbEsc) * 100 : null,
        nomJournal: l[0]?.nom ?? p.nom,
      }
    })
  }, [factures, arret])

  const acheteurs = [...new Set(LISTE.map((p) => p.acheteur))].sort()
  const vues = lignes.filter((x) => (!acheteur || x.acheteur === acheteur) && (!seulementEcarts || x.ecart || x.statut !== 'ok' || (x.taux != null && x.taux < 90)))
  const nbNonVerif = lignes.filter((x) => x.statut === 'non verifiee').length
  const nbCorr = lignes.filter((x) => x.statut === 'corrigee').length
  const nbEcart = lignes.filter((x) => x.ecart).length
  const avecTaux = lignes.filter((x) => x.taux != null)
  const sous90 = avecTaux.filter((x) => (x.taux ?? 100) < 90).length

  const exporter = () =>
    exportXlsx(`controle_paiement_fournisseurs_prioritaires_${dateFichier()}`, [
      {
        nom: 'Fournisseurs prioritaires',
        lignes: [
          [`Contrôle du paiement des fournisseurs prioritaires — ${libelle}`],
          ['Fournisseur', 'N° fournisseur', 'Acheteur', 'Condition (fichier)', 'Vérification', 'Condition retenue', 'Statut vérification', 'Condition au journal', 'Écart journal / retenue', 'Accord commercial', 'Niveau de criticité', 'Montant total (fichier)', 'Factures', 'Montant HT période', 'Délai moyen réel (j)', 'Payées dans le délai retenu (%)', 'Retard moyen (j)', 'Impayées échues (nb)', 'Impayées échues (HT)', 'Escompte pris (%)', 'Remarques'],
          ...lignes.map((x) => [
            x.nom, x.nfr, x.acheteur, x.condition, x.verification, x.retenue, x.statut === 'ok' ? 'Condition correcte' : x.statut === 'corrigee' ? 'Corrigée' : 'Non vérifiée', x.journal, x.ecart ? 'Oui' : 'Non', x.accord ? 'Oui' : 'Non', x.criticite, x.montantTotal != null ? Math.round(x.montantTotal) : null,
            x.nb, Math.round(x.ht), x.delai != null ? Math.round(x.delai * 10) / 10 : null, x.taux != null ? Math.round(x.taux * 10) / 10 : null, x.retardMoyen != null ? Math.round(x.retardMoyen * 10) / 10 : null, x.nbImp, Math.round(x.htImp), x.tauxEsc != null ? Math.round(x.tauxEsc * 10) / 10 : null, x.remarque,
          ] as (string | number | null)[]),
        ],
      },
    ])

  const badge = (s: Statut) =>
    s === 'ok' ? <span className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-green-100 text-green-700">Vérifiée</span>
    : s === 'corrigee' ? <span className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-amber-100 text-amber-700">Corrigée</span>
    : <span className="text-[10px] font-semibold rounded px-1.5 py-0.5 bg-slate-200 text-slate-600">À vérifier</span>

  return (
    <div className="card overflow-x-auto space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="font-semibold">Contrôle des fournisseurs prioritaires — {libelle}</h4>
        <button className="px-2 py-0.5 rounded-full text-xs font-medium border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 whitespace-nowrap" onClick={exporter}>⬇ Excel</button>
      </div>
      <p className="text-xs text-slate-500">
        {lignes.length} lignes du fichier « Conditions de paiement — fournisseurs prioritaires ». Condition retenue = condition du fichier si la vérification porte un X, sinon la condition corrigée par l'acheteur (sans vérification : condition du fichier, signalée « À vérifier »).
        Le paiement est mesuré contre cette condition (échéance = date de facture + délai) : « Payées dans le délai » = payées à temps / (payées + impayées échues) ; « Escompte pris » = part des factures payées dans le délai d'escompte. « Écart » = la condition la plus fréquente au journal diffère de la condition retenue.
        Le niveau de criticité (1 très peu critique → 5 bloquant) est à renseigner par les acheteurs : colonne vide dans le fichier reçu.
      </p>
      <div className="flex flex-wrap gap-3 text-xs">
        <span className="rounded bg-slate-100 px-2 py-1">À vérifier : <b>{nbNonVerif}</b></span>
        <span className="rounded bg-amber-50 px-2 py-1">Conditions corrigées : <b>{nbCorr}</b></span>
        <span className="rounded bg-red-50 px-2 py-1">Écarts avec le journal : <b>{nbEcart}</b></span>
        <span className="rounded bg-red-50 px-2 py-1">Sous l'objectif de 90 % : <b>{sous90}</b> / {avecTaux.length}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <select className="input !w-auto !py-1" value={acheteur} onChange={(e) => setAcheteur(e.target.value)}>
          <option value="">Tous les acheteurs</option>
          {acheteurs.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <label className="inline-flex items-center gap-1 text-slate-600">
          <input type="checkbox" checked={seulementEcarts} onChange={(e) => setSeulementEcarts(e.target.checked)} />
          Seulement les points d'attention (à vérifier, corrigée, écart, taux &lt; 90 %)
        </label>
      </div>
      <table className="text-xs w-full">
        <thead>
          <tr className="text-left text-slate-500 border-b border-slate-200">
            <th className="py-1 px-2">Fournisseur</th>
            <th className="py-1 px-2">Acheteur</th>
            <th className="py-1 px-2">Condition fichier</th>
            <th className="py-1 px-2">Vérification</th>
            <th className="py-1 px-2">Condition retenue</th>
            <th className="py-1 px-2">Au journal</th>
            <th className="py-1 px-2 text-right">Factures</th>
            <th className="py-1 px-2 text-right">Montant HT</th>
            <th className="py-1 px-2 text-right">Délai réel</th>
            <th className="py-1 px-2 text-right">Payées dans le délai</th>
            <th className="py-1 px-2 text-right">Retard moyen</th>
            <th className="py-1 px-2 text-right">Impayées échues</th>
            <th className="py-1 px-2 text-right">Escompte pris</th>
          </tr>
        </thead>
        <tbody>
          {vues.map((x, i) => (
            <tr key={`${x.nom}-${i}`} className="border-b border-slate-100 hover:bg-slate-50 align-top">
              <td className="py-1 px-2 font-medium">
                {onZoom && x.nfr != null ? <button className="hover:text-indigo-600 hover:underline text-left" onClick={() => onZoom(x.nomJournal)}>{x.nom}</button> : x.nom}
                {x.accord && <span className="ml-1 text-[10px] text-sky-600" title="Accord commercial">accord</span>}
                {x.remarque && <div className="text-[10px] text-slate-400 font-normal">{x.remarque}</div>}
              </td>
              <td className="py-1 px-2 text-slate-500">{x.acheteur}</td>
              <td className="py-1 px-2 whitespace-nowrap">{x.condition}</td>
              <td className="py-1 px-2 whitespace-nowrap">{badge(x.statut)}{x.statut === 'corrigee' && <span className="ml-1">{x.verification}</span>}</td>
              <td className="py-1 px-2 whitespace-nowrap font-medium">{x.retenue}</td>
              <td className={`py-1 px-2 whitespace-nowrap ${x.ecart ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>{x.journal || '—'}</td>
              <td className="py-1 px-2 text-right tabular-nums">{fmt(x.nb)}</td>
              <td className="py-1 px-2 text-right tabular-nums">{fmt(x.ht)}</td>
              <td className="py-1 px-2 text-right tabular-nums">{x.delai != null ? `${fmt1(x.delai)} j` : '—'}</td>
              <td className="py-1 px-2 text-right tabular-nums font-semibold" style={{ color: x.taux == null ? undefined : x.taux >= 90 ? '#16a34a' : x.taux >= 70 ? '#d97706' : '#dc2626' }}>{x.taux != null ? `${fmt1(x.taux)} %` : '—'}</td>
              <td className="py-1 px-2 text-right tabular-nums">{x.retardMoyen != null ? `${fmt1(x.retardMoyen)} j` : '—'}</td>
              <td className="py-1 px-2 text-right tabular-nums text-slate-600">{x.nbImp ? `${fmt(x.nbImp)} · ${fmt(x.htImp)}` : '—'}</td>
              <td className="py-1 px-2 text-right tabular-nums">{x.tauxEsc != null ? `${fmt1(x.tauxEsc)} %` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
