# Compila l'app: unisce template.html, core.js e app.js in ../index.html (la pagina pubblicata).
# Uso, dalla cartella principale del repository:  python3 src/build.py
#   python3 src/build.py --csp FILE   ricalcola solo le impronte degli script in una pagina già pronta
#                                     (lo fa la pubblicazione: così l'app parte anche se index.html è stato ritoccato a mano)
import base64, hashlib, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
rd = lambda n: open(os.path.join(here, n), encoding='utf-8').read()

# Regola di sicurezza della pagina: partono solo gli script dell'app, riconosciuti dalla loro impronta.
# Codice nascosto in un file importato non può essere eseguito.
META = re.compile(r'(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)')


def with_csp(html):
    scripts = re.findall(r'<script>(.*?)</script>', html, re.S)
    hashes = ' '.join("'sha256-%s'" % base64.b64encode(hashlib.sha256(s.encode('utf-8')).digest()).decode() for s in scripts)
    policy = f"script-src 'self' {hashes}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'"
    out, n = META.subn(lambda m: m.group(1) + policy + m.group(2), html)
    if n != 1:
        raise SystemExit('ERRORE: nella pagina manca la riga Content-Security-Policy')
    return out


if len(sys.argv) == 3 and sys.argv[1] == '--csp':
    html = open(sys.argv[2], encoding='utf-8', newline='').read().replace('\r\n', '\n')
    open(sys.argv[2], 'w', encoding='utf-8', newline='').write(with_csp(html))
    print('impronte aggiornate:', sys.argv[2])
else:
    core = rd('core.js').replace("if (typeof module !== 'undefined') module.exports = Core;", "")
    t = with_csp(rd('template.html').replace('/*__CORE__*/', core).replace('/*__APP__*/', rd('app.js')))
    out = os.path.join(here, '..', 'index.html')
    open(out, 'w', encoding='utf-8', newline='\n').write(t)
    print('index.html', len(t))
