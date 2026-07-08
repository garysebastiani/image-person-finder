# -*- coding: utf-8 -*-
"""
Backend d'analyse pour le client Electron : émet du NDJSON sur stdout.
    python scan_json.py --reference visage.png --photos dossier1 [--photos dossier2 ...]
Événements : ref_ok, total, photo, error, done
"""
import argparse
import json
import os
import sys

import numpy as np
import cv2

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

EXTENSIONS = (".jpg", ".jpeg", ".png", ".bmp", ".webp")


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)


def imread_safe(path):
    data = np.fromfile(path, dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def iou(a, b):
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
    union = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - inter
    return inter / union if union > 0 else 0.0


def detecter_visages(app, img, det_size):
    """Détection bi-échelle : haute résolution pour les petits visages,
    basse pour les très grands (portraits serrés). Doublons fusionnés par IoU."""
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


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--reference", required=True)
    p.add_argument("--photos", required=True, action="append")
    p.add_argument("--det-size", type=int, default=1280, dest="det_size")
    args = p.parse_args()

    try:
        from insightface.app import FaceAnalysis
        # En mode compilé (PyInstaller), le modèle buffalo_l est embarqué à côté
        # de l'exécutable ; sinon insightface utilise ~/.insightface (téléchargé
        # au premier lancement).
        kwargs = {}
        if getattr(sys, "frozen", False):
            racine = os.path.join(getattr(sys, "_MEIPASS", os.path.dirname(sys.executable)), "insightface_home")
            if os.path.isdir(os.path.join(racine, "models", "buffalo_l")):
                kwargs["root"] = racine
        # Seules la détection et la reconnaissance sont nécessaires (les modules
        # landmarks/genre-âge sont inutiles ici et ralentiraient l'analyse).
        app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"],
                           allowed_modules=["detection", "recognition"], **kwargs)
    except Exception as e:
        emit({"type": "error", "message": f"Impossible de charger insightface : {e}"})
        sys.exit(1)

    # Référence : détection à résolution adaptée (une référence recadrée est souvent petite)
    img = imread_safe(args.reference)
    if img is None:
        emit({"type": "error", "message": "Impossible de lire la photo de référence."})
        sys.exit(1)
    faces = []
    for taille in (640, 320, 160):
        app.prepare(ctx_id=-1, det_size=(taille, taille))
        faces = app.get(img)
        if faces:
            break
    if not faces:
        emit({"type": "error", "message": "Aucun visage détecté dans la photo de référence. "
                                          "Utilisez une photo plus nette ou plus grande."})
        sys.exit(1)
    faces.sort(key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]), reverse=True)
    ref = faces[0].normed_embedding
    emit({"type": "ref_ok", "n_faces": len(faces)})

    ref_abs = os.path.abspath(args.reference)
    photos = []
    for dossier in args.photos:
        for root, dirs, files in os.walk(dossier):
            dirs[:] = [d for d in dirs if d.lower() not in ("matches", "detection")]
            for f in files:
                chemin = os.path.join(root, f)
                if f.lower().endswith(EXTENSIONS) and os.path.abspath(chemin) != ref_abs:
                    photos.append(chemin)
    photos.sort()
    emit({"type": "total", "count": len(photos)})

    for path in photos:
        img = imread_safe(path)
        if img is None:
            emit({"type": "photo", "path": path, "n_faces": -1, "score": None, "bbox": None})
            continue
        detections = detecter_visages(app, img, args.det_size)
        best_score, best_bbox = None, None
        for face in detections:
            score = float(np.dot(ref, face.normed_embedding))
            if best_score is None or score > best_score:
                best_score, best_bbox = score, face.bbox.astype(int).tolist()
        emit({"type": "photo", "path": path, "n_faces": len(detections),
              "score": round(best_score, 4) if best_score is not None else None,
              "bbox": best_bbox})

    emit({"type": "done"})


if __name__ == "__main__":
    main()
