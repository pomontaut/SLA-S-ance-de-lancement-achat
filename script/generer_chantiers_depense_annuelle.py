#!/usr/bin/env python3
"""Génère public/data/chantiersDepenseAnnuelle.json : dépense HT par chantier et par année (année comptable),
avec l'entité principale du chantier. Petit fichier lu par l'Edge Function « controle-evaluations-chantiers »
(contrôle de fin d'année des chantiers sans évaluation) — à relancer après chaque import de journaux.

Usage : python3 script/generer_chantiers_depense_annuelle.py
"""
import json
from collections import defaultdict
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
fournisseurs = json.loads((RACINE / 'public/data/depensesFournisseurs.json').read_text(encoding='utf-8'))
refs = {c['numero']: c for c in json.loads((RACINE / 'src/data/chantiers.json').read_text(encoding='utf-8'))}

montant = defaultdict(float)                      # (annee, code) -> CHF HT
par_entite = defaultdict(lambda: defaultdict(float))  # code -> entité -> CHF
noms = {}
for f in fournisseurs:
    for d in f['documents']:
        code = d.get('chantier')
        if not code:
            continue
        a = (d.get('dateCofi') or '')[:4] or d.get('anneeAttribution') or (d.get('dateDoc') or '')[:4]
        if not a:
            continue
        m = d.get('montant') or 0
        montant[(a, code)] += m
        par_entite[code][d.get('entite') or 'AUTRES'] += m
        if d.get('chantierNom'):
            noms.setdefault(code, d['chantierNom'])

annees = {}
for (a, code), m in montant.items():
    if m <= 0:
        continue
    ref = refs.get(code)
    ent = ref['entite'] if ref and ref.get('entite') else max(par_entite[code].items(), key=lambda kv: kv[1])[0]
    nom = (ref['nom'] if ref else None) or noms.get(code) or ''
    annees.setdefault(a, []).append({'code': code, 'nom': nom, 'entite': ent, 'montant': round(m, 2)})
for a in annees:
    annees[a].sort(key=lambda x: (x['entite'], -x['montant']))

sortie = RACINE / 'public/data/chantiersDepenseAnnuelle.json'
sortie.write_text(json.dumps({'annees': annees}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print(sortie, {a: len(v) for a, v in sorted(annees.items())})
