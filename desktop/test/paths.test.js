'use strict';
// Prove senza Electron: percorsi serviti da app://rullo (path traversal) e versione.
const assert = require('assert');
const path = require('path');
const { resolveAppFile, mimeFor } = require('../appfiles');
const { normalize } = require('../scripts/version');

const root = path.resolve('/srv/rullo/app');
const ok = u => resolveAppFile(root, u);
const inside = f => f && f.startsWith(root + path.sep);

assert.strictEqual(ok('app://rullo/'), path.join(root, 'index.html'));
assert.strictEqual(ok('app://rullo/index.html?x=1#y'), path.join(root, 'index.html'));
assert.strictEqual(ok('app://rullo/icon-192.png'), path.join(root, 'icon-192.png'));
assert(inside(ok('app://rullo/a/b/../c.png')));
// tentativi di uscire dalla cartella
for (const bad of [
  'app://rullo/../main.js', 'app://rullo/%2e%2e/main.js', 'app://rullo/%2e%2e%2f%2e%2e%2fetc/passwd', 'app://rullo/..%2fmain.js',
  'app://rullo/%2e%2e%5cmain.js', 'app://rullo/a%5c..%5c..%5cmain.js', 'app://rullo/%00', 'app://rullo/index.html%00.png',
  'app://altro/index.html', 'app://rullo.evil.com/index.html', 'http://rullo/index.html', 'file:///etc/passwd', 'non un indirizzo', 'app://rullo/%E0%A4%A'
]) {
  const r = ok(bad);
  assert(r === null || inside(r), `uscita dalla cartella: ${bad} -> ${r}`);
}
// quelli sopra che dovrebbero essere rifiutati del tutto
for (const bad of ['app://altro/index.html', 'app://rullo.evil.com/index.html', 'http://rullo/index.html', 'file:///etc/passwd', 'non un indirizzo', 'app://rullo/%00', 'app://rullo/%2e%2e%5cmain.js', 'app://rullo/%E0%A4%A'])
  assert.strictEqual(ok(bad), null, `deve essere rifiutato: ${bad}`);
assert.strictEqual(path.relative(root, ok('app://rullo/%2e%2e/main.js') || path.join(root, 'main.js')).startsWith('..'), false);

assert.strictEqual(mimeFor('x.html'), 'text/html; charset=utf-8');
assert.strictEqual(mimeFor('x.webmanifest'), 'application/manifest+json; charset=utf-8');
assert.strictEqual(mimeFor('x.sconosciuto'), 'application/octet-stream');

assert.strictEqual(normalize('2.5'), '2.5.0');
assert.strictEqual(normalize('v2.5.1'), '2.5.1');
assert.throws(() => normalize('2.x'));
console.log('paths.test.js: ok');
