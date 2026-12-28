# Le Carte dei Personaggi di Harry Potter — versione Vercel

Versione con controllo accessi sul server dell'app di Pistacchio, nella
forma Vercel delle sue altre app (Any Card Name / Contact Force /
My Lock): statico + funzioni serverless in `api/` + logica condivisa in
`lib/core.js`, database Neon condiviso `pistacchio-apps`. La pagina è la
stessa versione approvata (effetto, carte, pergamena, menù segreto
invariati): il controllo del codice avviene sul server e nel menù
segreto compare la schermata madre, visibile solo al proprietario.

## Struttura

- `index.html` e `public/index.html` — la pagina completa (~5 MB, foto
  dei personaggi incorporate come data URI, nessuna risorsa esterna a
  parte i font Google). Copie identiche: su Vercel viene servita la
  copia in `public/`.
- `api/` — funzioni serverless sottili che chiamano `handleApi` in
  `lib/core.js` con la rotta logica.
- `lib/core.js` — DB Neon, hash, sessioni HMAC (180 giorni),
  normalizzazione e ricostruzione dei codici personaggio+numero.
- `vercel.json` — header Cache-Control no-store su `/` e `/index.html`,
  rewrite `/status` → `/api/status`.
- `hidden/` — SOLO locale, da non pubblicare: `DEPLOY_ENV.md` (variabili,
  SQL, seed, passi di pubblicazione) e `seed.mjs`.

## Variabili d'ambiente richieste (Vercel)

- `DATABASE_URL` — connection string Neon (database condiviso delle
  altre app; la tabella di questa app è `hp_access`).
- `SESSION_SECRET` — segreto per firmare i token di sessione (HMAC,
  180 giorni).

Nessun hash proprietario in variabile: il proprietario è la riga
`is_owner` di `hp_access`, inserita dal seed in `hidden/DEPLOY_ENV.md`.

## Tabella `hp_access`

| Colonna | Note |
|---|---|
| `code` | PK — codice normalizzato (minuscolo, spazi compressi) |
| `code_label` | Etichetta leggibile, es. «Draco Malfoy 7», mostrata nella schermata madre |
| `pass_hash` | SHA-256 del codice normalizzato (mai il codice come password in chiaro) |
| `mago` | Nome del mago a cui l'accesso è destinato |
| `is_owner` | `true` solo per la riga del proprietario |
| `active` | Solo gli accessi attivi fanno entrare |
| `created_at` | Timestamp di creazione |

Riga proprietario (dal seed): codice «Harry Potter 1711»,
mago «Mago Pistacchio Magic», `is_owner = true`, `active = true`.

## Endpoint

- `POST /api/access/check` — body `{code, mago}`. Entra solo se il
  codice esiste in tabella, è attivo e il mago coincide. Il codice può
  essere scritto in forma completa («Draco Malfoy 7») o breve
  («Draco 7», «Malfoy 7», «7 Draco»): il server ricostruisce
  l'etichetta completa dai 30 personaggi del mazzo. Risponde
  `{token, owner}` con token firmato (180 giorni, anche come cookie
  HttpOnly `hp_session`); errori: 403 «Accesso non valido».
- `GET /api/access/pairs` — solo sessione proprietario (token in
  header `x-session`, oppure Bearer/cookie): lista degli accessi
  creati (etichetta, mago, attivo, data).
- `POST /api/access/pairs` — solo proprietario: crea/riattiva un
  accesso. Body `{character, number, mago}`; `character` deve essere
  uno dei 30 personaggi del mazzo, `number` un numero. L'etichetta è
  «Personaggio N».
- `POST /api/access/pairs/toggle` — solo proprietario: body `{code}`
  (etichetta o codice normalizzato); accende/spegne l'accesso.
- `POST /api/access/pairs/delete` — solo proprietario: body `{code}`;
  elimina l'accesso. La riga proprietario non è mai toccata da
  toggle/delete.
- `GET|POST /api/me` — sessione valida → token rinnovato (180 giorni)
  e `{owner}`.
- `POST /api/logout` — chiude la sessione (cookie cancellato).
- `GET /status` — `{configured, owner}`: owner è true se la riga
  proprietario esiste in tabella.
- `GET /api/version` — `{v: 1}`.

## Comportamento della pagina

- Schermata di accesso: pre-filtro di formato lato client (nome di
  personaggio + numero, come prima), poi controllo vero via
  `POST /api/access/check`. Se il codice non esiste o non è attivo,
  errore e pagina chiusa. Il token ricevuto è salvato in `localStorage`.
- Menù segreto: la sezione «Accessi — schermata madre» viene caricata
  solo se il server conferma la sessione proprietario
  (`GET /api/access/pairs`); con sessione ospite o senza sessione
  resta nascosta e non viene mai mostrata. Da lì il proprietario crea,
  attiva/disattiva ed elimina gli accessi. Il paragrafo «Accesso alla
  pagina» del menù segreto dice che il codice deve essere creato e
  attivato dal proprietario nella schermata madre e che entrano solo
  i codici attivi.

## Verifica eseguita (locale, 28 dicembre 2026)

Funzioni `api/` invocate in locale con un harness Node (req/res
simulati, DATABASE_URL reale, SESSION_SECRET di prova), stesse prove
della versione classica precedente:

- (a) Codice inventato «Draco 7» non attivato → **403 rifiutato**.
- (b) Creazione «Draco Malfoy 7» (mago «Mago Prova») dalla API madre
  con sessione proprietario → 200; check con «Draco 7» e con
  «Draco Malfoy 7» → **entra** (sessione ospite).
- (c) Disattivazione → check **403 rifiutato**; riattivazione → entra
  di nuovo; eliminazione riuscita.
- (d) Proprietario «Harry Potter 1711» + «Mago Pistacchio Magic» →
  entra come **owner**; con mago sbagliato → 403.
- (e) Protezione madre: elenco/creazione/toggle/delete con token
  ospite → **403**; la schermata madre resta riservata al proprietario.
- Stato finale del database: in `hp_access` resta **solo la riga
  proprietario**; tutte le righe di prova sono state rimosse.
