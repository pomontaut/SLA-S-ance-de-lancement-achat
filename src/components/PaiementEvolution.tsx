import { useMemo } from 'react'
import type { FacturePaiement, Ventilation } from '../data/paiement'
import { ventiler } from '../data/paiement'
import { MOIS_COURTS, variation } from '../data/spend'
import { dateFichier, exportXlsx } from '../lib/exportExcel'

// Évolution générale des factures : mois par mois puis par trimestre, en NOMBRE et en MONTANT (HT), avec la variation
// en % vs la période précédente et vs la même période de l'année précédente, et le détail à temps / en retard /
// impayées échues. Périmètre = entité du haut ; l'année est celle du périmètre commun (« Toutes années » = dernière année).
// Les factures sont rattachées au mois de leur date COFI (comme toute la dépense).

const fmt = (v: number) => Math.round(v).toLocaleString('fr-CH')
const fmt1 = (v: number) => v.toLocaleString('fr-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

function Evo({ cur, prev }: { cur: number; prev: number | null }) {
  const v = prev == null ? null : variation(cur, prev)
  if (v == null) return <span className="text-slate-300">—</span>
  return (
    <span className={`whitespace-nowrap ${v >= 0 ? 'text-green-600' : 'text-red-600'}`}>
      {v >= 0 ? '▲ +' : '▼ −'}{fmt1(Math.abs(v))} %
    </span>
  )
}

interface Periode {
  cle: string
  lib: string
  partiel: boolean
  cur: Ventilation
  prec: Ventilation | null
  prevAn: Ventilation | null
  libPrec: string
  libPrevAn: string
}

export default function PaiementEvolution({ factures, arret, annee }: { factures: FacturePaiement[]; arret: Record<string, string>; annee: string }) {
  const donnees = useMemo(() => {
    const A = /^\d{4}$/.test(annee) ? annee : String(Math.max(0, ...factures.map((f) => Number(f.annee))))
    const A1 = String(Number(A) - 1)
    let dernier = -1
    for (const f of factures) if (f.annee === A && f.mois > dernier) dernier = f.mois
    if (dernier < 0) return null
    const pour = (a: string, mois: number[]) => ventiler(factures.filter((f) => f.annee === a && mois.includes(f.mois)), arret)
    const mois: Periode[] = []
    for (let m = 0; m <= dernier; m++) {
      const pm = m === 0 ? { a: A1, m: 11 } : { a: A, m: m - 1 }
      mois.push({
        cle: `${A}-${m}`, lib: `${MOIS_COURTS[m]} ${A}`, partiel: false,
        cur: pour(A, [m]), prec: pour(pm.a, [pm.m]), prevAn: pour(A1, [m]),
        libPrec: `${MOIS_COURTS[pm.m]} ${pm.a}`, libPrevAn: `${MOIS_COURTS[m]} ${A1}`,
      })
    }
    const trim: Periode[] = []
    for (let q = 0; q * 3 <= dernier; q++) {
      const ms = [0, 1, 2].map((i) => q * 3 + i).filter((m) => m <= dernier)
      const partiel = ms.length < 3
      const pq = q === 0 ? { a: A1, base: 9 } : { a: A, base: (q - 1) * 3 }
      trim.push({
        cle: `${A}-T${q + 1}`, lib: `T${q + 1} ${A}${partiel ? ` (${MOIS_COURTS[ms[0]]}–${MOIS_COURTS[ms[ms.length - 1]]})` : ''}`, partiel,
        cur: pour(A, ms), prec: pour(pq.a, ms.map((_, i) => pq.base + i)), prevAn: pour(A1, ms),
        libPrec: `T${q === 0 ? 4 : q} ${pq.a}`, libPrevAn: `T${q + 1} ${A1}`,
      })
    }
    return { A, A1, mois, trim }
  }, [factures, arret, annee])

  if (!donnees) return null
  const { A, A1, mois, trim } = donnees

  const exporter = () => {
    const ligne = (p: Periode): (string | number | null)[] => {
      const e = (c: number, pr: number | undefined) => (pr ? Math.round(variation(c, pr)! * 10) / 10 : null)
      return [
        p.lib, p.cur.nb, p.prec ? p.prec.nb : null, e(p.cur.nb, p.prec?.nb), p.prevAn ? p.prevAn.nb : null, e(p.cur.nb, p.prevAn?.nb),
        Math.round(p.cur.ht), p.prec ? Math.round(p.prec.ht) : null, e(p.cur.ht, p.prec?.ht), p.prevAn ? Math.round(p.prevAn.ht) : null, e(p.cur.ht, p.prevAn?.ht),
        p.cur.nbATemps, Math.round(p.cur.htATemps), p.cur.nbRetard, Math.round(p.cur.htRetard), p.cur.nbImpayees, Math.round(p.cur.htImpayees), p.cur.nbEnCours, Math.round(p.cur.htEnCours),
        p.cur.taux != null ? Math.round(p.cur.taux * 10) / 10 : null,
      ]
    }
    const entete = (t: string) => [
      t, 'Nombre de factures', 'Période précédente (nb)', 'Variation vs période précédente (%)', `Même période ${A1} (nb)`, `Variation vs ${A1} (%)`,
      'Montant HT', 'Période précédente (montant)', 'Variation vs période précédente (%)', `Même période ${A1} (montant)`, `Variation vs ${A1} (%)`,
      'Payées à temps (nb)', 'Payées à temps (montant)', 'Payées en retard (nb)', 'Payées en retard (montant)', 'Impayées échues (nb)', 'Impayées échues (montant)', 'Pas encore échues (nb)', 'Pas encore échues (montant)',
      "Taux de paiement à l'échéance (%)",
    ]
    exportXlsx(`paiement_evolution_${dateFichier()}`, [
      { nom: 'Par mois', lignes: [[`Évolution des factures par mois (date COFI), ${A}`], entete('Mois'), ...mois.map(ligne)] },
      { nom: 'Par trimestre', lignes: [[`Évolution des factures par trimestre (date COFI), ${A} — trimestre partiel comparé à la même durée`], entete('Trimestre'), ...trim.map(ligne)] },
    ])
  }

  const table = (titre: string, l: Periode[]) => (
    <div>
      <h5 className="text-sm font-semibold mb-1">{titre}</h5>
      <table className="text-xs w-full">
        <thead>
          <tr className="text-slate-500 border-b border-slate-200 text-right">
            <th className="py-1 px-2 text-left" rowSpan={2}>{titre.includes('trimestre') ? 'Trimestre' : 'Mois'}</th>
            <th className="py-1 px-2 border-l border-slate-100" colSpan={3}>Nombre de factures</th>
            <th className="py-1 px-2 border-l border-slate-100" colSpan={3}>Montant HT (CHF)</th>
            <th className="py-1 px-2 border-l border-slate-100" colSpan={2}>Payées à temps</th>
            <th className="py-1 px-2 border-l border-slate-100" colSpan={2}>Payées en retard</th>
            <th className="py-1 px-2 border-l border-slate-100" colSpan={2}>Impayées échues</th>
            <th className="py-1 px-2 border-l border-slate-100" rowSpan={2}>Taux à l'échéance</th>
          </tr>
          <tr className="text-slate-400 border-b border-slate-200 text-right">
            <th className="py-1 px-2 border-l border-slate-100">Nb</th><th className="py-1 px-2">vs préc.</th><th className="py-1 px-2">vs {A1}</th>
            <th className="py-1 px-2 border-l border-slate-100">Montant</th><th className="py-1 px-2">vs préc.</th><th className="py-1 px-2">vs {A1}</th>
            <th className="py-1 px-2 border-l border-slate-100">Nb</th><th className="py-1 px-2">Montant</th>
            <th className="py-1 px-2 border-l border-slate-100">Nb</th><th className="py-1 px-2">Montant</th>
            <th className="py-1 px-2 border-l border-slate-100">Nb</th><th className="py-1 px-2">Montant</th>
          </tr>
        </thead>
        <tbody>
          {l.map((p) => (
            <tr key={p.cle} className="border-b border-slate-100 text-right">
              <td className="py-1 px-2 text-left font-medium whitespace-nowrap">{p.lib}</td>
              <td className="py-1 px-2 tabular-nums border-l border-slate-100">{fmt(p.cur.nb)}</td>
              <td className="py-1 px-2" title={p.libPrec}><Evo cur={p.cur.nb} prev={p.prec?.nb ?? null} /></td>
              <td className="py-1 px-2" title={p.libPrevAn}><Evo cur={p.cur.nb} prev={p.prevAn?.nb ?? null} /></td>
              <td className="py-1 px-2 tabular-nums font-medium border-l border-slate-100">{fmt(p.cur.ht)}</td>
              <td className="py-1 px-2" title={p.libPrec}><Evo cur={p.cur.ht} prev={p.prec?.ht ?? null} /></td>
              <td className="py-1 px-2" title={p.libPrevAn}><Evo cur={p.cur.ht} prev={p.prevAn?.ht ?? null} /></td>
              <td className="py-1 px-2 tabular-nums text-green-700 border-l border-slate-100">{fmt(p.cur.nbATemps)}</td>
              <td className="py-1 px-2 tabular-nums text-slate-500">{fmt(p.cur.htATemps)}</td>
              <td className="py-1 px-2 tabular-nums text-red-600 border-l border-slate-100">{fmt(p.cur.nbRetard)}</td>
              <td className="py-1 px-2 tabular-nums text-slate-500">{fmt(p.cur.htRetard)}</td>
              <td className="py-1 px-2 tabular-nums text-red-700 border-l border-slate-100">{fmt(p.cur.nbImpayees)}</td>
              <td className="py-1 px-2 tabular-nums text-slate-500">{fmt(p.cur.htImpayees)}</td>
              <td className="py-1 px-2 tabular-nums font-semibold border-l border-slate-100" style={{ color: p.cur.taux == null ? undefined : p.cur.taux >= 90 ? '#16a34a' : p.cur.taux >= 70 ? '#d97706' : '#dc2626' }}>
                {p.cur.taux != null ? `${fmt1(p.cur.taux)} %` : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <div className="card overflow-x-auto space-y-5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="font-semibold">Évolution des factures {A} : par mois puis par trimestre</h4>
        <button className="px-2 py-0.5 rounded-full text-xs font-medium border border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 whitespace-nowrap" onClick={exporter}>⬇ Excel</button>
      </div>
      <p className="text-xs text-slate-500">
        Factures rattachées au mois de leur date COFI, en nombre et en montant HT. Variations en % vs le mois (trimestre) précédent et vs le même mois (trimestre) de {A1} ; un trimestre partiel est comparé à la même durée. Les impayées « échues » le sont à la date d'arrêt de l'année.
        Survolez une variation pour voir la période de comparaison.
      </p>
      {table('Par mois', mois)}
      {table('Par trimestre', trim)}
    </div>
  )
}
