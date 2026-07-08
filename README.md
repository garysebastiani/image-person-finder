# Outil de détection d'une personne dans des photos

Retrouve, parmi toutes les photos d'un dossier, celles où apparaît la personne
dont on fournit une photo du visage. Tout se passe **en local** sur le PC :
aucune photo n'est envoyée sur internet.

## ⭐ Le plus simple : l'application autonome (rien à installer)

**`client\dist\win-unpacked\Detection de personne.exe`** — un exécutable
autonome (~770 Mo) qui embarque tout : l'interface, le moteur de reconnaissance
et le modèle. **Aucune installation de Python ni de Node.js n'est nécessaire** ;
le dossier `win-unpacked` peut être copié tel quel sur n'importe quel PC
Windows 64 bits (clé USB, autre ordinateur…).

Remarques :
- Au premier lancement, Windows SmartScreen peut afficher un avertissement
  (application non signée) : cliquer « Informations complémentaires » puis
  « Exécuter quand même ».
- Déplacez/copiez toujours le dossier `win-unpacked` **entier**, pas seulement
  le `.exe`.

## Le client graphique en mode développement

Double-cliquez sur **`client\Lancer le client.bat`** (nécessite Node.js et
Python installés — c'est la version que l'exécutable autonome empaquette).
L'application permet de :

1. choisir la photo de référence (le visage de la personne recherchée) ;
2. choisir un ou plusieurs dossiers de photos (sous-dossiers inclus) ;
3. suivre l'analyse avec une barre de progression ;
4. **vérifier une par une les photos incertaines** (visage encadré en rouge,
   boutons « Oui / Non / Je ne sais pas »), les plus ressemblantes d'abord ;
5. enregistrer les résultats : copies des photos trouvées dans `matches\`
   + `resultats.csv` (les photos originales ne sont jamais modifiées).

Prérequis (déjà en place sur ce PC) : Python 3.12 avec les paquets du
`requirements.txt`, et Node.js. Si le client ne démarre plus après un
déplacement du dossier, relancez `npm install` dans `client\`.

## Alternative : le script en ligne de commande

## Installation (une seule fois)

Python 3.12 est déjà installé sur ce PC. Dans un terminal PowerShell :

```powershell
& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m pip install -r requirements.txt
```

Au premier lancement, le modèle de reconnaissance (~300 Mo) est téléchargé une
fois dans `C:\Users\<vous>\.insightface\`, puis tout fonctionne hors-ligne.

## Utilisation

```powershell
& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" detect_personne.py `
    --reference "C:\chemin\visage-de-la-personne.png" `
    --photos "C:\chemin\dossier-de-photos"
```

- La **référence** : une photo où le visage de la personne est net et de face
  (un portrait recadré fonctionne bien). Plus elle est grande et nette, mieux c'est.
- Le dossier de **photos** est parcouru récursivement (sous-dossiers inclus) ;
  formats acceptés : jpg, jpeg, png, bmp, webp.
- Durée indicative : 2 à 4 secondes par photo sur CPU.
- Si l'analyse est interrompue, relancez la même commande : elle **reprend où
  elle s'était arrêtée**.

## Résultats

Créés dans `<dossier-photos>\detection\` (modifiable avec `--sortie`) :

| Fichier | Contenu |
|---|---|
| `rapport.html` | à ouvrir dans le navigateur : vignettes des photos trouvées, visage encadré en rouge, score affiché |
| `resultats.csv` | verdict et score pour chaque photo (s'ouvre dans Excel) |
| `matches\` | copies des photos en « match sûr » (les originaux ne sont jamais modifiés) |

Trois verdicts :

- **match_sur** (score ≥ 0,45) : la personne est presque certainement présente ;
- **zone_grise** (0,30 – 0,45) : à vérifier à l'œil dans `rapport.html` ;
- **non_match** : personne non détectée.

## Régler les seuils

- Trop de photos ratées (faux négatifs) ? Baissez `--seuil-gris 0.20` pour
  élargir la zone à vérifier. Lors de l'analyse de juillet 2026, quelques vraies
  photos se trouvaient entre 0,20 et 0,30.
- Trop de fausses détections ? Montez `--seuil-sur 0.50`.
- Petits visages ratés (photos de groupe larges) ? Montez `--det-size 1920`
  (analyse plus lente).

## Recompiler l'application autonome (après une modification du code)

1. Compiler le backend Python (depuis un terminal, dans `outil-detection\`) :
   ```powershell
   & "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m PyInstaller --noconfirm --onedir --console `
       --name scan_json --distpath client\backend --collect-all insightface --collect-all onnxruntime `
       --add-data "$env:USERPROFILE\.insightface\models\buffalo_l;insightface_home\models\buffalo_l" `
       client\python\scan_json.py
   ```
   (seuls `det_10g.onnx` et `w600k_r50.onnx` sont réellement nécessaires dans le modèle)
2. Puis empaqueter le client : `cd client` et `npm run build`.
   Le résultat est dans `client\dist\win-unpacked\`.

## Limites connues

- Les visages **de dos, de profil marqué, flous ou très petits** ne peuvent pas
  être reconnus — d'où l'intérêt de relire la zone grise et, pour être exhaustif,
  les scores 0,20–0,30 dans `resultats.csv`.
- Le score dépend de la qualité de la référence : si possible, utilisez un
  portrait récent, net et bien éclairé de la personne.
