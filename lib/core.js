// Le Carte dei Personaggi di Harry Potter — logica API condivisa dalle
// funzioni serverless Vercel. Struttura modellata sulle altre app
// pubblicate (Any Card Name / Contact Force / My Lock): le rotte sono
// esposte dai file in /api e lo statico (index.html) e' servito
// direttamente da Vercel.
//
// Accesso con codice + nome del mago (niente email):
// - I codici sono creati e attivati dal proprietario nella schermata
//   madre dell'app e salvati su Neon (tabella hp_access). Entra SOLO un
//   codice che esiste in tabella, e' attivo e il cui nome del mago
//   coincide con quello scritto da chi entra.
// - Forma del codice: nome di un personaggio del mazzo + numero
//   (es. «Draco Malfoy 7»). Chi entra puo' scrivere la forma completa o
//   breve («Draco 7», «Malfoy 7», «7 Draco»): il server ricostruisce
//   l'etichetta completa dai 30 personaggi del mazzo (candidateLabels).
// - Proprietario: la sua riga in hp_access (is_owner = true, inserita
//   dal seed in hidden/): codice «Harry Potter 1711», mago «Mago
//   Pistacchio Magic». Nel database sta solo l'hash SHA-256 del codice
//   normalizzato (pass_hash); code_label resta leggibile perche' e'
//   l'etichetta mostrata nella schermata madre.
// - Sessione: token firmato HMAC (SESSION_SECRET), 180 giorni, rinnovato
//   a ogni /api/me; il client lo conserva in localStorage e lo invia
//   nell'header x-session (accettati anche Bearer, body.token, cookie
//   hp_session e query ?token=, come nel modello).
// Senza DATABASE_URL: /status segnala configured:false e gli endpoint
// di accesso/madre rispondono 503.
import crypto from "node:crypto";
import { neon } from "@neondatabase/serverless";

const SESSION_SECRET = process.env.SESSION_SECRET || "";
const DATABASE_URL = process.env.DATABASE_URL || "";
const SESSION_DAYS = 180;
const APP_VERSION = 1;

const sql = DATABASE_URL ? neon(DATABASE_URL) : null;

// I 30 personaggi del mazzo: servono a ricostruire il codice completo
// (nome completo + numero) anche quando chi entra scrive solo il primo
// nome o il cognome, es. «Draco 7» per «Draco Malfoy 7».
const CHARACTERS = [
  "Harry Potter", "Hermione Granger", "Ron Weasley", "Albus Silente",
  "Severus Piton", "Draco Malfoy", "Luna Lovegood", "Neville Paciock",
  "Ginny Weasley", "Rubeus Hagrid", "Sirius Black", "Remus Lupin",
  "Bellatrix Lestrange", "Lord Voldemort", "Minerva McGranitt",
  "Fred Weasley", "Molly Weasley", "Arthur Weasley", "Percy Weasley",
  "Dobby", "Cedric Diggory", "Cho Chang", "Dolores Umbridge",
  "Fleur Delacour", "Viktor Krum", "Gilderoy Allock", "Rita Skeeter",
  "Mirtilla Malcontenta", "Lily Potter", "Kingsley Shacklebolt"
];

const sha256 = (s) => crypto.createHash("sha256").update(String(s || "")).digest("hex");
// Normalizzazione unica per codici e nomi: minuscole, spazi compressi.
const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const codeHash = (label) => sha256(norm(label));

let tableReady = null;
function ensureTable() {
  if (!sql) return Promise.resolve();
  if (!tableReady) {
    tableReady = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS hp_access (
        code TEXT PRIMARY KEY,
        code_label TEXT NOT NULL,
        pass_hash TEXT NOT NULL,
        mago TEXT NOT NULL DEFAULT '',
        is_owner BOOLEAN NOT NULL DEFAULT false,
        active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    })().catch((e) => { tableReady = null; throw e; });
  }
  return tableReady;
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return body + "." + sig;
}
function tokenPayload(token) {
  try {
    const [body, sig] = String(token || "").split(".");
    if (!body || !sig || !SESSION_SECRET) return null;
    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
    const a = Buffer.from(sig), b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch { return null; }
}
function issueToken(owner, mago) {
  return signToken({ owner: !!owner, mago: mago || "", exp: Date.now() + SESSION_DAYS * 24 * 3600 * 1000 });
}
function cookieFor(token) {
  return "hp_session=" + token + "; Path=/; Max-Age=" + SESSION_DAYS * 24 * 3600 + "; HttpOnly; Secure; SameSite=Lax";
}
function tokenFromReq(req, body) {
  if (body && body.token) return body.token;
  const auth = String((req.headers && req.headers.authorization) || "");
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  // Trasporto usato dal client dell'app: header x-session.
  const xs = String((req.headers && req.headers["x-session"]) || "");
  if (xs) return xs.trim();
  const m = String((req.headers && req.headers.cookie) || "").match(/(?:^|;\s*)hp_session=([^;]+)/);
  if (m) return decodeURIComponent(m[1]);
  try {
    const u = new URL(req.url || "", "http://x");
    return u.searchParams.get("token") || "";
  } catch { return ""; }
}

// Difesa semplice contro i tentativi a raffica: max 12 controlli ogni
// 5 minuti per IP. Nota Vercel: la mappa vive nella singola istanza
// serverless, quindi la protezione e' piu' debole che su un server
// sempre acceso.
const attempts = new Map();
function throttled(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 5 * 60 * 1000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 12;
}

function send(res, code, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extra || {}));
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === "object") return resolve(req.body);
    if (typeof req.body === "string" && req.body) {
      try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); }
    }
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 20000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

async function requireOwner(req, res, body) {
  const payload = tokenPayload(tokenFromReq(req, body));
  if (!payload) { send(res, 401, { error: "sessione scaduta" }); return null; }
  if (!payload.owner) { send(res, 403, { error: "Solo proprietario" }); return null; }
  return payload;
}

// Dal codice scritto dall'utente ricava le etichette candidate:
// quella esatta e, se la parte di nome e' un nome/cognome di un
// personaggio, anche «Nome Completo N» per ogni personaggio compatibile.
function candidateLabels(rawCode) {
  const c = norm(rawCode);
  const labels = [c];
  let namePart = null, num = null;
  let m = c.match(/^(.+?)\s*(\d+)$/);
  if (m) { namePart = m[1].trim(); num = m[2]; }
  else { m = c.match(/^(\d+)\s*(.+)$/); if (m) { num = m[1]; namePart = m[2].trim(); } }
  if (namePart && num !== null) {
    CHARACTERS.forEach((full) => {
      const nf = norm(full);
      const parts = nf.split(" ");
      if (nf === namePart || parts.indexOf(namePart) !== -1) labels.push(nf + " " + num);
    });
  }
  return Array.from(new Set(labels));
}

// Gestisce una rotta API. `pathname` e' la rotta logica passata
// esplicitamente da ciascun file in /api.
export async function handleApi(req, res, pathname) {
  try {
    if (req.method === "GET" && pathname === "/api/version") {
      return send(res, 200, { v: APP_VERSION });
    }
    if (req.method === "GET" && pathname === "/status") {
      let owner = false;
      if (sql) {
        try {
          await ensureTable();
          const rows = await sql`SELECT code FROM hp_access WHERE is_owner = true LIMIT 1`;
          owner = rows.length > 0;
        } catch { owner = false; }
      }
      return send(res, 200, { configured: !!sql, owner });
    }
    // ---- Controllo accesso: entra solo un codice creato e attivo ----
    if (req.method === "POST" && pathname === "/api/access/check") {
      const ip = (req.headers["x-forwarded-for"] || (req.socket && req.socket.remoteAddress) || "").toString();
      if (throttled(ip)) return send(res, 429, { error: "Troppi tentativi: riprova tra qualche minuto." });
      const body = await readBody(req);
      const code = String(body.code || "");
      const mago = norm(body.mago);
      if (!code || !mago) return send(res, 400, { error: "Dati mancanti" });
      if (!sql || !SESSION_SECRET) return send(res, 503, { error: "servizio non pronto" });
      await ensureTable();
      const labels = candidateLabels(code);
      for (const label of labels) {
        const rows = await sql`SELECT * FROM hp_access WHERE pass_hash = ${codeHash(label)}`;
        if (!rows.length) continue;
        const row = rows[0];
        if (!row.active) return send(res, 403, { error: "Accesso non valido" });
        if (norm(row.mago) !== mago) return send(res, 403, { error: "Accesso non valido" });
        const token = issueToken(row.is_owner, row.mago);
        return send(res, 200, { token, owner: row.is_owner }, { "Set-Cookie": cookieFor(token) });
      }
      return send(res, 403, { error: "Accesso non valido" });
    }
    if ((req.method === "GET" || req.method === "POST") && pathname === "/api/me") {
      const body = req.method === "POST" ? await readBody(req) : {};
      const payload = tokenPayload(tokenFromReq(req, body));
      if (!payload) return send(res, 401, { error: "sessione scaduta" });
      // Rinnovo a ogni uso: token nuovo da 180 giorni.
      const token = issueToken(payload.owner, payload.mago);
      return send(res, 200, { token, owner: !!payload.owner }, { "Set-Cookie": cookieFor(token) });
    }
    if (req.method === "POST" && pathname === "/api/logout") {
      return send(res, 200, { ok: true }, { "Set-Cookie": "hp_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" });
    }
    // ---- Schermata madre: lista accessi (solo proprietario) ----
    if (req.method === "GET" && pathname === "/api/access/pairs") {
      const payload = await requireOwner(req, res, {});
      if (!payload) return;
      if (!sql) return send(res, 503, { error: "servizio non pronto" });
      await ensureTable();
      const rows = await sql`SELECT code, code_label, mago, active, created_at FROM hp_access WHERE is_owner = false ORDER BY created_at DESC`;
      return send(res, 200, { pairs: rows });
    }
    // ---- Schermata madre: crea un accesso (solo proprietario) ----
    if (req.method === "POST" && pathname === "/api/access/pairs") {
      const body = await readBody(req);
      const payload = await requireOwner(req, res, body);
      if (!payload) return;
      if (!sql) return send(res, 503, { error: "servizio non pronto" });
      await ensureTable();
      const charNorm = norm(body.character);
      const character = CHARACTERS.find((c) => norm(c) === charNorm);
      const num = String(body.number == null ? "" : body.number).trim();
      const mago = String(body.mago || "").trim();
      if (!character) return send(res, 400, { error: "Personaggio non valido" });
      if (!/^\d{1,6}$/.test(num)) return send(res, 400, { error: "Numero non valido" });
      if (!mago) return send(res, 400, { error: "Nome del mago mancante" });
      const label = character + " " + parseInt(num, 10);
      const code = norm(label);
      await sql`INSERT INTO hp_access (code, code_label, pass_hash, mago, is_owner, active)
                VALUES (${code}, ${label}, ${codeHash(label)}, ${mago}, false, true)
                ON CONFLICT (code) DO UPDATE SET code_label = EXCLUDED.code_label,
                  pass_hash = EXCLUDED.pass_hash, mago = EXCLUDED.mago, active = true`;
      return send(res, 200, { ok: true, code, code_label: label });
    }
    // ---- Schermata madre: attiva/disattiva (solo proprietario) ----
    if (req.method === "POST" && pathname === "/api/access/pairs/toggle") {
      const body = await readBody(req);
      const payload = await requireOwner(req, res, body);
      if (!payload) return;
      if (!sql) return send(res, 503, { error: "servizio non pronto" });
      await ensureTable();
      const rows = await sql`UPDATE hp_access SET active = NOT active
                             WHERE code = ${norm(body.code)} AND is_owner = false
                             RETURNING code, active`;
      if (!rows.length) return send(res, 404, { error: "Accesso non trovato" });
      return send(res, 200, { ok: true, code: rows[0].code, active: rows[0].active });
    }
    // ---- Schermata madre: elimina (solo proprietario) ----
    if (req.method === "POST" && pathname === "/api/access/pairs/delete") {
      const body = await readBody(req);
      const payload = await requireOwner(req, res, body);
      if (!payload) return;
      if (!sql) return send(res, 503, { error: "servizio non pronto" });
      await ensureTable();
      await sql`DELETE FROM hp_access WHERE code = ${norm(body.code)} AND is_owner = false`;
      return send(res, 200, { ok: true });
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  } catch (err) {
    return send(res, 500, { error: "errore interno" });
  }
}
