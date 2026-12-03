import { readTags, writeTags, FIELDS } from './tags.js';

const LABELS = { title: 'Titre', artist: 'Artiste', album: 'Album', albumArtist: "Artiste de l'album", year: 'Année',
  genre: 'Genre', track: 'N° de piste', disc: 'N° de disque', composer: 'Compositeur', comment: 'Commentaire',
  copyright: 'Copyright', bpm: 'BPM', label: 'Label' };
const NUMERIC = new Set(['year', 'bpm']);
const PER_FILE = new Set(['title', 'track']); // en mode plusieurs fichiers, ces champs sont modifiés piste par piste
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', wav: 'audio/wav' };
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&"<>]/g, c => `&#${c.charCodeAt(0)};`);

let files = [];       // { name, bytes, format, tags, cover }
let cover = 'keep';   // 'keep' = cover de chaque fichier inchangée, sinon nouvelle cover ({mime, data}) ou null (supprimée)
let coverUrl = '';

// ponytail: tous les fichiers restent en mémoire (le partage iOS doit partir directement du clic) ;
// une très grosse sélection de FLAC peut saturer un vieil iPhone
$('#pick').onchange = async e => {
  const list = [...e.target.files], errors = [];
  e.target.value = '';
  if (!list.length) return;
  files = [];
  for (const file of list) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      files.push({ name: file.name, bytes, ...readTags(bytes) });
    } catch (err) {
      errors.push(`${file.name} : ${err.message}`);
    }
  }
  files.sort((a, b) => (parseInt(a.tags.track) || 999) - (parseInt(b.tags.track) || 999) || a.name.localeCompare(b.name));
  cover = 'keep';
  render();
  $('#msg').textContent = errors.join('\n');
};

function render() {
  const multi = files.length > 1;
  $('#empty').hidden = !!files.length;
  $('#editor').hidden = $('#other').hidden = $('#home').hidden = !files.length;
  $('#subtitle').textContent = multi ? `${files.length} fichiers` : files[0]?.name || '';
  $('#msg').textContent = '';

  const rows = keys => keys.filter(k => !(multi && PER_FILE.has(k))).map(k => {
    const vals = new Set(files.map(f => f.tags[k]));
    const same = vals.size === 1;
    return `<div class="row"><label for="f-${k}">${LABELS[k]}</label><input id="f-${k}" data-k="${k}"
      value="${same ? esc([...vals][0]) : ''}" placeholder="${same ? '' : 'Plusieurs valeurs'}"
      ${NUMERIC.has(k) ? 'inputmode="numeric"' : ''} autocomplete="off" autocapitalize="words"></div>`;
  }).join('');
  $('#main').innerHTML = rows(FIELDS.slice(0, 8));
  $('#more').innerHTML = rows(FIELDS.slice(8));

  $('#tracks-wrap').hidden = !multi;
  $('#tracks').innerHTML = multi ? files.map((f, i) => `<div class="row track">
      <input class="n" data-i="${i}" data-k="track" value="${esc(f.tags.track)}" placeholder="#" aria-label="N° de piste">
      <div class="t"><input data-i="${i}" data-k="title" value="${esc(f.tags.title)}" placeholder="Titre" aria-label="Titre">
      <small>${esc(f.name)}</small></div></div>`).join('') : '';
  showCover();
}

function showCover() {
  // en mode plusieurs fichiers : même cover partout (comparée à la taille) ou "plusieurs"
  const shown = cover !== 'keep' ? cover
    : files.every(f => f.cover?.data.length === files[0].cover?.data.length) ? files[0]?.cover : undefined;
  URL.revokeObjectURL(coverUrl);
  coverUrl = shown ? URL.createObjectURL(new Blob([shown.data], { type: shown.mime })) : '';
  $('#cover').style.backgroundImage = shown ? `url(${coverUrl})` : '';
  $('#cover').textContent = shown ? '' : shown === undefined ? 'Plusieurs covers' : 'Ajouter une cover';
  $('#rmcover').hidden = shown === null;
}

// marque les champs communs touchés : en mode plusieurs fichiers, seuls ceux-là sont appliqués
document.addEventListener('input', e => { e.target.dataset.dirty = 1; });

$('#pickcover').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    cover = await toJpeg(file);
    showCover();
  } catch {
    $('#msg').textContent = "Impossible de lire cette image.";
  }
};

$('#home').onclick = () => { files = []; cover = 'keep'; render(); };

$('#rmcover').onclick = () => { cover = null; showCover(); };

// Les photos du téléphone font souvent 4000 px : on les réduit à 1000 px en JPEG
async function toJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    return { mime: 'image/jpeg', data: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

$('#save').onclick = async () => {
  const multi = files.length > 1;
  const common = [...document.querySelectorAll('.fields input')];
  let out;
  try {
    out = files.map((f, i) => {
      const tags = { ...f.tags };
      for (const el of common) if (!multi || el.dataset.dirty) tags[el.dataset.k] = el.value.trim();
      for (const el of document.querySelectorAll(`#tracks [data-i="${i}"]`)) tags[el.dataset.k] = el.value.trim();
      const c = cover === 'keep' ? f.cover : cover;
      const bytes = writeTags(f.bytes, tags, c);
      Object.assign(f, { bytes, tags, cover: c });
      return new File([bytes], f.name, { type: MIME[f.format] });
    });
  } catch (err) {
    $('#msg').textContent = `Erreur pendant l'écriture : ${err.message}`;
    return;
  }

  // iPhone : feuille de partage → « Enregistrer dans Fichiers »
  let error = '';
  if (navigator.canShare?.({ files: out })) {
    try {
      await navigator.share({ files: out });
    } catch (err) {
      if (err.name !== 'AbortError') error = err.message;
    }
  } else {
    for (const file of out) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
  }
  cover = 'keep';
  render();
  $('#msg').textContent = error;
};
