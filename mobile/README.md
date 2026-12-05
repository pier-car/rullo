# Rullo per Android

La stessa app web (`../index.html`) dentro un involucro [Capacitor](https://capacitorjs.com/), più un plugin nativo per le cose che il browser non può fare.

| Cosa | Dove |
|---|---|
| Bluetooth del rullo, cardio, cadenza | plugin `@capacitor-community/bluetooth-le` (MIT) + `native-shim.js`, che ricostruisce `navigator.bluetooth` |
| **Ponte verso l'orologio** (il telefono si presenta come sensore: Cycling Power `0x1818` e Cycling Speed and Cadence `0x1816`) | `android/app/src/main/java/com/rullo/app/RulloNativePlugin.java`, contatori in `SensorState.java` |
| Schermo acceso, salvataggio in Download, Condividi, stampa PDF, voce | `RulloNativePlugin.java` + `native-shim.js` (`navigator.wakeLock`, `navigator.share`, `window.print`, `speechSynthesis`) |
| Interfaccia (scheda «Orologio o ciclocomputer» nel Profilo) | `../src/app.js` (`androidSetup`, `window.rulloLive`), `../src/template.html` |

Il sito non cambia: `native-shim.js` viene inserito solo nella copia `www/index.html` fatta da `npm run web`, e fa qualcosa solo se la pagina gira nell'app.

## Costruire l'APK

Serve Node 22, Java 21 e l'Android SDK (piattaforma 35).

```sh
python3 ../src/build.py          # aggiorna ../index.html dai sorgenti
npm ci
npm test                         # prove del ponte JS con un telefono finto
npm run sync                     # copia l'app in www/ e nel progetto Android
cd android && ./gradlew testDebugUnitTest assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Su GitHub: Actions › **App Android** › Run workflow (con «pubblica» spuntato crea una release `android-<versione>` con l'APK).
L'APK è firmato con la chiave di debug, quindi due APK costruiti su macchine diverse non si aggiornano a vicenda: va disinstallato il vecchio. Per avere aggiornamenti senza disinstallare serve una chiave di firma fissa (da aggiungere ai segreti del repository).

## Prove

- `npm test`: `test/shim.test.js`, 13 prove del ponte JS (collegamento, notifiche, errori, file, voce, ponte orologio).
- `./gradlew testDebugUnitTest`: `SensorStateTest`, i pacchetti Bluetooth (cadenza e velocità si devono ricostruire dai contatori).
- `test/androidui.py`: apre il vero `www/index.html` con un telefono finto e controlla il Profilo, il ponte, i file e la voce (serve `npm run web` e un server su `www/`, porta 8766).

Non c'è nessuna prova su un telefono, un rullo o un orologio veri.

## Note di licenza

Il codice del ponte è scritto da zero sui profili Bluetooth standard (Cycling Power, Cycling Speed and Cadence, Fitness Machine). Non contiene codice di altre app.
