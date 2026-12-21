// Prepara la cartella www/ con l'app web: index.html (con il ponte nativo inserito), manifest e icone.
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', '..'), www = path.resolve(__dirname, '..', 'www');
fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
if (!/<head[^>]*>/i.test(html)) throw new Error('index.html senza <head>');
// la regola di sicurezza della pagina web bloccherebbe gli script che il contenitore Android inserisce da sé: qui i file sono già dentro l'app
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/i, '');
// il ponte nativo deve partire PRIMA dello script dell'app
html = html.replace(/<head[^>]*>/i, (m) => `${m}\n<script src="native-shim.js"></script>`);
fs.writeFileSync(path.join(www, 'index.html'), html);
fs.copyFileSync(path.join(__dirname, '..', 'native-shim.js'), path.join(www, 'native-shim.js'));
for (const f of fs.readdirSync(root)) if (/^(manifest\.webmanifest|icon-.*\.png)$/.test(f)) fs.copyFileSync(path.join(root, f), path.join(www, f));
const v = (/APP_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8')) || [])[1];
// la versione dell'app Android segue quella dell'app web (2.10 -> versionName 2.10, versionCode 21000)
if (v) {
  const [maj, min] = v.split('.').map(Number);
  fs.writeFileSync(path.join(__dirname, '..', 'android', 'version.properties'), `versionName=${v}\nversionCode=${maj * 10000 + (min || 0) * 100}\n`);
}
console.log(`www pronta: Rullo ${v}, ${fs.readdirSync(www).length} file`);
