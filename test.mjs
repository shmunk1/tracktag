// node test.mjs : écrit puis relit les tags sur des mini-fichiers de chaque format
import assert from 'node:assert/strict';
import { readTags, writeTags } from './tags.js';

const tags = { title: 'Évidence ✨', artist: 'Yeat', album: '2093', albumArtist: 'Yeat', year: '2024', genre: 'Rap',
  track: '3/12', disc: '1/2', composer: 'Noah Smith', comment: 'un commentaire', copyright: '℗ 2024', bpm: '140', label: 'Geffen' };
const cover = { mime: 'image/jpeg', data: new Uint8Array([0xFF, 0xD8, 1, 2, 3, 0xFF, 0xD9]) };
const bytes = (...p) => Uint8Array.from(p.flatMap(x => typeof x === 'string' ? [...x].map(c => c.charCodeAt(0)) : x));
const u32 = n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255];
const box = (t, ...p) => { const b = bytes(...p); return [...u32(b.length + 8), ...bytes(t), ...b]; };

const AUDIO = [...'AUDIO'].map(c => c.charCodeAt(0));
const ftyp = box('ftyp', 'M4A ', u32(0));
const moovFor = off => box('moov', box('mvhd', u32(0)), box('trak', box('mdia', box('minf', box('stbl', box('stco', u32(0), u32(1), u32(off)))))));
const off = ftyp.length + moovFor(0).length + 8;
const samples = {
  mp3: bytes([0xFF, 0xFB, 0x90, 0], new Array(50).fill(7)),
  flac: bytes('fLaC', [0x80, 0, 0, 34], new Array(34).fill(0), AUDIO),
  wav: bytes('RIFF', [32, 0, 0, 0], 'WAVE', 'fmt ', [16, 0, 0, 0], new Array(16).fill(1), 'data', [5, 0, 0, 0], AUDIO, [0]),
  m4a: bytes(ftyp, moovFor(off), box('mdat', AUDIO)),
};

for (const [fmt, src] of Object.entries(samples)) {
  assert.equal(readTags(src).format, fmt);
  const once = writeTags(src, tags, cover);
  let r = readTags(once);
  assert.deepEqual(r.tags, tags, fmt);
  assert.deepEqual(r.cover, cover, fmt);

  const twice = writeTags(once, { ...tags, title: 'B', comment: '', label: '' }, null);
  r = readTags(twice);
  assert.deepEqual(r.tags, { ...tags, title: 'B', comment: '', label: '' }, fmt);
  assert.equal(r.cover, null, fmt);

  const s = Buffer.from(twice).toString('latin1');
  if (fmt === 'm4a') { // l'offset stco doit toujours pointer sur l'audio
    const o = s.indexOf('stco') + 12;
    assert.equal(s.slice(twice[o] << 24 | twice[o + 1] << 16 | twice[o + 2] << 8 | twice[o + 3]).slice(0, 5), 'AUDIO');
  } else if (fmt === 'mp3') assert.ok(s.endsWith('\x07'.repeat(50)));
  else assert.ok(s.includes('AUDIO'), fmt);
  console.log('ok', fmt);
}
