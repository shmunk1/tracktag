// Lecture / écriture des tags : MP3 (ID3v2), M4A (atomes iTunes), FLAC (Vorbis), WAV (chunk id3 + LIST INFO).
export const FIELDS = ['title', 'artist', 'album', 'albumArtist', 'year', 'genre', 'track', 'disc',
  'composer', 'comment', 'copyright', 'bpm', 'label'];

// ---------- octets ----------
const enc = new TextEncoder();
const dec = (b, e = 'utf-8') => new TextDecoder(e).decode(b);
const latin1 = s => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
const str = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const concat = parts => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const u32 = n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255];
const r32 = (b, o) => (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0;
const le32 = n => [n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255];
const rle32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
const syncsafe = n => [n >>> 21 & 127, n >>> 14 & 127, n >>> 7 & 127, n & 127];
const rsync = (b, o) => (b[o] & 127) << 21 | (b[o + 1] & 127) << 14 | (b[o + 2] & 127) << 7 | b[o + 3] & 127;
const empty = () => Object.fromEntries(FIELDS.map(k => [k, '']));
const id3Size = b => str(b, 0, 3) === 'ID3' ? 10 + rsync(b, 6) : 0;

export function detect(b) {
  if (str(b, 0, 4) === 'RIFF' && str(b, 8, 4) === 'WAVE') return 'wav';
  if (str(b, 4, 4) === 'ftyp') return 'm4a';
  const start = id3Size(b);
  if (str(b, start, 4) === 'fLaC') return 'flac';
  if (start || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0)) return 'mp3';
  return null;
}

export function readTags(bytes) {
  const b = new Uint8Array(bytes), format = detect(b);
  const read = { mp3: id3Read, m4a: mp4Read, flac: flacRead, wav: wavRead }[format];
  if (!read) throw new Error('format non reconnu');
  const { tags, cover } = read(b);
  return { format, tags: { ...empty(), ...tags }, cover: cover || null };
}

// tags : objet FIELDS (chaîne vide = supprimer) ; cover : {mime, data} ou null
export function writeTags(bytes, tags, cover) {
  const b = new Uint8Array(bytes);
  return { mp3: mp3Write, m4a: mp4Write, flac: flacWrite, wav: wavWrite }[detect(b)](b, tags, cover);
}

// ---------- ID3v2 ----------
const ID3 = { TIT2: 'title', TPE1: 'artist', TALB: 'album', TPE2: 'albumArtist', TYER: 'year', TDRC: 'year',
  TCON: 'genre', TRCK: 'track', TPOS: 'disc', TCOM: 'composer', TCOP: 'copyright', TBPM: 'bpm', TPUB: 'label' };
const ID3V22 = { TT2: 'TIT2', TP1: 'TPE1', TAL: 'TALB', TP2: 'TPE2', TYE: 'TYER', TCO: 'TCON', TRK: 'TRCK',
  TPA: 'TPOS', TCM: 'TCOM', TCR: 'TCOP', TBP: 'TBPM', TPB: 'TPUB', COM: 'COMM', PIC: 'APIC' };
const wide = e => e === 1 || e === 2;

function id3Text(b, e) {
  let s;
  if (e === 0) s = dec(b, 'latin1');
  else if (e === 3) s = dec(b);
  else s = dec(b, e === 2 || (b[0] === 0xFE && b[1] === 0xFF) ? 'utf-16be' : 'utf-16le');
  return s.replace(/﻿/g, '').replace(/\0+$/, '').replaceAll('\0', ', ');
}
function term(b, o, e) { // position du \0 de fin d'une chaîne
  const w = wide(e) ? 2 : 1;
  for (let i = o; i + w <= b.length; i += w) if (b[i] === 0 && (w === 1 || b[i + 1] === 0)) return i;
  return b.length;
}

// ponytail: désynchronisation ID3 (rare) ignorée
function parseId3(b) {
  if (str(b, 0, 3) !== 'ID3') return { ver: 3, frames: [], end: 0 };
  const ver = b[3], v2 = ver === 2, hl = v2 ? 6 : 10, end = Math.min(b.length, id3Size(b)), frames = [];
  let o = 10;
  if (!v2 && b[5] & 0x40) o += ver === 4 ? rsync(b, 10) : 4 + r32(b, 10);
  while (o + hl <= end) {
    let id = str(b, o, v2 ? 3 : 4);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding
    const size = v2 ? b[o + 3] << 16 | b[o + 4] << 8 | b[o + 5] : ver === 4 ? rsync(b, o + 4) : r32(b, o + 4);
    let data = b.subarray(o + hl, o + hl + size);
    const flags = v2 ? [0, 0] : b.subarray(o + 8, o + 10);
    o += hl + size;
    if (v2) {
      if (!ID3V22[id]) continue;
      if (id === 'PIC') data = concat([data.subarray(0, 1), latin1(str(data, 1, 3) === 'PNG' ? 'image/png' : 'image/jpeg'), [0], data.subarray(4)]);
      id = ID3V22[id];
    }
    frames.push({ id, flags, data });
  }
  return { ver: v2 ? 3 : ver, frames, end };
}
// commentaire "normal" = sans description (iTunes range ses données internes dans des COMM avec description)
const plainComm = d => {
  const t = term(d, 4, d[0]);
  return t === 4 || (wide(d[0]) && t === 6 && (d[4] === 0xFF || d[4] === 0xFE));
};

function id3Read(b) {
  const tags = {};
  let cover = null;
  for (const { id, data } of parseId3(b).frames) {
    const e = data[0];
    if (ID3[id] && !tags[ID3[id]]) tags[ID3[id]] = id3Text(data.subarray(1), e);
    else if (id === 'COMM' && !tags.comment && plainComm(data)) {
      tags.comment = id3Text(data.subarray(term(data, 4, e) + (wide(e) ? 2 : 1)), e);
    } else if (id === 'APIC' && !cover) {
      const m = term(data, 1, 0);
      const mime = dec(data.subarray(1, m), 'latin1') || 'image/jpeg';
      cover = { mime: mime === 'image/jpg' ? 'image/jpeg' : mime, data: data.slice(term(data, m + 2, e) + (wide(e) ? 2 : 1)) };
    }
  }
  return { tags, cover };
}

function utf16(s) {
  const out = [0xFF, 0xFE];
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out.push(c & 255, c >> 8); }
  return out;
}
function buildId3(old, ver, tags, cover) {
  const frame = (id, data, flags = [0, 0]) =>
    concat([latin1(id), ver === 4 ? syncsafe(data.length) : u32(data.length), flags, data]);
  const kept = old.filter(f => !ID3[f.id] && f.id !== 'APIC' && !(f.id === 'COMM' && plainComm(f.data)));
  const out = [];
  for (const [id, k] of Object.entries(ID3)) {
    if (tags[k] && id !== (ver === 4 ? 'TYER' : 'TDRC')) out.push(frame(id, concat([[1], utf16(tags[k])])));
  }
  if (tags.comment) out.push(frame('COMM', concat([[1], latin1('eng'), utf16(''), [0, 0], utf16(tags.comment)])));
  if (cover) out.push(frame('APIC', concat([[0], latin1(cover.mime), [0, 3, 0], cover.data])));
  for (const f of kept) out.push(frame(f.id, f.data, f.flags));
  if (!out.length) return new Uint8Array(0);
  const body = concat(out);
  return concat([latin1('ID3'), [ver, 0, 0], syncsafe(body.length), body]);
}

function mp3Write(b, tags, cover) {
  const { ver, frames, end } = parseId3(b);
  let audio = b.subarray(end);
  if (audio.length >= 128 && str(audio, audio.length - 128, 3) === 'TAG') audio = audio.subarray(0, -128); // vieux ID3v1
  return concat([buildId3(frames, ver, tags, cover), audio]);
}

// ---------- FLAC ----------
const VORBIS = { TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', ALBUMARTIST: 'albumArtist', 'ALBUM ARTIST': 'albumArtist',
  DATE: 'year', YEAR: 'year', GENRE: 'genre', TRACKNUMBER: 'track', DISCNUMBER: 'disc', COMPOSER: 'composer',
  COMMENT: 'comment', DESCRIPTION: 'comment', COPYRIGHT: 'copyright', BPM: 'bpm', LABEL: 'label', ORGANIZATION: 'label',
  TRACKTOTAL: '', TOTALTRACKS: '', DISCTOTAL: '', TOTALDISCS: '' };
const VORBIS_OUT = { title: 'TITLE', artist: 'ARTIST', album: 'ALBUM', albumArtist: 'ALBUMARTIST', year: 'DATE',
  genre: 'GENRE', composer: 'COMPOSER', comment: 'COMMENT', copyright: 'COPYRIGHT', bpm: 'BPM', label: 'LABEL' };

function flacBlocks(b) {
  let o = id3Size(b) + 4, last = false;
  const blocks = [];
  while (!last && o + 4 <= b.length) {
    last = !!(b[o] & 0x80);
    const len = b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3];
    blocks.push({ type: b[o] & 127, data: b.subarray(o + 4, o + 4 + len) });
    o += 4 + len;
  }
  return { blocks, audio: b.subarray(o) };
}
function vorbisList(d) {
  const vendor = dec(d.subarray(4, 4 + rle32(d, 0)));
  let o = 4 + rle32(d, 0);
  const n = rle32(d, o), list = [];
  o += 4;
  for (let i = 0; i < n; i++) {
    const s = dec(d.subarray(o + 4, o + 4 + rle32(d, o)));
    o += 4 + rle32(d, o);
    const eq = s.indexOf('=');
    if (eq > 0) list.push([s.slice(0, eq).toUpperCase(), s.slice(eq + 1)]);
  }
  return { vendor, list };
}

function flacRead(b) {
  const tags = {}, totals = {};
  let cover = null;
  for (const { type, data } of flacBlocks(b).blocks) {
    if (type === 4) {
      for (const [k, v] of vorbisList(data).list) {
        if (/TOTAL/.test(k)) totals[k.startsWith('DISC') || k.endsWith('DISCS') ? 'disc' : 'track'] = v;
        else if (VORBIS[k]) tags[VORBIS[k]] = tags[VORBIS[k]] ? `${tags[VORBIS[k]]}, ${v}` : v;
      }
    } else if (type === 6 && (!cover || r32(data, 0) === 3)) {
      const ml = r32(data, 4), dl = r32(data, 8 + ml), o = 12 + ml + dl + 16;
      cover = { mime: dec(data.subarray(8, 8 + ml), 'latin1'), data: data.slice(o + 4, o + 4 + r32(data, o)) };
    }
  }
  for (const k in totals) if (tags[k] && !tags[k].includes('/')) tags[k] += `/${totals[k]}`;
  return { tags, cover };
}

function flacWrite(b, tags, cover) {
  const { blocks, audio } = flacBlocks(b);
  const old = blocks.find(x => x.type === 4);
  const { vendor, list } = old ? vorbisList(old.data) : { vendor: 'tracktag', list: [] };
  const items = list.filter(([k]) => !(k in VORBIS)).map(([k, v]) => `${k}=${v}`);
  for (const [k, key] of Object.entries(VORBIS_OUT)) if (tags[k]) items.push(`${key}=${tags[k]}`);
  for (const [k, n, t] of [['track', 'TRACKNUMBER', 'TRACKTOTAL'], ['disc', 'DISCNUMBER', 'DISCTOTAL']]) {
    const [num, tot] = (tags[k] || '').split('/').map(s => s.trim());
    if (num) items.push(`${n}=${num}`);
    if (tot) items.push(`${t}=${tot}`);
  }
  const strs = items.map(s => enc.encode(s));
  const v = enc.encode(vendor);
  const out = blocks.filter(x => x.type !== 1 && x.type !== 4 && x.type !== 6);
  out.push({ type: 4, data: concat([le32(v.length), v, le32(strs.length), ...strs.flatMap(s => [le32(s.length), s])]) });
  if (cover) {
    const m = latin1(cover.mime);
    out.push({ type: 6, data: concat([u32(3), u32(m.length), m, u32(0), u32(0), u32(0), u32(0), u32(0), u32(cover.data.length), cover.data]) });
  }
  const head = out.map((x, i) => concat([[x.type | (i === out.length - 1 ? 0x80 : 0), x.data.length >> 16, x.data.length >> 8 & 255, x.data.length & 255], x.data]));
  return concat([latin1('fLaC'), ...head, audio]); // un éventuel ID3 collé devant le FLAC est retiré
}

// ---------- M4A ----------
const MP4 = { '©nam': 'title', '©ART': 'artist', '©alb': 'album', aART: 'albumArtist', '©day': 'year', '©gen': 'genre',
  '©wrt': 'composer', '©cmt': 'comment', cprt: 'copyright' };
const MP4_OWN = new Set([...Object.keys(MP4), 'trkn', 'disk', 'tmpo', 'covr', 'gnre']);

function boxes(b, s, e) {
  const out = [];
  while (s + 8 <= e) {
    let size = r32(b, s), hs = 8;
    if (size === 1) { size = r32(b, s + 8) * 2 ** 32 + r32(b, s + 12); hs = 16; } else if (size === 0) size = e - s;
    if (size < hs) break;
    out.push({ type: str(b, s + 4, 4), s, hs, e: Math.min(e, s + size) });
    s += size;
  }
  return out;
}
const child = (b, box, type, skip = 0) => box && boxes(b, box.s + box.hs + skip, box.e).find(x => x.type === type);
const box = (type, ...parts) => { const body = concat(parts); return concat([u32(8 + body.length), latin1(type), body]); };
const dataBox = (type, payload) => box('data', u32(type), u32(0), payload);
const metaSkip = (b, meta) => r32(b, meta.s + 8) === 0 ? 4 : 0; // "meta" est une full box (sauf vieux QuickTime)
const freeName = (b, item) => { const n = child(b, item, 'name'); return n ? dec(b.subarray(n.s + 12, n.e)) : ''; };

function findIlst(b) {
  const moov = boxes(b, 0, b.length).find(x => x.type === 'moov');
  if (!moov) throw new Error('fichier M4A sans "moov"');
  const udta = child(b, moov, 'udta'), meta = child(b, udta, 'meta');
  return { moov, udta, meta, ilst: meta && child(b, meta, 'ilst', metaSkip(b, meta)) };
}

function mp4Read(b) {
  const tags = {};
  let cover = null;
  const { ilst } = findIlst(b);
  for (const item of ilst ? boxes(b, ilst.s + 8, ilst.e) : []) {
    const d = child(b, item, 'data');
    if (!d) continue;
    const type = r32(b, d.s + 8) & 0xFFFFFF, p = b.subarray(d.s + 16, d.e), t = item.type;
    if (MP4[t]) tags[MP4[t]] = dec(p);
    else if ((t === 'trkn' || t === 'disk') && p.length >= 6) {
      const n = p[2] << 8 | p[3], tot = p[4] << 8 | p[5];
      tags[t === 'trkn' ? 'track' : 'disc'] = n ? `${n}${tot ? '/' + tot : ''}` : '';
    } else if (t === 'tmpo') tags.bpm = String(p.length === 1 ? p[0] : p[0] << 8 | p[1]);
    else if (t === 'covr' && !cover) cover = { mime: type === 14 ? 'image/png' : 'image/jpeg', data: p.slice() };
    else if (t === '----' && freeName(b, item).toUpperCase() === 'LABEL') tags.label = dec(p);
  }
  return { tags, cover };
}

function buildIlst(b, ilst, tags, cover) {
  const items = (ilst ? boxes(b, ilst.s + 8, ilst.e) : [])
    .filter(x => !MP4_OWN.has(x.type) && !(x.type === '----' && freeName(b, x).toUpperCase() === 'LABEL'))
    .map(x => b.subarray(x.s, x.e));
  for (const [t, k] of Object.entries(MP4)) if (tags[k]) items.push(box(t, dataBox(1, enc.encode(tags[k]))));
  for (const [t, k] of [['trkn', 'track'], ['disk', 'disc']]) {
    const [n, tot] = (tags[k] || '').split('/').map(s => parseInt(s) || 0);
    if (n) items.push(box(t, dataBox(0, [0, 0, n >> 8, n & 255, tot >> 8, tot & 255, ...(t === 'trkn' ? [0, 0] : [])])));
  }
  const bpm = parseInt(tags.bpm);
  if (bpm) items.push(box('tmpo', dataBox(21, [bpm >> 8 & 255, bpm & 255])));
  if (tags.label) items.push(box('----', box('mean', [0, 0, 0, 0], latin1('com.apple.iTunes')),
    box('name', [0, 0, 0, 0], latin1('LABEL')), dataBox(1, enc.encode(tags.label))));
  if (cover) items.push(box('covr', dataBox(cover.mime === 'image/png' ? 14 : 13, cover.data)));
  return box('ilst', ...items);
}

// Remplace (ou ajoute) l'enfant `type` d'une boîte et renvoie la boîte reconstruite
function rebuild(b, parent, skip, type, fresh) {
  const kids = boxes(b, parent.s + parent.hs + skip, parent.e);
  const parts = kids.map(k => k.type === type ? fresh : b.subarray(k.s, k.e));
  if (!kids.some(k => k.type === type)) parts.push(fresh);
  return box(parent.type, b.subarray(parent.s + parent.hs, parent.s + parent.hs + skip), ...parts);
}

// Les offsets des échantillons (stco/co64) pointent dans le fichier : on les décale si l'audio est après moov
function shiftOffsets(m, delta, after) {
  const dv = new DataView(m.buffer, m.byteOffset, m.length);
  for (const trak of boxes(m, 8, m.length).filter(x => x.type === 'trak')) {
    const stbl = ['mdia', 'minf', 'stbl'].reduce((x, t) => child(m, x, t), trak);
    for (const t of stbl ? boxes(m, stbl.s + 8, stbl.e) : []) {
      const n = r32(m, t.s + 12);
      if (t.type === 'stco') for (let i = 0, o = t.s + 16; i < n; i++, o += 4) {
        const v = dv.getUint32(o);
        if (v >= after) dv.setUint32(o, v + delta);
      }
      if (t.type === 'co64') for (let i = 0, o = t.s + 16; i < n; i++, o += 8) {
        const v = dv.getBigUint64(o);
        if (v >= BigInt(after)) dv.setBigUint64(o, v + BigInt(delta));
      }
    }
  }
}

const HDLR = box('hdlr', u32(0), u32(0), latin1('mdirappl'), u32(0), u32(0), [0]);

function mp4Write(b, tags, cover) {
  const { moov, udta, meta, ilst } = findIlst(b);
  const newIlst = buildIlst(b, ilst, tags, cover);
  const newMeta = meta ? rebuild(b, meta, metaSkip(b, meta), 'ilst', newIlst) : box('meta', u32(0), HDLR, newIlst);
  const newUdta = udta ? rebuild(b, udta, 0, 'meta', newMeta) : box('udta', newMeta);
  const newMoov = rebuild(b, moov, 0, 'udta', newUdta);
  shiftOffsets(newMoov, newMoov.length - (moov.e - moov.s), moov.e);
  return concat([b.subarray(0, moov.s), newMoov, b.subarray(moov.e)]);
}

// ---------- WAV ----------
const INFO = { INAM: 'title', IART: 'artist', IPRD: 'album', ICRD: 'year', IGNR: 'genre', ITRK: 'track', ICMT: 'comment', ICOP: 'copyright' };

function wavChunks(b) {
  const out = [];
  for (let o = 12; o + 8 <= b.length;) {
    const size = rle32(b, o + 4), e = Math.min(b.length, o + 8 + size + (size & 1));
    out.push({ id: str(b, o, 4), s: o, e, data: b.subarray(o + 8, o + 8 + size) });
    o = o + 8 + size + (size & 1);
  }
  return out;
}
const isId3 = c => c.id === 'id3 ' || c.id === 'ID3 ';
const isInfo = c => c.id === 'LIST' && str(c.data, 0, 4) === 'INFO';
const chunk = (id, data) => concat([latin1(id), le32(data.length), data, data.length & 1 ? [0] : []]);

function wavRead(b) {
  const chunks = wavChunks(b), id = chunks.find(isId3), info = chunks.find(isInfo);
  const res = id ? id3Read(id.data) : { tags: {}, cover: null };
  if (info) for (const c of wavChunks(concat([new Uint8Array(8), info.data]))) {
    const k = INFO[c.id];
    if (k && !res.tags[k]) res.tags[k] = dec(c.data).replace(/\0+$/, '');
  }
  return res;
}

function wavWrite(b, tags, cover) {
  const kept = wavChunks(b).filter(c => !isId3(c) && !isInfo(c)).map(c => b.subarray(c.s, c.e));
  const info = Object.entries(INFO).filter(([, k]) => tags[k]).map(([id, k]) => chunk(id, concat([enc.encode(tags[k]), [0]])));
  if (info.length) kept.push(chunk('LIST', concat([latin1('INFO'), ...info])));
  const id3 = buildId3([], 3, tags, cover);
  if (id3.length) kept.push(chunk('id3 ', id3));
  const body = concat(kept);
  return concat([latin1('RIFF'), le32(body.length + 4), latin1('WAVE'), body]);
}
