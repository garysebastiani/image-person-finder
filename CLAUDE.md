# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Le projet

Outil de reconnaissance faciale 100 % local (Windows) : retrouver, parmi les photos d'un ou plusieurs dossiers, celles où apparaît une personne dont on fournit une photo du visage. Interface, code, commentaires et messages sont en **français**. Aucune donnée ne doit partir sur internet (photos d'enfants) — le seul téléchargement autorisé est le modèle insightface au premier lancement.

## Architecture : trois modes de livraison, une logique partagée à la main

| Mode | Point d'entrée | Particularité |
|---|---|---|
| Script CLI | `detect_personne.py` | autonome : scan + CSV + rapport HTML + copies `matches\` |
| Client Electron (dev) | `client/main.js` → spawn de `client/python/scan_json.py` | backend en flux NDJSON sur stdout |
| Exe autonome | `client/dist/win-unpacked/Detection de personne.exe` | Electron empaqueté + backend PyInstaller dans `resources/backend` |

**Contrainte critique : la logique de détection est dupliquée** entre `detect_personne.py` et `client/python/scan_json.py` (fonctions `imread_safe`, `iou`, `detecter_visages`). Toute modification de l'une doit être reportée dans l'autre.

### Chaîne de reconnaissance (identique dans les deux scripts)

- insightface `buffalo_l` sur CPU, `allowed_modules=["detection", "recognition"]` uniquement (les modules landmarks/genre-âge sont volontairement désactivés : inutiles, plus lents, et le module landmarks 3D casse en mode PyInstaller).
- **Détection bi-échelle obligatoire** (`detecter_visages`) : passage à `det_size` 1280 **et** 640, fusion des doublons par IoU > 0.4. Historique : à 1280 seul, les visages des portraits serrés sont trop grands pour les ancres du détecteur et sont ratés ; à 640 seul, les petits visages des photos de groupe sont perdus.
- La photo de **référence** est analysée avec un fallback de résolutions (640 → 320 → 160) car une référence recadrée est souvent minuscule (sur-agrandie, elle n'est plus détectée).
- Lecture d'images via `np.fromfile` + `cv2.imdecode` (`imread_safe`) : indispensable sur Windows pour les chemins avec espaces/accents.
- Score = similarité cosinus des embeddings 512-d normalisés. Seuils : ≥ 0.45 match sûr, zone grise à revoir en dessous (plancher 0.30 côté CLI, 0.20 par défaut dans le client — des vraies photos ont déjà été trouvées entre 0.20 et 0.30).
- En mode compilé (`sys.frozen`), le modèle est chargé depuis `_MEIPASS/insightface_home` (embarqué par PyInstaller), sinon depuis `~/.insightface`.

### Protocole client ↔ backend

`scan_json.py` émet du NDJSON sur stdout : `{"type": "ref_ok"|"total"|"photo"|"error"|"done", ...}`. `main.js` ignore silencieusement les lignes non-JSON (logs du modèle). L'événement `photo` porte `path`, `n_faces`, `score` (null si aucun visage), `bbox`. Le classement par seuils et la revue humaine se font côté renderer (`renderer.js`, machine à états sur 4 écrans : config → progression → vérification → résultats).

`main.js` choisit le backend via `trouverBackend()` : exe PyInstaller s'il existe (`resources/backend/scan_json.exe` empaqueté, ou `client/backend/scan_json/` en dev), sinon Python système + script.

## Commandes

Python 3.12 n'est **pas dans le PATH** : utiliser `& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe"`.

```powershell
# Script CLI
& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" detect_personne.py --reference visage.png --photos "C:\dossier"

# Client en dev
cd client; npm start          # ou double-clic sur "Lancer le client.bat"

# Recompiler le backend autonome (obligatoire si scan_json.py change)
# → commande PyInstaller complète dans README.md ; sortie attendue dans client\backend\scan_json\

# Empaqueter l'application autonome (suffit si seuls les JS/HTML/CSS changent)
cd client; npm run build      # → client\dist\win-unpacked\
```

Piège connu : si `npm install` laisse Electron sans binaire (« Electron failed to install correctly »), le zip est dans `%LOCALAPPDATA%\electron\Cache` — l'extraire dans `node_modules\electron\dist` et créer `node_modules\electron\path.txt` contenant `electron.exe`.

## Tests

Pas de suite de tests. Le pattern de vérification utilisé : lancer l'app avec `--remote-debugging-port=9223`, puis piloter le renderer en CDP (WebSocket natif de Node ≥ 22) — injecter `etat.reference`/`etat.dossiers`, cliquer `btn-analyser`, et sonder `etat` et le DOM jusqu'à l'écran de résultats. Tester le backend seul en l'appelant en CLI sur un petit dossier et en vérifiant le NDJSON. Pour prouver l'autonomie de l'exe, renommer temporairement `~/.insightface` avant le test (le restaurer ensuite).

## Conventions de sortie

- `resultats.csv` : format Excel FR — séparateur `;`, virgule décimale, BOM UTF-8.
- Les photos originales ne sont **jamais** modifiées ni déplacées : uniquement des copies vers `matches\`.
- Les dossiers `matches` et `detection` sont exclus du scan récursif.
