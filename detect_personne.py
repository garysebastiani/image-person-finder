# -*- coding: utf-8 -*-
"""
Détecte, parmi les photos d'un dossier, celles où apparaît la personne
dont le visage est fourni en référence. Traitement 100 % local.

Usage :
    python detect_personne.py --reference visage.png --photos "C:\\chemin\\dossier"

Options principales :
    --reference   Photo du visage de la personne recherchée (obligatoire)
    --photos      Dossier de photos à analyser, parcouru récursivement (obligatoire)
    --sortie      Dossier des résultats (défaut : <photos>\\detection)
    --seuil-sur   Score au-dessus duquel le match est considéré sûr (défaut 0.45)
    --seuil-gris  Score au-dessus duquel la photo est "à vérifier" (défaut 0.30)
    --det-size    Résolution interne du détecteur (défaut 1280 ; augmenter pour
                  mieux détecter les petits visages, au prix de la vitesse)

Produit dans le dossier de sortie :
    resultats.csv   verdict et score pour chaque photo (réouvrable : l'analyse
                    reprend où elle s'était arrêtée si on relance le script)
    rapport.html    vignettes des matches sûrs + zone grise, visage encadré
    matches\\        copies des photos en match sûr (originaux intacts)
"""
import argparse
import base64
import csv
import os
import shutil
import sys

import numpy as np
import cv2
from insightface.app import FaceAnalysis

EXTENSIONS = (".jpg", ".jpeg", ".png", ".bmp", ".webp")


def imread_safe(path):
    """Lecture d'image robuste aux accents/espaces des chemins Windows."""
    data = np.fromfile(path, dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def iou(a, b):
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
    union = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - inter
    return inter / union if union > 0 else 0.0


def detecter_visages(app, img, det_size):
    """Détection bi-échelle : la grande résolution attrape les petits visages
    (photos de groupe), la petite les très grands (portraits serrés), que le
    détecteur rate à haute résolution. Les doublons sont fusionnés par IoU."""
    visages = []
    tailles = [det_size] if det_size <= 640 else [det_size, 640]
    for taille in tailles:
        app.prepare(ctx_id=-1, det_size=(taille, taille))
        visages.extend(app.get(img))
    visages.sort(key=lambda f: f.det_score, reverse=True)
    uniques = []
    for f in visages:
        if all(iou(f.bbox, u.bbox) < 0.4 for u in uniques):
            uniques.append(f)
    return uniques


def charger_reference(app, chemin, det_size_scan):
    img = imread_safe(chemin)
    if img is None:
        sys.exit(f"ERREUR : impossible de lire la référence {chemin}")
    # Une référence recadrée est souvent petite : une résolution de détection
    # trop grande la sur-agrandit et fait échouer la détection. On essaie
    # plusieurs résolutions adaptées, puis on remet celle du scan.
    faces = []
    for taille in (640, 320, 160):
        app.prepare(ctx_id=-1, det_size=(taille, taille))
        faces = app.get(img)
        if faces:
            break
    app.prepare(ctx_id=-1, det_size=(det_size_scan, det_size_scan))
    if not faces:
        sys.exit("ERREUR : aucun visage détecté dans la photo de référence. "
                 "Utilisez une photo plus nette ou plus grande.")
    faces.sort(key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]), reverse=True)
    print(f"Référence OK ({len(faces)} visage(s), le plus grand est utilisé)")
    return faces[0].normed_embedding


def lister_photos(dossier, sortie, reference):
    photos = []
    sortie_abs = os.path.abspath(sortie)
    ref_abs = os.path.abspath(reference)
    for root, dirs, files in os.walk(dossier):
        dirs[:] = [d for d in dirs if os.path.abspath(os.path.join(root, d)) != sortie_abs
                   and d.lower() != "matches"]
        for f in files:
            p = os.path.join(root, f)
            if f.lower().endswith(EXTENSIONS) and os.path.abspath(p) != ref_abs:
                photos.append(p)
    photos.sort()
    return photos


def analyser(app, ref, photos, csv_path, det_size):
    deja_fait = set()
    if os.path.exists(csv_path):
        with open(csv_path, newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                deja_fait.add(row["path"])
        if deja_fait:
            print(f"Reprise : {len(deja_fait)} photo(s) déjà analysée(s)")

    mode = "a" if deja_fait else "w"
    with open(csv_path, mode, newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        if mode == "w":
            writer.writerow(["path", "n_faces", "best_score", "bbox"])
        total = len(photos)
        for i, path in enumerate(photos, 1):
            if path in deja_fait:
                continue
            img = imread_safe(path)
            if img is None:
                writer.writerow([path, -1, "", ""])
                fh.flush()
                print(f"[{i}/{total}] LECTURE IMPOSSIBLE {os.path.basename(path)}", flush=True)
                continue
            faces = detecter_visages(app, img, det_size)
            best_score, best_bbox = None, None
            for face in faces:
                score = float(np.dot(ref, face.normed_embedding))
                if best_score is None or score > best_score:
                    best_score, best_bbox = score, face.bbox.astype(int).tolist()
            writer.writerow([
                path,
                len(faces),
                f"{best_score:.4f}" if best_score is not None else "",
                " ".join(map(str, best_bbox)) if best_bbox else "",
            ])
            fh.flush()
            affiche = f"{best_score:.3f}" if best_score is not None else "-"
            print(f"[{i}/{total}] {os.path.basename(path)} : {len(faces)} visage(s), best={affiche}", flush=True)


def vignette_b64(path, bbox, max_w=480):
    img = imread_safe(path)
    if img is None:
        return None
    if bbox:
        x1, y1, x2, y2 = bbox
        cv2.rectangle(img, (x1, y1), (x2, y2), (0, 0, 255), max(3, img.shape[1] // 400))
    h, w = img.shape[:2]
    if w > max_w:
        img = cv2.resize(img, (max_w, int(h * max_w / w)))
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 70])
    return base64.b64encode(buf).decode() if ok else None


def restituer(dossier_photos, sortie, csv_scan, seuil_sur, seuil_gris):
    rows = []
    with open(csv_scan, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            score = float(row["best_score"]) if row["best_score"] else None
            if score is not None and score >= seuil_sur:
                verdict = "match_sur"
            elif score is not None and score >= seuil_gris:
                verdict = "zone_grise"
            else:
                verdict = "non_match"
            bbox = [int(v) for v in row["bbox"].split()] if row["bbox"] else None
            rows.append({"path": row["path"], "n_faces": int(row["n_faces"]),
                         "score": score, "verdict": verdict, "bbox": bbox})
    rows.sort(key=lambda r: (r["score"] is None, -(r["score"] or 0)))

    # CSV final (format Excel FR : point-virgule, virgule décimale)
    csv_final = os.path.join(sortie, "resultats.csv")
    with open(csv_final, "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["photo", "verdict", "score", "nb_visages_detectes"])
        for r in rows:
            w.writerow([
                os.path.relpath(r["path"], dossier_photos),
                r["verdict"],
                f"{r['score']:.3f}".replace(".", ",") if r["score"] is not None else "",
                r["n_faces"],
            ])

    # Copies des matches sûrs
    match_dir = os.path.join(sortie, "matches")
    os.makedirs(match_dir, exist_ok=True)
    for r in rows:
        if r["verdict"] == "match_sur":
            dest = os.path.join(match_dir, os.path.basename(r["path"]))
            if not os.path.exists(dest):
                shutil.copy2(r["path"], dest)

    # Rapport HTML
    cards = []
    for r in rows:
        if r["verdict"] == "non_match":
            continue
        b64 = vignette_b64(r["path"], r["bbox"])
        if b64 is None:
            continue
        cls = "sur" if r["verdict"] == "match_sur" else "gris"
        label = "MATCH SÛR" if cls == "sur" else "À VÉRIFIER"
        rel = os.path.relpath(r["path"], dossier_photos)
        cards.append(
            f'<div class="card {cls}"><img src="data:image/jpeg;base64,{b64}">'
            f'<div class="info"><span class="badge">{label}</span> '
            f'<b>{rel}</b><br>score : {r["score"]:.3f} — {r["n_faces"]} visage(s) détecté(s)</div></div>')

    n_sur = sum(1 for r in rows if r["verdict"] == "match_sur")
    n_gris = sum(1 for r in rows if r["verdict"] == "zone_grise")
    n_non = sum(1 for r in rows if r["verdict"] == "non_match")

    html = f"""<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8">
<title>Détection de personne — rapport</title>
<style>
body {{ font-family: 'Segoe UI', sans-serif; margin: 20px; background: #f4f4f4; }}
h1 {{ font-size: 1.4em; }}
.resume {{ background: #fff; padding: 12px 16px; border-radius: 8px; margin-bottom: 16px; }}
.grid {{ display: flex; flex-wrap: wrap; gap: 14px; }}
.card {{ background: #fff; border-radius: 8px; overflow: hidden; width: 480px; box-shadow: 0 1px 4px rgba(0,0,0,.15); }}
.card img {{ width: 100%; display: block; }}
.info {{ padding: 8px 12px; font-size: .9em; }}
.badge {{ padding: 2px 8px; border-radius: 4px; color: #fff; font-weight: bold; font-size: .8em; }}
.sur .badge {{ background: #2e7d32; }}
.gris .badge {{ background: #ef6c00; }}
</style></head><body>
<h1>Photos où la personne recherchée est détectée</h1>
<div class="resume">
<b>{n_sur}</b> match(s) sûr(s) (score ≥ {seuil_sur}) — copiés dans <code>matches\\</code><br>
<b>{n_gris}</b> photo(s) en zone grise ({seuil_gris} ≤ score &lt; {seuil_sur}) — à vérifier à l'œil<br>
<b>{n_non}</b> photo(s) sans correspondance.<br>
Le visage retenu est encadré en rouge. Détail complet dans <code>resultats.csv</code>.
</div>
<div class="grid">
{''.join(cards)}
</div></body></html>"""
    rapport = os.path.join(sortie, "rapport.html")
    with open(rapport, "w", encoding="utf-8") as fh:
        fh.write(html)

    print(f"\nBilan : {n_sur} match(s) sûr(s), {n_gris} à vérifier, {n_non} sans correspondance")
    print(f"  {csv_final}\n  {rapport}\n  {match_dir}")


def main():
    p = argparse.ArgumentParser(description="Détection d'une personne dans un dossier de photos (100 % local).")
    p.add_argument("--reference", required=True, help="photo du visage de la personne recherchée")
    p.add_argument("--photos", required=True, help="dossier de photos à analyser (récursif)")
    p.add_argument("--sortie", default=None, help="dossier des résultats (défaut : <photos>\\detection)")
    p.add_argument("--seuil-sur", type=float, default=0.45, dest="seuil_sur")
    p.add_argument("--seuil-gris", type=float, default=0.30, dest="seuil_gris")
    p.add_argument("--det-size", type=int, default=1280, dest="det_size")
    args = p.parse_args()

    sortie = args.sortie or os.path.join(args.photos, "detection")
    os.makedirs(sortie, exist_ok=True)

    app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"],
                       allowed_modules=["detection", "recognition"])
    ref = charger_reference(app, args.reference, args.det_size)
    photos = lister_photos(args.photos, sortie, args.reference)
    print(f"{len(photos)} photo(s) à analyser")

    csv_scan = os.path.join(sortie, "scan_brut.csv")
    analyser(app, ref, photos, csv_scan, args.det_size)
    restituer(args.photos, sortie, csv_scan, args.seuil_sur, args.seuil_gris)


if __name__ == "__main__":
    main()
