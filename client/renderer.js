// État global
const etat = {
  reference: null,
  dossiers: [],
  total: 0,
  traites: 0,
  photos: [],        // {path, n_faces, score, bbox, verdict}
  aVerifier: [],     // indices dans photos
  verifCourant: 0,
};

const $ = (id) => document.getElementById(id);
const ecrans = ['ecran-config', 'ecran-progression', 'ecran-verification', 'ecran-resultats'];

function montrer(ecran) {
  for (const e of ecrans) $(e).classList.toggle('cache', e !== ecran);
}

function erreur(message) {
  const div = $('erreur');
  div.textContent = message;
  div.classList.remove('cache');
  setTimeout(() => div.classList.add('cache'), 10000);
}

function fileUrl(p) {
  return 'file:///' + p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
}

function majBoutonAnalyser() {
  $('btn-analyser').disabled = !(etat.reference && etat.dossiers.length > 0);
}

// --- Étape 1 : configuration ---
$('btn-reference').addEventListener('click', async () => {
  const p = await window.api.pickReference();
  if (!p) return;
  etat.reference = p;
  $('nom-reference').textContent = p;
  const img = $('apercu-reference');
  img.src = fileUrl(p);
  img.classList.remove('cache');
  majBoutonAnalyser();
});

$('btn-dossiers').addEventListener('click', async () => {
  const dossiers = await window.api.pickFolders();
  for (const d of dossiers) {
    if (!etat.dossiers.includes(d)) etat.dossiers.push(d);
  }
  const ul = $('liste-dossiers');
  ul.innerHTML = '';
  for (const d of etat.dossiers) {
    const li = document.createElement('li');
    li.textContent = d;
    ul.appendChild(li);
  }
  $('btn-vider').classList.toggle('cache', etat.dossiers.length === 0);
  majBoutonAnalyser();
});

$('btn-vider').addEventListener('click', () => {
  etat.dossiers = [];
  $('liste-dossiers').innerHTML = '';
  $('btn-vider').classList.add('cache');
  majBoutonAnalyser();
});

// --- Étape 2 : analyse ---
$('btn-analyser').addEventListener('click', async () => {
  etat.photos = [];
  etat.total = 0;
  etat.traites = 0;
  montrer('ecran-progression');
  $('progression-texte').textContent = 'Chargement du modèle de reconnaissance (long au premier lancement)…';
  $('barre-remplissage').style.width = '0%';
  $('progression-stats').textContent = '';
  const r = await window.api.startScan({
    reference: etat.reference,
    folders: etat.dossiers,
    detSize: parseInt($('det-size').value, 10) || 1280,
  });
  if (!r.ok) erreur(r.message);
});

$('btn-annuler').addEventListener('click', async () => {
  await window.api.cancelScan();
  montrer('ecran-config');
});

window.api.onScanEvent((ev) => {
  if (ev.type === 'ref_ok') {
    $('progression-texte').textContent = 'Référence validée, inventaire des photos…';
  } else if (ev.type === 'total') {
    etat.total = ev.count;
    $('progression-texte').textContent = `Analyse de ${ev.count} photo(s)…`;
    if (ev.count === 0) erreur('Aucune photo trouvée dans les dossiers choisis.');
  } else if (ev.type === 'photo') {
    etat.traites++;
    etat.photos.push(ev);
    const pct = etat.total ? Math.round((etat.traites / etat.total) * 100) : 0;
    $('barre-remplissage').style.width = pct + '%';
    $('progression-stats').textContent =
      `${etat.traites} / ${etat.total} — ${ev.path.split(/[\\/]/).pop()}`;
  } else if (ev.type === 'error') {
    erreur(ev.message);
    montrer('ecran-config');
  } else if (ev.type === 'done') {
    classerResultats();
  }
});

// --- Classement puis vérification ---
function classerResultats() {
  const seuilSur = parseFloat($('seuil-sur').value) || 0.45;
  const seuilGris = parseFloat($('seuil-gris').value) || 0.20;
  etat.aVerifier = [];
  etat.photos.forEach((p, i) => {
    if (p.score !== null && p.score >= seuilSur) {
      p.verdict = 'match_sur';
    } else if (p.score !== null && p.score >= seuilGris) {
      p.verdict = 'a_verifier';
      etat.aVerifier.push(i);
    } else {
      p.verdict = 'non_match';
    }
  });
  etat.verifCourant = 0;
  if (etat.aVerifier.length > 0) {
    // Les plus ressemblantes d'abord
    etat.aVerifier.sort((a, b) => etat.photos[b].score - etat.photos[a].score);
    montrer('ecran-verification');
    afficherVerification();
  } else {
    afficherResultats();
  }
}

function afficherVerification() {
  const restants = etat.aVerifier.filter(i => etat.photos[i].verdict === 'a_verifier');
  if (restants.length === 0 || etat.verifCourant >= etat.aVerifier.length) {
    afficherResultats();
    return;
  }
  const idx = etat.aVerifier[etat.verifCourant];
  const photo = etat.photos[idx];
  if (photo.verdict !== 'a_verifier') { etat.verifCourant++; afficherVerification(); return; }

  const position = etat.aVerifier.filter((i, k) => k < etat.verifCourant && etat.photos[i].verdict !== 'a_verifier').length;
  $('verif-compteur').textContent =
    `Photo ${etat.verifCourant + 1} sur ${etat.aVerifier.length} à vérifier — le visage le plus ressemblant est encadré en rouge`;

  // Chemin cliquable : ouvre l'Explorateur sur le fichier, pour vérifier la
  // photo dans son contexte (visionneuse, photos voisines de la même série…).
  const detail = $('verif-detail');
  detail.innerHTML = '';
  const lien = document.createElement('a');
  lien.href = '#';
  lien.className = 'lien-fichier';
  lien.title = "Afficher ce fichier dans l'Explorateur Windows";
  lien.textContent = `📂 ${photo.path}`;
  lien.addEventListener('click', (ev) => { ev.preventDefault(); window.api.showInFolder(photo.path); });
  detail.appendChild(lien);
  detail.appendChild(document.createTextNode(
    ` — score : ${photo.score.toFixed(3)} — ${photo.n_faces} visage(s) détecté(s)`));

  // Clic sur la photo : ouverture dans la visionneuse par défaut (pleine résolution).
  const canvasVerif = $('verif-canvas');
  canvasVerif.title = 'Ouvrir la photo dans la visionneuse';
  canvasVerif.onclick = () => window.api.openFile(photo.path);

  const img = new Image();
  img.onload = () => {
    // Canvas plafonné à 1600 px : largement suffisant à l'écran, et bien plus
    // rapide à dessiner que les 12-30 Mpx d'origine.
    const MAX = 1600;
    const echelle = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = $('verif-canvas');
    canvas.width = Math.round(img.naturalWidth * echelle);
    canvas.height = Math.round(img.naturalHeight * echelle);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (photo.bbox) {
      const [x1, y1, x2, y2] = photo.bbox.map(v => v * echelle);
      ctx.strokeStyle = 'red';
      ctx.lineWidth = Math.max(3, Math.round(canvas.width / 300));
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    }
  };
  img.src = fileUrl(photo.path);

  // Précharge la photo suivante pendant que l'utilisateur juge celle-ci.
  const suivant = etat.aVerifier
    .slice(etat.verifCourant + 1)
    .find(i => etat.photos[i].verdict === 'a_verifier');
  if (suivant !== undefined) {
    new Image().src = fileUrl(etat.photos[suivant].path);
  }
}

function repondreVerification(verdict) {
  const idx = etat.aVerifier[etat.verifCourant];
  etat.photos[idx].verdict = verdict;
  etat.verifCourant++;
  afficherVerification();
}
$('btn-oui').addEventListener('click', () => repondreVerification('match_confirme'));
$('btn-non').addEventListener('click', () => repondreVerification('ecarte'));
$('btn-passer').addEventListener('click', () => repondreVerification('a_revoir'));

// --- Étape 4 : résultats ---
function afficherResultats() {
  montrer('ecran-resultats');
  const nSur = etat.photos.filter(p => p.verdict === 'match_sur').length;
  const nConf = etat.photos.filter(p => p.verdict === 'match_confirme').length;
  const nEcarte = etat.photos.filter(p => p.verdict === 'ecarte').length;
  const nARevoir = etat.photos.filter(p => p.verdict === 'a_revoir' || p.verdict === 'a_verifier').length;
  const nNon = etat.photos.filter(p => p.verdict === 'non_match').length;

  $('resume-final').innerHTML =
    `<b>${nSur + nConf} photo(s)</b> contiennent la personne recherchée : ` +
    `${nSur} détection(s) automatique(s) sûre(s) + ${nConf} confirmée(s) par vous.` +
    (nEcarte ? `<br>${nEcarte} écartée(s) lors de la vérification.` : '') +
    (nARevoir ? `<br>⚠ ${nARevoir} photo(s) restent à revoir.` : '') +
    `<br>${nNon} sans correspondance.`;

  $('btn-verifier-encore').classList.toggle('cache', nARevoir === 0);
  $('compte-galerie').textContent = `(${nSur + nConf})`;

  const galerie = $('galerie');
  galerie.innerHTML = '';
  const gagnants = etat.photos
    .filter(p => p.verdict === 'match_sur' || p.verdict === 'match_confirme')
    .sort((a, b) => b.score - a.score);
  // L'écran s'affiche immédiatement avec des cases vides ; les vignettes
  // (générées côté processus principal, jamais la photo pleine résolution)
  // arrivent ensuite en flux, quelques-unes à la fois.
  const imgs = [];
  for (const p of gagnants) {
    const div = document.createElement('div');
    div.className = 'vignette';
    const badge = p.verdict === 'match_sur'
      ? '<span class="badge sur">MATCH SÛR</span>'
      : '<span class="badge confirme">CONFIRMÉ</span>';
    div.innerHTML = `<div class="thumb-attente"></div>` +
      `<div class="legende">${badge}<br></div>`;
    const legende = div.querySelector('.legende');
    const lien = document.createElement('a');
    lien.href = '#';
    lien.className = 'lien-fichier';
    lien.title = "Afficher ce fichier dans l'Explorateur Windows";
    lien.textContent = `📂 ${p.path.split(/[\\/]/).pop()}`;
    lien.addEventListener('click', (ev) => { ev.preventDefault(); window.api.showInFolder(p.path); });
    legende.appendChild(lien);
    legende.appendChild(document.createTextNode(` — ${p.score.toFixed(3)}`));
    galerie.appendChild(div);
    imgs.push({ placeholder: div.firstChild, path: p.path });
  }
  remplirVignettes(imgs);
}

let vignettesGeneration = 0;
async function remplirVignettes(imgs) {
  const generation = ++vignettesGeneration;   // annule le remplissage précédent
  const CONCURRENCE = 4;
  let index = 0;
  async function ouvrier() {
    while (index < imgs.length && generation === vignettesGeneration) {
      const t = imgs[index++];
      const dataUrl = await window.api.getThumbnail(t.path, 320);
      if (generation !== vignettesGeneration) return;
      if (dataUrl && t.placeholder.isConnected) {
        const img = document.createElement('img');
        img.src = dataUrl;
        img.title = 'Ouvrir la photo dans la visionneuse';
        img.className = 'cliquable';
        img.addEventListener('click', () => window.api.openFile(t.path));
        t.placeholder.replaceWith(img);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCE }, ouvrier));
}

$('btn-verifier-encore').addEventListener('click', () => {
  etat.photos.forEach(p => { if (p.verdict === 'a_revoir') p.verdict = 'a_verifier'; });
  etat.aVerifier = etat.photos
    .map((p, i) => (p.verdict === 'a_verifier' ? i : -1))
    .filter(i => i >= 0)
    .sort((a, b) => etat.photos[b].score - etat.photos[a].score);
  etat.verifCourant = 0;
  montrer('ecran-verification');
  afficherVerification();
});

$('btn-exporter').addEventListener('click', async () => {
  const outputDir = await window.api.pickOutput();
  if (!outputDir) return;
  const matches = etat.photos
    .filter(p => p.verdict === 'match_sur' || p.verdict === 'match_confirme')
    .map(p => p.path);
  const csvRows = etat.photos.map(p => ({
    path: p.path,
    verdict: p.verdict === 'a_verifier' ? 'a_revoir' : p.verdict,
    score: p.score,
    n_faces: p.n_faces,
  }));
  const r = await window.api.exportResults({ outputDir, matches, csvRows });
  if (r.ok) {
    $('export-info').innerHTML =
      `✅ ${r.copied} photo(s) copiée(s) dans <b>${r.matchDir}</b> (originaux intacts) — détail dans <b>${r.csvPath}</b>.`;
    window.api.openFolder(outputDir);
  } else {
    erreur(`Échec de l'enregistrement : ${r.message}`);
  }
});

$('btn-recommencer').addEventListener('click', () => {
  etat.photos = [];
  etat.aVerifier = [];
  $('export-info').textContent = '';
  montrer('ecran-config');
});
