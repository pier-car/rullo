'use strict';
// Versione dell'app: unica fonte è APP_VERSION in src/app.js (es. '2.5' -> '2.5.0').
// Uso da riga di comando:
//   node scripts/version.js               stampa la versione
//   node scripts/version.js check v2.5.0  fallisce se il tag non coincide con APP_VERSION
const fs = require('fs');
const path = require('path');

function appVersion(root = path.join(__dirname, '..', '..')) {
  const src = fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8');
  const m = /const APP_VERSION = '([^']+)'/.exec(src);
  if (!m) throw new Error('APP_VERSION non trovata in src/app.js');
  return normalize(m[1]);
}
// '2.5' -> '2.5.0'; '2.5.1' resta uguale; un eventuale 'v' iniziale viene tolto
function normalize(v) {
  const parts = String(v).trim().replace(/^v/i, '').split('.');
  if (!parts.every(p => /^\d+$/.test(p)) || parts.length < 1 || parts.length > 3) throw new Error(`Versione non valida: "${v}"`);
  while (parts.length < 3) parts.push('0');
  return parts.join('.');
}

module.exports = { appVersion, normalize };

if (require.main === module) {
  try {
    const v = appVersion();
    if (process.argv[2] === 'check') {
      const tag = normalize(process.argv[3] || '');
      if (tag !== v) {
        console.error(`ERRORE: il tag "${process.argv[3]}" (versione ${tag}) non coincide con APP_VERSION in src/app.js (versione ${v}).\n` +
          'Allinea i due valori: cambia APP_VERSION e ricompila, oppure crea il tag giusto.');
        process.exit(1);
      }
      console.log(`Tag e APP_VERSION coincidono: ${v}`);
    } else console.log(v);
  } catch (e) { console.error('ERRORE: ' + e.message); process.exit(1); }
}
