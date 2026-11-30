'use strict';
// Risoluzione sicura degli indirizzi app://rullo/... verso i file inclusi nel pacchetto.
const path = require('path');

const ORIGIN_HOST = 'rullo';
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'
};
const mimeFor = file => MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';

// Restituisce il percorso assoluto del file richiesto, oppure null se l'indirizzo non è valido
// o esce dalla cartella dell'app (path traversal, percorsi assoluti, byte nulli, host diversi).
function resolveAppFile(root, requestUrl) {
  let u;
  try { u = new URL(requestUrl); } catch (e) { return null; }
  if (u.protocol !== 'app:' || u.hostname !== ORIGIN_HOST) return null;
  let rel;
  try { rel = decodeURIComponent(u.pathname); } catch (e) { return null; }
  if (rel.includes('\0') || rel.includes('\\')) return null;
  if (rel === '/' || rel === '') rel = '/index.html';
  const base = path.resolve(root);
  const file = path.resolve(base, '.' + rel);
  if (file !== base && !file.startsWith(base + path.sep)) return null;
  return file;
}

module.exports = { resolveAppFile, mimeFor, ORIGIN_HOST };
