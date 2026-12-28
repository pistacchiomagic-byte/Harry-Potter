# Harry Potter — Le Carte dei Personaggi — pubblicazione su Vercel

Pacchetto pronto, stesso modello di Any Card Name / Contact Force /
My Lock (Vercel + database Neon `pistacchio-apps`, verifica accessi
lato server).

- Repo GitHub: **Harry-Potter** (già esistente, account
  pistacchiomagic-byte) — aggiornare il contenuto con questo pacchetto.
- Progetto Vercel: import dal repo, nessun framework (statico + funzioni
  in /api).
- Variabili d'ambiente: `DATABASE_URL`, `SESSION_SECRET`.
- I passi completi, l'SQL della tabella e il seed della riga
  proprietario sono in `hidden/DEPLOY_ENV.md` (cartella da NON caricare
  su GitHub).

Struttura:
- `index.html` e `public/index.html`: l'app (copie identiche — su
  Vercel è la copia in `public/` a essere servita alla radice, come in
  Contact Force). Pagina autonoma: foto dei personaggi, icone e
  manifest incorporati come data URI, nessuna risorsa esterna a parte
  i font Google.
- `api/` + `lib/core.js`: controllo accesso (solo codici creati e
  attivi), sessione (180 giorni), schermata madre (elenco / creazione /
  attiva-disattiva / elimina accessi, solo proprietario), me, status,
  version.
- Tabella Neon dedicata: `hp_access` (creata anche da sola alla prima
  chiamata API; SQL e seed proprietario in `hidden/DEPLOY_ENV.md`).
