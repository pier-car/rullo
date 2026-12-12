# Invio automatico a CoachPeaking (via Strava)

Come funziona: quando lei salva un allenamento nell'app, l'app lo manda a Strava, e Strava lo gira a CoachPeaking. Lei non deve fare niente.

Serve una configurazione una tantum, in tre parti. Strava dà a ogni nuova app un solo utente (chi l'ha creata), quindi **l'app Strava va creata con l'account di lei, non con il tuo**.

## 1. Lei crea l'app su Strava (5 minuti, dal computer)

1. Accede a strava.com, poi apre https://www.strava.com/settings/api
2. Crea l'app con questi dati:
   - Nome: Rullo
   - Categoria: Training
   - Sito web: https://pier-car.github.io/rullo/
   - Descrizione: qualsiasi, ad es. "I miei allenamenti sul rullo"
   - Dominio di callback (Authorization Callback Domain): `pier-car.github.io` (solo il dominio, senza https://)
   - Icona: va bene `icon-512.png` della cartella dell'app
3. Nella pagina dell'app compaiono **ID cliente** e **Segreto cliente**. Te li manda in privato.

## 2. Tu crei il servizio su Cloudflare (gratis, 10 minuti)

1. Crea un account su cloudflare.com (gratuito).
2. Workers & Pages → Create → Create Worker. Nome: `rullo-strava`. Deploy.
3. Edit code: cancella tutto e incolla il contenuto di `strava-worker.js`. Deploy.
4. Settings → Variables and Secrets → aggiungi:
   - `STRAVA_CLIENT_ID` (tipo Text): l'ID cliente di lei
   - `STRAVA_CLIENT_SECRET` (tipo Secret): il segreto di lei
   - `ALLOWED_ORIGIN` (tipo Text): `https://pier-car.github.io`
5. Deploy di nuovo. In alto trovi l'indirizzo del servizio, tipo `https://rullo-strava.tuonome.workers.dev`.

## 3. Lei segue la guida nell'app (2 minuti)

Nell'app: **Profilo › Coach · invio automatico a CoachPeaking**. Ci sono tre passi, e ognuno si spunta da solo quando è fatto:

1. **Servizio di collegamento:** incolla l'indirizzo del servizio (quello del punto 2.5) e premi «Verifica e salva». L'app controlla che il servizio risponda e legge da lì l'ID dell'app Strava. Non serve modificare il codice. Se qualcosa non va, l'app dice cosa controllare, per esempio `ALLOWED_ORIGIN`.
2. **Collega il tuo Strava:** si apre Strava. Lei accede, lascia spuntato «Carica le tue attività» e preme Autorizza. Poi torna da sola sulla guida.
3. **Strava collegato a CoachPeaking:** su CoachPeaking va in Calendario › menu in alto a destra › Account › Connessioni › Strava. Poi spunta «Fatto».

Quando compare «Tutto pronto», ogni allenamento salvato parte da solo. Gli allenamenti degli ultimi 3 giorni non ancora inviati partono subito.

Il collegamento si fa dall'app nel browser (Chrome, Edge, o Bluefy su iPhone), all'indirizzo https://pier-car.github.io/rullo/. Ogni telefono o computer su cui si allena va collegato una volta, perché le impostazioni restano su quel dispositivo.

In alternativa si può scrivere il servizio direttamente nel codice, così vale per tutti senza il passo 1. In `src/app.js` va riempita la riga `const STRAVA = { workerUrl: '', clientId: '' };`.

## Se il servizio non è ancora pronto

Da «Manda al coach» c'è la strada a mano, guidata:
1. Salva il file.
2. Apri il caricamento di Strava e scegli il file.
3. Controlla su CoachPeaking.

## Cose da sapere

- Se nell'app COROS è attivo anche l'invio a Strava, le uscite registrate con l'orologio potrebbero arrivare due volte a CoachPeaking (da COROS e da Strava). Se succede, spegni l'invio COROS → Strava.
- Gli allenamenti compaiono sul profilo Strava di lei con la visibilità che ha già impostato in Strava.
- Se non c'è rete al momento del salvataggio, l'allenamento resta in coda e parte da solo appena torna la connessione. In Profilo vede cosa è in coda.
- Il servizio su Cloudflare non salva nulla: serve solo a tenere nascosto il segreto dell'app Strava. Risponde solo all'indirizzo scritto in `ALLOWED_ORIGIN`.
- Per scollegare: Profilo › Scollega Strava. Per revocare anche su Strava: Impostazioni › Le mie app.
- Strava permette un solo utente per ogni app creata. Un'amica che vuole l'invio automatico deve creare la sua app Strava e il suo servizio.
