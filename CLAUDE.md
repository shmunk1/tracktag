# TrackTag

Éditeur de tags audio pour mobile (iPhone surtout), site statique sur GitHub Pages. Aucune dépendance, aucun build.

- `tags.js` : lecture/écriture des tags MP3 (ID3v2), M4A (atomes iTunes, décale stco/co64), FLAC (Vorbis + PICTURE), WAV (chunk `id3 ` + LIST INFO).
- `app.js` : interface (un fichier ou plusieurs ; en multi, seuls les champs communs touchés sont appliqués). Enregistrement via `navigator.share` (iOS → Enregistrer dans Fichiers).
- `index.html` : HTML + CSS style iOS (clair/sombre).
- Après toute modif de `tags.js` : `node test.mjs` doit passer.
- Aperçu local : `python -m http.server` (les modules ES ne marchent pas en file://).
