# Rullo

App di allenamento sul rullo (web app, un solo file `index.html`), pubblicata su GitHub Pages:
https://pier-car.github.io/rullo/

- Mac, PC e Android: Chrome o Edge. iPhone: app gratuita Bluefy.
- Rullo FTMS (ERG e pendenza), cardio Bluetooth (COROS in “Trasmetti FC”), sensore di cadenza Bluetooth.
- Allenamenti del coach da CoachPeaking (.zwo), statistiche, file .FIT, invio facoltativo a Strava → CoachPeaking.
- Dal dettaglio di ogni allenamento c'è **Manda al coach**: una guida in tre passaggi (salva il .FIT, caricalo su COROS Training Hub, controlla su CoachPeaking) oppure l'invio diretto (condivisione del telefono o bozza email). Gli indirizzi stanno in `COACH_LINKS` in cima a `src/app.js`. L'app non può verificare l'arrivo: il segno «Al coach» lo mette l'atleta. Se di solito usa il cardio e parte senza, compare un avviso.
- **Voce guida** (Profilo): annuncia ogni blocco con watt e durata, avvisa 10 secondi prima del cambio, dice «In zona» quando raggiungi i watt (con un bip) e quanto manca se sei fuori, con qualche incoraggiamento nei blocchi duri. Usa la voce italiana del telefono (si può scegliere e rallentare; «Prova la voce» in Profilo). Dice anche metà e ultimo minuto dei blocchi lunghi, la protezione ERG e se il rullo si scollega. Si spegne e si riaccende dal pulsante con l'altoparlante in alto o con il tasto M. Le frasi sono in `src/app.js` e `src/core.js` (`Core.cheer`, `Core.sayDur`, `Core.pickVoice`).
- **Finestra mini** (pulsante «Mini» in alto, solo su computer): l'allenamento in una finestrella sempre in primo piano, per guardare un film mentre pedali. Mostra watt, obiettivo, «in zona», tempo del blocco, cadenza e battito, con Pausa e Ingrandisci. In Chrome/Edge usa il Picture-in-Picture della pagina; nell'app per computer la finestra si rimpicciolisce nell'angolo. Nel browser l'orologio dell'allenamento gira in un worker, così non rallenta quando la pagina è nascosta.
- Dal dettaglio di ogni allenamento: messaggio per il coach e **Report per il coach** (programma contro eseguito, di una pagina A4, da salvare in PDF con «Stampa» → «Salva come PDF»).

- **Comandi:** tenendo premuto + o − il valore continua a cambiare; «Salta» si può annullare per 6 secondi. Se l'app si chiude durante un allenamento, alla riapertura si può **continuare** da dove si era.

## Struttura

| Percorso | Cosa contiene |
|---|---|
| `index.html` | l’app compilata (non modificarla a mano: si rigenera) |
| `sw.js`, `manifest.webmanifest`, `icon-*.png` | funzionamento offline e installazione |
| `src/app.js` | interfaccia e logica dell’app (in cima: messaggio di benvenuto e configurazione Strava) |
| `src/core.js` | Bluetooth, allenamenti, statistiche, file FIT, confronto programma/eseguito (`Core.analyze`, usato da messaggio e report) |
| `src/template.html` | pagina e stili |
| `src/build.py` | unisce i tre file in `index.html` |
| `src/strava-worker.js`, `src/STRAVA_SETUP.md` | servizio Cloudflare e guida per Strava (facoltativi) |
| `src/test/` | prove automatiche con rullo, cardio e sensore simulati |
| `desktop/` | app per Windows e Mac (Electron): vedi “App desktop” |
| `mobile/` | app per Android (Capacitor) con il ponte verso l'orologio: vedi `mobile/README.md` e `mobile/ISTRUZIONI.md` |

## Modificare e provare

```
python3 src/build.py          # rigenera index.html
bash src/test/run.sh          # tutte le prove (serve Python con Playwright e Node.js); JOBS=4 davanti per farne quattro alla volta
```

La pagina esegue solo gli script dell'app, riconosciuti dalla loro impronta (`Content-Security-Policy`, calcolata da `src/build.py`). La pubblicazione ricalcola le impronte, quindi un ritocco fatto da GitHub funziona lo stesso. I file che arrivano da fuori (allenamenti del coach, backup) passano da `Core.cleanWorkout` e `Core.cleanSession`.

Dopo una modifica alzare `APP_VERSION` in `src/app.js` e `CACHE` in `sw.js`, così i telefoni scaricano la versione nuova.

## App desktop

Rullo esiste anche come programma da installare su Windows (e Mac). Funziona senza rete e ha lo stesso `index.html` della versione web, che resta pubblicata come prima.

- **Scaricare:** pagina [Releases](https://github.com/pier-car/rullo/releases) → `Rullo-Setup-X.exe` (installazione per singolo utente, senza diritti di amministratore) oppure `Rullo-X-portable.exe` (un solo file, senza installare). Mac: il `.dmg` giusto (`arm64` = chip Apple, `x64` = Intel).
- **Primo avvio:** Windows può mostrare SmartScreen (Ulteriori informazioni → Esegui comunque); su Mac tasto destro → Apri. Le app non sono firmate. Dettagli, anche su cosa fare se l'azienda blocca il programma: [desktop/README.md](desktop/README.md). Per chi non è tecnica: [desktop/ISTRUZIONI.md](desktop/ISTRUZIONI.md).
- **Dati:** restano nella cartella dell'app e sono separati dal browser; si portano con Esporta/Importa backup dal Profilo.
- **Aggiornamenti:** su Windows (versione installata) in automatico e in silenzio; su Mac e nella versione portatile compare un avviso con il link alle Release.
- **Ricostruire:** `python3 src/build.py && cd desktop && npm ci && npm run dist` (i pacchetti finiscono in `desktop/dist/`).
- **Pubblicare una versione:** alzare `APP_VERSION`, ricompilare, fare il merge su `main` e creare il tag con lo stesso numero (`git tag v2.5.0 && git push origin v2.5.0`): il flusso `desktop.yml` costruisce e allega i file alla Release. Il tag deve coincidere con `APP_VERSION`.
