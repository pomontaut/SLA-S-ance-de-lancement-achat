#!/usr/bin/env python3
"""Fournisseurs prioritaires (fichier « Conditions de paiement — Fournisseurs prioritaires / niveau de criticité »).
Usage : python3 script/importer_fournisseurs_prioritaires.py fichier.xlsx
Écrit src/data/fournisseursPrioritaires.json : une ligne par ligne du fichier, rattachée au n° fournisseur du journal.
Colonnes : B condition de paiement, C acheteur, D vérification (X = condition correcte, sinon la bonne condition),
E accords commerciaux (x), F montant total, G niveau de criticité (à renseigner par les acheteurs), H remarques."""
import json, os, re, sys
import openpyxl

ICI = os.path.dirname(__file__)
FOURN = os.path.join(ICI, "..", "public", "data", "depensesFournisseurs.json")
OUT = os.path.join(ICI, "..", "src", "data", "fournisseursPrioritaires.json")
# Noms tronqués du fichier qui ne correspondent pas exactement au journal.
MANUEL = {"CREABETON BAUSTO": 422012, "LIAUDET PIAL S 1": 146607785, "LIAUDET PIAL SA": 200295, "SCIERIE DE LA 1": 651777}


def main(path):
    F = json.load(open(FOURN))
    par_nom = {}
    for f in F:
        par_nom.setdefault(f["nom"].strip(), f)
    ws = openpyxl.load_workbook(path, data_only=True).worksheets[0]
    out = []
    for r in list(ws.iter_rows(values_only=True))[1:]:
        nom = (r[0] or "").strip()
        if not nom:
            continue
        nfr = MANUEL.get(nom) or (par_nom[nom]["nfr"] if nom in par_nom else None)
        m = re.search(r"([\d.,]+)", str(r[5] or "").replace("'", ""))
        out.append({
            "nom": nom,
            "nfr": nfr,
            "condition": (r[1] or "").strip(),
            "acheteur": (r[2] or "").strip(),
            "verification": (str(r[3]).strip() if r[3] else ""),
            "accord": bool(r[4]),
            "montantTotal": float(m.group(1).replace(",", ".")) if m else None,
            "criticite": (str(r[6]).strip() if r[6] else ""),
            "remarque": (str(r[7]).strip() if r[7] else ""),
        })
    json.dump(out, open(OUT, "w"), ensure_ascii=False, indent=1)
    print(len(out), "fournisseurs prioritaires ;", sum(1 for o in out if o["nfr"] is None), "sans n° fournisseur")


if __name__ == "__main__":
    main(sys.argv[1])
