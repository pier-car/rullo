'use strict';
// Copia nella cartella app/ i file dell'app web (generati da `python3 src/build.py`).
// Non teniamo copie a mano: index.html della radice è l'unica fonte.
const fs = require('fs');
const path = require('path');
const { appVersion } = require('./version');

const root = path.join(__dirname, '..', '..');
const out = path.join(__dirname, '..', 'app');
const indexPath = path.join(root, 'index.html');

if (!fs.existsSync(indexPath)) {
  console.error('ERRORE: manca index.html nella radice del repository.\nEsegui prima:  python3 src/build.py');
  process.exit(1);
}
const html = fs.readFileSync(indexPath, 'utf8');
const built = /const APP_VERSION = '([^']+)'/.exec(html);
const wanted = appVersion(root);
if (!built || require('./version').normalize(built[1]) !== wanted) {
  console.error(`ERRORE: index.html (${built ? built[1] : '?'}) non è aggiornato rispetto a src/app.js (${wanted}).\nEsegui prima:  python3 src/build.py`);
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const files = ['index.html', 'manifest.webmanifest', ...fs.readdirSync(root).filter(f => /^icon-.*\.png$/.test(f))];
for (const f of files) fs.copyFileSync(path.join(root, f), path.join(out, f));
console.log(`app/ pronta: versione ${wanted}, ${files.length} file`);
