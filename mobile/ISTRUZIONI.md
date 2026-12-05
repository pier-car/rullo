# Rullo per Android: come si installa e si usa

Questa è la stessa app del sito, in un'app vera per il telefono Android. In più:

- si collega al rullo con il Bluetooth del telefono (non serve Chrome);
- può **mostrare il rullo all'orologio come sensore Bluetooth**, così l'orologio (per esempio COROS) registra potenza, cadenza e velocità;
- la voce usa la voce italiana di Android;
- i file (`.FIT`, backup, report) passano dal menu «Condividi» del telefono.

## Installare l'app

1. Dal telefono apri la pagina **Releases** del progetto su GitHub (`github.com/pier-car/rullo/releases`) e scarica il file `Rullo-…-android.apk` della versione più recente.
2. Aprilo. Android chiede di consentire l'installazione da questa fonte: tocca **Impostazioni** e attiva **Consenti da questa fonte**, poi torna indietro e tocca **Installa**.
3. Se Play Protect avvisa che l'app non è nota, scegli **Installa comunque**. È normale: l'app non passa dal Play Store.
4. Alla prima apertura consenti **Dispositivi nelle vicinanze** (Bluetooth): senza, il rullo non si collega.

Per aggiornare: scarica e apri il nuovo file `.apk`, senza disinstallare. Se Android dice che l'app è in conflitto con una già installata, disinstalla la vecchia e installa la nuova: i dati dell'app vecchia vanno persi, quindi **prima fai il backup** dal Profilo («Esporta backup»).

I dati dell'app Android sono separati da quelli del sito: per portarli qui, nel sito fai «Esporta backup», poi nell'app «Importa backup».

## Collegare il rullo e allenarsi

Come sul sito: tocca il pulsante del rullo, scegli il rullo dall'elenco, carica un allenamento e premi Avvia. Il telefono resta acceso durante l'allenamento.

## Far registrare l'allenamento all'orologio

Serve quando il rullo accetta una sola connessione Bluetooth (come il Van Rysel D100): il telefono resta collegato al rullo e si presenta all'orologio come un sensore.

1. Nel **Profilo** attiva **Mostra il rullo all'orologio come sensore Bluetooth**. La prima volta Android chiede un permesso: consenti.
2. Sull'orologio: avvia l'attività **Bici indoor**, ma prima apri il menu dei sensori e **aggiungi un sensore Bluetooth**: nell'elenco compare **Rullo**. Sceglilo come misuratore di potenza.
3. Quando l'orologio è collegato, la scheda nel Profilo dice «Orologio collegato». Premi Avvia sull'orologio, poi sul telefono.

Mentre il ponte è acceso il telefono si chiama «Rullo» per il Bluetooth; tornerà al nome di prima quando lo spegni.

**Importante:** l'orologio registra da solo il suo file. Quel file va caricato su COROS come sempre. Il file dell'app e quello dell'orologio sono due registrazioni diverse della stessa uscita: manda al coach una sola delle due.

## Cosa non è stato provato

Queste cose sono state costruite e provate con telefoni e rulli simulati, **non su un orologio COROS vero**:

- che COROS veda il sensore «Rullo» e lo accetti come misuratore di potenza;
- che cadenza e velocità arrivino con valori giusti sull'orologio;
- il collegamento al rullo vero dall'app Android (usa lo stesso Bluetooth nativo di molte altre app, ma non è stato provato con un Van Rysel D100 qui).

Se qualcosa non funziona, scrivi il modello di telefono e di orologio: sono i dati che servono per correggere.

## Limiti

- Solo Android 6 o più recente. Per iPhone resta Bluefy con il sito.
- Se il telefono va in blocco schermo il ponte può fermarsi: lascia lo schermo acceso (l'app lo fa da sola mentre ti alleni).
- Il Bluetooth del telefono deve essere acceso.
