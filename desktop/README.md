# Rullo per computer (Windows e Mac)

Involucro Electron che apre la stessa app web (`index.html` generato da `src/build.py`) come programma installabile.
I file dell'app sono dentro il pacchetto: non serve la rete per aprirla. La versione web su GitHub Pages resta com'è.

Per chi la usa, senza termini tecnici: [ISTRUZIONI.md](ISTRUZIONI.md).

## Come funziona

| File | Cosa fa |
|---|---|
| `main.js` | finestra, schema `app://rullo` (serve i file inclusi), selettore Bluetooth, salvataggio file, schermo acceso, aggiornamenti |
| `preload.js` | espone alla pagina `window.rulloDesktop` (la sua presenza dice all'app che gira come programma per computer) |
| `picker.html`, `picker-preload.js` | finestra di scelta del dispositivo Bluetooth (in Electron non esiste quella del browser) |
| `appfiles.js` | risolve gli indirizzi `app://rullo/...` con protezione da path traversal |
| `scripts/prepare.js` | copia `index.html`, manifest e icone in `app/` (non va modificata a mano e non è nel repository) |
| `scripts/version.js` | ricava la versione da `APP_VERSION` in `src/app.js` e controlla che il tag coincida |
| `builder.config.js` | configurazione dei pacchetti (non chiamarlo `electron-builder.js`: Windows eseguirebbe quello al posto del programma) |
| `build/` | icone (`icon.ico`, `icon.icns`, `icon.png`, ricavate da `icon-512.png`) |
| `test/` | prove dell'involucro |

La versione dei pacchetti viene sempre da `APP_VERSION` (`'2.5'` → `2.5.0`): non c'è un secondo numero da aggiornare.

## Provare e costruire in locale

```
python3 src/build.py                 # dalla radice: genera index.html
cd desktop
npm ci
npm start                            # apre l'app
npm test                             # prove dell'involucro (su Linux: xvfb-run -a npm test)
npm run dist                         # pacchetti per il sistema in uso, nella cartella dist/
```

`npm run dist:win` e `npm run dist:mac` costruiscono per un sistema preciso (si costruisce meglio su quel sistema: Windows per l'installer, Mac per il dmg).
Per aprire gli strumenti di diagnosi in un'app installata: avviarla con la variabile d'ambiente `RULLO_DEVTOOLS=1`, poi Ctrl+Maiusc+I.

## Pubblicare una versione

1. Alza `APP_VERSION` in `src/app.js` (e `CACHE` in `sw.js`), poi `python3 src/build.py` e committa.
2. Dopo il merge su `main`, crea il tag con lo stesso numero e mandalo su GitHub:
   ```
   git tag v2.5.0
   git push origin v2.5.0
   ```
3. Il flusso `.github/workflows/desktop.yml` costruisce Windows e Mac e crea la Release con:
   `Rullo-Setup-2.5.0.exe`, `Rullo-2.5.0-portable.exe`, `Rullo-2.5.0-mac-arm64.dmg`, `Rullo-2.5.0-mac-x64.dmg` (più i file `.zip`, `latest.yml` e `.blockmap` che servono all'aggiornamento automatico).
   Se il tag non coincide con `APP_VERSION` il flusso si ferma con un messaggio chiaro.
   Il flusso si può anche avviare a mano (Actions → App desktop → Run workflow): in quel caso non crea la Release, ma i file si scaricano dal riepilogo dell'esecuzione.

## Aggiornamenti

- **Windows (installata):** all'avvio l'app controlla in silenzio le Release di GitHub, scarica la versione nuova e la installa alla chiusura successiva. Se la rete dell'azienda blocca GitHub non compare nessun errore: l'app resta com'è.
- **Windows portatile e Mac:** nessun aggiornamento automatico (senza firma sul Mac non è affidabile). L'app mostra una notifica discreta «È disponibile la versione X» che porta alla pagina delle Release.

## Mac: primo avvio (app non firmata)

Non ho un certificato Apple, quindi macOS avvisa che lo sviluppatore non è verificato.

1. Apri il `.dmg` e trascina Rullo nella cartella Applicazioni.
2. La prima volta **non** fare doppio clic: tasto destro su Rullo → **Apri** → **Apri**.
3. Se macOS rifiuta ancora: Impostazioni di Sistema → Privacy e sicurezza → in basso «Rullo è stato bloccato» → **Apri comunque**.
4. Alla prima connessione macOS chiede il permesso Bluetooth: consenti.

Scegli il `.dmg` giusto: `arm64` per i Mac con chip Apple (M1 e successivi), `x64` per quelli con processore Intel.

## Se Windows blocca l'app

**1. SmartScreen («Windows ha protetto il PC»).** Il programma non è firmato, quindi Windows lo segnala la prima volta.
Clic su **Ulteriori informazioni** → **Esegui comunque**. Si fa una volta sola per file scaricato.

**2. Blocco dell'azienda (AppLocker, criteri di sicurezza, «Questa app è stata bloccata dall'amministratore»).**
I PC aziendali spesso non permettono di avviare programmi non firmati, anche se non serve essere amministratori per installarli.
Non si può aggirare e non va fatto. Ci sono due strade:
- **Ripiego, funziona sempre:** usare la versione web installata da Edge: apri https://pier-car.github.io/rullo/ in Edge → ⋯ → App → **Installa questo sito come app**. Ha le stesse funzioni (Bluetooth compreso).
- Chiedere al reparto informatico di autorizzare `Rullo.exe` (l'installer mette il programma in `%LOCALAPPDATA%\Programs\Rullo\`).
  La versione portatile non si installa, ma in genere è bloccata dalle stesse regole.

**3. Controllare da dove arriva il file.** Scarica solo da https://github.com/pier-car/rullo/releases.
Per vedere da dove è stato scaricato un file: tasto destro sul file → **Proprietà**; se in basso c'è «Sblocca» il file arriva da Internet.
Dettagli precisi in PowerShell (nella cartella del file):
```
Get-Content .\Rullo-Setup-2.5.0.exe -Stream Zone.Identifier
```
Alla riga `HostUrl=` / `ReferrerUrl=` compare l'indirizzo di provenienza (deve essere `github.com` o `objects.githubusercontent.com`).


## Cose da sapere

- I dati (allenamenti, profilo) stanno nella cartella dell'app (`%APPDATA%\Rullo` su Windows) e **sono separati da quelli di Edge o Chrome**. Per portarli: backup dal Profilo nell'app del browser, poi «Importa backup» qui.
- I caratteri (Barlow) si scaricano da Google Fonts quando c'è rete; senza rete l'app usa caratteri di sistema e funziona uguale.
- L'invio a Strava (facoltativo, spento di default) non è previsto nella versione per computer.
- Il Bluetooth è quello di Windows: se il rullo è collegato a Zwift o a un'altra app, qui non compare.
