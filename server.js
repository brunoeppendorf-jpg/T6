// SchoolSupply – Server fuer die Schulsachen-Boerse
// Nutzer- und Schulpasswoerter werden ausschliesslich gehasht gespeichert (bcrypt).
// Passwort-Hashes verlassen den Server nie - der Client bekommt nur Name/Klasse/Nutzername/Schule.

const express = require('express');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const { defaultLegal, validateLegal, legalComplete, renderImpressum, renderPrivacy } = require('./legal');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
// Laeuft die App hinter einem Reverse Proxy (Caddy, nginx, Hosting-Plattform),
// gibt TRUST_PROXY an, wie vielen Proxys die Absenderadresse geglaubt wird.
// Nur so erkennt der Schutz gegen zu viele Anmeldeversuche die echte Adresse
// jeder Person, statt alle gemeinsam zu sperren.
if (process.env.TRUST_PROXY) {
  const hops = Number(process.env.TRUST_PROXY);
  if (!Number.isInteger(hops) || hops < 1 || hops > 10) {
    throw new Error('TRUST_PROXY muss die Anzahl der Proxys sein, z. B. TRUST_PROXY=1.');
  }
  app.set('trust proxy', hops);
}
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const DATA_FILE = path.join(DATA_DIR, 'state.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PORT = process.env.PORT || 3000;
const SALT_ROUNDS = 12;
const DEFAULT_SCHOOL = { id: 'sportschule-halle', name: 'Sportschule Halle' };
// Nutzernamen duerfen nur unbedenkliche Zeichen enthalten (kein HTML, keine Leerzeichen).
const USERNAME_PATTERN = /^[a-z0-9._-]{3,30}$/i;
// Datensparsamkeit: nur ein Vorname (ein Wort) und eine kurze Klassenangabe.
const FIRST_NAME_PATTERN = /^[\p{L}][\p{L}'-]{0,29}$/u;
const KLASSE_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ./-]{0,9}$/u;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// ---------- Spam-Limits ----------
const MAX_LISTINGS_PER_DAY = 10;
const MAX_ACTIVE_LISTINGS = 30;
const MAX_MESSAGES_PER_HOUR = 60;
const MAX_REPORTS_PER_DAY = 20;
// ---------- Speicherfristen (in Tagen, per Umgebungsvariable anpassbar) ----------
const RETENTION = {
  listings: days('LISTING_RETENTION_DAYS', 90),        // Inserate
  messages: days('MESSAGE_RETENTION_DAYS', 180),       // Nachrichten
  inactiveUsers: days('INACTIVE_ACCOUNT_DAYS', 365),   // Konten ohne Anmeldung
  pendingUsers: days('PENDING_ACCOUNT_DAYS', 30),      // nie freigeschaltete Konten
  reports: days('RESOLVED_REPORT_DAYS', 90),           // erledigte Meldungen
};
const CLEANUP_INTERVAL = 6 * 60 * 60 * 1000;

function days(name, fallback) {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
  if (!Number.isInteger(value) || value < 1) throw new Error(name + ' muss eine ganze Zahl von Tagen (mindestens 1) sein.');
  return value * 24 * 60 * 60 * 1000;
}
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
// Obergrenzen fuer den Bildspeicher (per Umgebungsvariable anpassbar).
const MAX_USER_IMAGE_BYTES = megabytes('USER_IMAGE_LIMIT_MB', 40);
const MAX_TOTAL_IMAGE_BYTES = megabytes('IMAGE_STORAGE_LIMIT_MB', 2048);

function megabytes(name, fallback) {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
  if (!Number.isFinite(value) || value <= 0) throw new Error(name + ' muss eine positive Zahl (Megabyte) sein.');
  return Math.floor(value * 1024 * 1024);
}
const IMAGE_TYPES = {
  'image/jpeg': { ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  'image/png': { ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
  'image/webp': { ext: 'webp', magic: [0x52, 0x49, 0x46, 0x46] },
};
const schoolTicketKey = crypto.randomBytes(32);
// Hoechstens 5 Registrierungen pro Stunde und IP-Adresse (auch erfolgreiche zaehlen).
const limitRegistrations = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  message: { error: 'Zu viele Registrierungen von diesem Gerät. Bitte in einer Stunde erneut versuchen.' },
});
const limitAccessAttempts = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  message: { error: 'Zu viele Anmeldeversuche. Bitte später erneut versuchen.' },
});

// Sicherheits-Header. Die Content-Security-Policy erlaubt nur Skripte, Styles,
// Schriften und Bilder vom eigenen Server; Inline-Skripte sind verboten.
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'"],
      // data: fuer das Lupen-Symbol im CSS und die Bildvorschau, blob: fuer
      // das Verkleinern von Fotos im Browser.
      imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      // Kein upgrade-insecure-requests: im Schulnetz laeuft die Seite oft ohne HTTPS.
    },
  },
  // Browser beachten HSTS nur bei HTTPS-Aufrufen; ohne includeSubDomains, damit
  // andere Subdomains der Schul-Domain nicht betroffen sind.
  strictTransportSecurity: { maxAge: 180 * 24 * 60 * 60, includeSubDomains: false },
}));
app.disable('x-powered-by');

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
// Inserate duerfen Bilder enthalten und brauchen deshalb ein groesseres Limit.
app.use('/api/listings', express.json({ limit: '12mb' }));
app.use(express.json({ limit: '2mb' }));
// Schriften aendern sich nie -> ein Jahr im Browser behalten. HTML, CSS und JS
// werden bei jedem Aufruf kurz geprueft (ETag), damit Updates sofort ankommen.
app.use('/fonts', express.static(path.join(__dirname, 'public', 'fonts'), { maxAge: '365d', immutable: true }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));

// Fuer Health-Checks von Render, Uptime-Monitoren o. Ae.: antwortet nur mit "ok".
app.get('/healthz', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.type('text/plain').send('ok');
});

// ---------- Impressum und Datenschutzerklaerung (ohne Anmeldung erreichbar) ----------
function retentionDays() {
  return Object.fromEntries(Object.entries(RETENTION).map(([key, ms]) => [key, Math.round(ms / DAY)]));
}

app.get('/impressum', (req, res) => {
  res.set('Cache-Control', 'no-cache').type('html').send(renderImpressum(readState().legal));
});

app.get('/datenschutz', (req, res) => {
  res.set('Cache-Control', 'no-cache').type('html').send(renderPrivacy(readState().legal, retentionDays()));
});

// Fuer den Hinweis auf der Startseite, ob die Angaben schon vollstaendig sind.
app.get('/api/legal-status', (req, res) => {
  res.json({ complete: legalComplete(readState().legal) });
});

// ---------- Sessions ----------
// Eine Anmeldung gilt hoechstens 7 Tage. Die Sitzungen werden in sessions.json
// gespeichert, damit ein Neustart oder Deploy nicht alle abmeldet. Gespeichert
// wird nur ein SHA-256-Hash des Tokens - wer die Datei liest, kann sich damit
// nicht anmelden.
const SESSION_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const SESSION_FILE = path.join(DATA_DIR, 'sessions.json');
const sessions = new Map(); // Token-Hash -> { username, expiresAt }

function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function loadSessions() {
  try {
    const stored = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf-8'));
    const now = Date.now();
    for (const [hash, session] of Object.entries(stored)) {
      if (/^[a-f0-9]{64}$/.test(hash) && session && typeof session.username === 'string' &&
          Number.isFinite(session.expiresAt) && session.expiresAt > now) {
        sessions.set(hash, { username: session.username, expiresAt: session.expiresAt });
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Gespeicherte Sitzungen nicht lesbar, alle müssen sich neu anmelden:', error.message);
  }
}

function saveSessions() {
  try {
    writeJsonFile(SESSION_FILE, Object.fromEntries(sessions));
  } catch (error) {
    // Kein Grund, die Anfrage scheitern zu lassen: die Sitzung gilt im Arbeitsspeicher weiter.
    console.error('Sitzungen konnten nicht gespeichert werden:', error.message);
  }
}

function sessionFor(token) {
  if (!token) return null;
  const hash = tokenHash(token);
  const session = sessions.get(hash);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(hash);
    saveSessions();
    return null;
  }
  return session;
}

function endSession(token) {
  if (token && sessions.delete(tokenHash(token))) saveSessions();
}

setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [hash, session] of sessions) {
    if (session.expiresAt <= now) { sessions.delete(hash); changed = true; }
  }
  if (changed) saveSessions();
}, 60 * 60 * 1000).unref();

function makeToken() {
  return crypto.randomBytes(32).toString('hex');
}

function requireAuth(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  const session = sessionFor(token);
  if (!session) {
    return res.status(401).json({ error: 'Nicht eingeloggt oder Sitzung abgelaufen. Bitte melde dich erneut an.' });
  }
  req.username = session.username;
  next();
}

function readState() {
  let raw;
  try {
    raw = fs.readFileSync(DATA_FILE, 'utf-8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    raw = '{"users":[],"listings":[],"messages":[]}';
  }

  const state = JSON.parse(raw);
  if (!Array.isArray(state?.users) || !Array.isArray(state.listings) ||
      (state.messages !== undefined && !Array.isArray(state.messages)) ||
      (state.schools !== undefined && !Array.isArray(state.schools)) ||
      (state.reports !== undefined && !Array.isArray(state.reports)) ||
      (state.legal !== undefined && (typeof state.legal !== 'object' || state.legal === null))) {
    throw new Error('Ungültige Datendatei: ' + DATA_FILE);
  }
  state.messages ??= [];
  state.reports ??= [];
  state.legal = { ...defaultLegal(), ...state.legal };
  // Umstieg von der Ein-Schul-Version: bisheriges Schulpasswort und alle
  // vorhandenen Konten und Inserate gehoeren zur Sportschule Halle.
  if (!state.schools) {
    state.schools = [{ ...DEFAULT_SCHOOL, passwordHash: state.schoolPasswordHash || null }];
    delete state.schoolPasswordHash;
  }
  let needsWrite = false;
  for (const user of state.users) {
    // Zufaellige, oeffentliche Kennung: andere sehen nie den Nutzernamen.
    if (!user.publicId) {
      user.publicId = newPublicId();
      needsWrite = true;
    }
    // Konten von vor der Freischaltungs-Pflicht gelten als freigeschaltet.
    user.status ??= 'active';
    // Fuer die Loeschfrist inaktiver Konten: aeltere Konten zaehlen ab jetzt.
    user.lastLoginAt ??= user.createdAt ?? Date.now();
    // Zeitpunkte der letzten Inserate/Nachrichten fuer die Spam-Limits. Sie
    // werden gespeichert, damit Loeschen oder ein Neustart die Limits nicht umgeht.
    user.activity ??= {};
    user.activity.listings ??= [];
    user.activity.messages ??= [];
    user.activity.reports ??= [];
    if (user.admin !== true && !user.school) user.school = DEFAULT_SCHOOL.id;
  }
  for (const listing of state.listings) {
    listing.school ??= DEFAULT_SCHOOL.id;
    listing.images ??= [];
  }
  // Neu vergebene Kennungen muessen sofort gespeichert werden, sonst bekaeme
  // dasselbe Konto beim naechsten Lesen eine andere.
  if (needsWrite) writeState(state);
  return state;
}

function newPublicId() {
  return 'u' + crypto.randomBytes(9).toString('hex');
}

// ---------- Datensparsamkeit ----------
// Anderen wird nur Vorname und Klasse gezeigt. Steht im Namensfeld mehr als ein
// Wort (aeltere Konten), wird nur das erste Wort angezeigt.
function displayName(user) {
  return String(user.name || '').trim().split(/\s+/)[0] || 'Unbekannt';
}

function contactOf(user) {
  return user ? `${displayName(user)}, ${user.klasse}` : 'Gelöschtes Konto';
}

function userByPublicId(state, publicId) {
  return typeof publicId === 'string' ? state.users.find(u => u.publicId === publicId) : undefined;
}

// Was andere ueber ein Inserat erfahren: kein Nutzername, nur Vorname und Klasse.
function listingView(listing, viewer, state) {
  const owner = state.users.find(u => u.username === listing.ownerUsername);
  const view = {
    id: listing.id,
    title: listing.title,
    category: listing.category,
    price: listing.price,
    condition: listing.condition,
    grade: listing.grade,
    emoji: listing.emoji,
    desc: listing.desc,
    images: listing.images,
    createdAt: listing.createdAt,
    contact: contactOf(owner),
    mine: listing.ownerUsername === viewer.username,
  };
  if (viewer.admin === true) {
    view.schoolName = state.schools.find(s => s.id === listing.school)?.name || '';
    view.ownerUsername = listing.ownerUsername;
  }
  return view;
}

function messageView(message, viewer, state) {
  const mine = message.from === viewer.username;
  const partner = state.users.find(u => u.username === (mine ? message.to : message.from));
  return {
    id: message.id,
    listingId: message.listingId,
    listingTitle: message.listingTitle,
    mine,
    partner: partner ? partner.publicId : null,
    partnerName: contactOf(partner),
    text: message.text,
    read: message.read === true,
    createdAt: message.createdAt,
  };
}

// Schreibt erst in eine Hilfsdatei und benennt sie dann um: so ist die Datei
// nach einem Absturz entweder alt oder neu, aber nie halb geschrieben.
function writeJsonFile(file, data) {
  const temporaryFile = file + '.tmp';
  const fd = fs.openSync(temporaryFile, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(data, null, 2), 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temporaryFile, file);
}

function writeState(state) {
  writeJsonFile(DATA_FILE, state);
}

function validNewPassword(password, minimum) {
  return typeof password === 'string' && password.trim().length >= minimum &&
    Buffer.byteLength(password, 'utf8') <= 72;
}

function publicUser(user, state) {
  const school = state.schools.find(s => s.id === user.school);
  return {
    username: user.username,
    name: user.name,
    klasse: user.klasse,
    admin: user.admin === true,
    school: user.school || null,
    schoolName: school ? school.name : null,
    status: user.status,
  };
}

function currentUser(req, state) {
  return state.users.find(u => u.username === req.username);
}

// ---------- Schulzugang ----------
// Ein Schul-Ticket bestaetigt fuer 30 Minuten, dass das Schulpasswort einer
// bestimmten Schule eingegeben wurde. Aendert der Admin das Passwort, werden
// alle offenen Tickets dieser Schule ungueltig.
function schoolSignature(schoolId, expires, passwordHash) {
  return crypto.createHmac('sha256', schoolTicketKey)
    .update(schoolId + '.' + expires + '.' + passwordHash)
    .digest();
}

function schoolFromTicket(ticket, state) {
  const match = typeof ticket === 'string' && /^([a-z0-9-]{1,60})\.(\d{13})\.([0-9a-f]{64})$/.exec(ticket);
  if (!match) return null;
  const [, schoolId, expires, signature] = match;
  const school = state.schools.find(s => s.id === schoolId);
  if (!school || !school.passwordHash || Number(expires) <= Date.now()) return null;
  const valid = crypto.timingSafeEqual(
    Buffer.from(signature, 'hex'), schoolSignature(schoolId, expires, school.passwordHash)
  );
  return valid ? school : null;
}

function schoolAccessRequired(res) {
  return res.status(403).json({
    code: 'SCHOOL_ACCESS_REQUIRED',
    error: 'Bitte bestätige zuerst das aktuelle Schulpasswort.',
  });
}

function requireAdmin(req, res, next) {
  const admin = readState().users.some(u => u.username === req.username && u.admin === true);
  if (!admin) return res.status(403).json({ error: 'Admin-Zugang erforderlich.' });
  next();
}

// Bilder werden per <img> geladen, das keinen Authorization-Header mitschickt.
// Deshalb steht dasselbe Sitzungs-Token zusaetzlich in einem HttpOnly-Cookie,
// das nur fuer /uploads gilt und von JavaScript nicht gelesen werden kann.
const IMAGE_COOKIE = 'ss_images';

function imageCookieOptions(req) {
  return { httpOnly: true, sameSite: 'strict', path: '/uploads', secure: req.secure };
}

function startSession(res, user, state) {
  const token = makeToken();
  const expiresAt = Date.now() + SESSION_LIFETIME;
  sessions.set(tokenHash(token), { username: user.username, expiresAt });
  saveSessions();
  res.cookie(IMAGE_COOKIE, token, { ...imageCookieOptions(res.req), maxAge: SESSION_LIFETIME });
  res.json({ user: publicUser(user, state), token, expiresAt });
}

function cookieValue(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

// Entfernt ein Konto mit allem, was dazugehoert: Inserate (mit Bildern),
// Nachrichten von und an das Konto und Meldungen ueber das Konto. Meldungen,
// die das Konto selbst geschickt hat, bleiben ohne Absender erhalten.
// Gibt die Bild-Adressen zurueck, die nach dem Speichern geloescht werden.
function removeAccount(state, username) {
  const images = state.listings.filter(l => l.ownerUsername === username).flatMap(l => l.images || []);
  const removedListings = new Set(state.listings.filter(l => l.ownerUsername === username).map(l => l.id));
  state.users = state.users.filter(u => u.username !== username);
  state.listings = state.listings.filter(l => l.ownerUsername !== username);
  state.messages = state.messages.filter(m => m.from !== username && m.to !== username);
  state.reports = state.reports.filter(r => r.reportedUsername !== username &&
    !(r.kind === 'listing' && removedListings.has(r.listingId)));
  for (const report of state.reports) {
    if (report.reporter === username) report.reporter = null;
  }
  endSessionsOf(username);
  return images;
}

function endSessionsOf(username) {
  let changed = false;
  for (const [hash, session] of sessions) {
    if (session.username === username) { sessions.delete(hash); changed = true; }
  }
  if (changed) saveSessions();
}

app.get('/api/schools', (req, res) => {
  const { schools } = readState();
  res.json({
    schools: schools
      .filter(s => s.passwordHash)
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de')),
  });
});

app.post('/api/school/access', limitAccessAttempts, async (req, res, next) => {
  const { school: schoolId, password } = req.body || {};
  if (typeof schoolId !== 'string' || !schoolId || typeof password !== 'string' || !password ||
      Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({ error: 'Bitte Schule und Schulpasswort angeben.' });
  }
  try {
    const school = readState().schools.find(s => s.id === schoolId);
    const passwordHash = school && school.passwordHash;
    if (!passwordHash || !await bcrypt.compare(password, passwordHash) ||
        readState().schools.find(s => s.id === schoolId)?.passwordHash !== passwordHash) {
      return res.status(403).json({ error: 'Das Schulpasswort ist falsch oder wurde noch nicht eingerichtet.' });
    }
    const expires = Date.now() + 30 * 60 * 1000;
    res.json({
      school: { id: school.id, name: school.name },
      ticket: school.id + '.' + expires + '.' + schoolSignature(school.id, expires, passwordHash).toString('hex'),
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/register', limitRegistrations, limitAccessAttempts, async (req, res, next) => {
  const { username, password, name, klasse, schoolTicket, privacyAccepted } = req.body || {};
  if (privacyAccepted !== true) {
    return res.status(400).json({ error: 'Bitte bestätige, dass du die Datenschutzerklärung gelesen hast.' });
  }
  if (![username, name, klasse].every(value => typeof value === 'string' && value === value.trim() && value.length && value.length <= 60)) {
    return res.status(400).json({ error: 'Bitte alle Felder ausfüllen (jeweils höchstens 60 Zeichen).' });
  }
  if (!FIRST_NAME_PATTERN.test(name)) {
    return res.status(400).json({ error: 'Bitte nur deinen Vornamen angeben (ein Wort, höchstens 30 Zeichen, z. B. „Anna-Lena“).' });
  }
  if (!KLASSE_PATTERN.test(klasse)) {
    return res.status(400).json({ error: 'Bitte nur deine Klasse angeben, z. B. „7b“ oder „10/2“ (höchstens 10 Zeichen).' });
  }
  if (!USERNAME_PATTERN.test(username)) {
    return res.status(400).json({ error: 'Der Nutzername darf nur a–z, Ziffern, Punkt, Bindestrich und Unterstrich enthalten (3–30 Zeichen).' });
  }
  if (!validNewPassword(password, 6)) {
    return res.status(400).json({ error: 'Das Passwort braucht mindestens 6 Zeichen und darf höchstens 72 UTF-8-Bytes lang sein.' });
  }
  try {
    let state = readState();
    if (!schoolFromTicket(schoolTicket, state)) return schoolAccessRequired(res);
    if (state.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
      return res.status(409).json({ error: 'Dieser Nutzername ist schon vergeben.' });
    }
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    state = readState();
    const school = schoolFromTicket(schoolTicket, state);
    if (!school) return schoolAccessRequired(res);
    if (state.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
      return res.status(409).json({ error: 'Dieser Nutzername ist schon vergeben.' });
    }
    // Neue Konten muessen erst von einem Admin freigeschaltet werden.
    const user = {
      username, passwordHash, name, klasse, school: school.id,
      publicId: newPublicId(), status: 'pending', createdAt: Date.now(), privacyAcceptedAt: Date.now(),
    };
    state.users.push(user);
    writeState(state);
    res.status(201).json({
      pending: true,
      message: 'Dein Konto wurde angelegt. Ein Admin muss es noch freischalten – danach kannst du dich anmelden.',
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/login', limitAccessAttempts, async (req, res, next) => {
  const { username, password, schoolTicket, admin } = req.body || {};
  const adminLogin = admin === true;
  if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Bitte Nutzername und Passwort angeben.' });
  }
  try {
    const state = readState();
    const school = adminLogin ? null : schoolFromTicket(schoolTicket, state);
    if (!adminLogin && !school) return schoolAccessRequired(res);
    const user = state.users.find(u => u.username === username && (u.admin === true) === adminLogin &&
      (adminLogin || u.school === school.id));
    if (!user || !await bcrypt.compare(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Nutzername oder Passwort ist falsch.' });
    }
    const latest = readState();
    if (!adminLogin && !schoolFromTicket(schoolTicket, latest)) return schoolAccessRequired(res);
    if (!latest.users.some(u => u.username === username && u.passwordHash === user.passwordHash)) {
      return res.status(401).json({ error: 'Bitte melde dich mit dem aktuellen Passwort an.' });
    }
    if (user.status === 'blocked') {
      return res.status(403).json({ error: 'Dieses Konto wurde von einem Admin gesperrt.' });
    }
    if (user.status === 'pending') {
      return res.status(403).json({ error: 'Dein Konto wurde noch nicht freigeschaltet. Bitte warte, bis ein Admin es freigibt.' });
    }
    const fresh = latest.users.find(u => u.username === username);
    fresh.lastLoginAt = Date.now();
    writeState(latest);
    startSession(res, fresh, latest);
  } catch (error) {
    next(error);
  }
});

// ---------- Admin ----------
function slugify(name) {
  return name.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'schule';
}

app.get('/api/admin/overview', requireAuth, requireAdmin, (req, res) => {
  const state = readState();
  res.json({
    schools: state.schools.map(s => ({
      id: s.id,
      name: s.name,
      hasPassword: Boolean(s.passwordHash),
      userCount: state.users.filter(u => u.school === s.id).length,
    })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
    users: state.users
      .filter(u => u.admin !== true)
      .map(u => publicUser(u, state))
      .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    admins: state.users
      .filter(u => u.admin === true)
      .map(u => ({ username: u.username, name: u.name, self: u.username === req.username }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    reports: state.reports
      .filter(r => r.status === 'open')
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(r => {
        const listing = state.listings.find(l => l.id === r.listingId);
        const reported = state.users.find(u => u.username === r.reportedUsername);
        const reporter = state.users.find(u => u.username === r.reporter);
        return {
          id: r.id,
          kind: r.kind,
          reason: r.reason,
          details: r.details,
          excerpt: r.excerpt || [],
          createdAt: r.createdAt,
          listingId: listing ? listing.id : null,
          listingTitle: listing ? listing.title : r.listingTitle,
          reported: reported ? publicUser(reported, state) : null,
          reporterName: reporter ? `${reporter.name}, ${reporter.klasse}` : 'gelöschtes Konto',
        };
      }),
  });
});

const REPORT_REASONS = ['Unangemessener Inhalt', 'Betrug oder Spam', 'Beleidigung oder Belästigung', 'Sonstiges'];

// Inserat oder Gespraechspartner melden. Gemeldet werden kann nur, was man
// selbst sehen darf: Inserate der eigenen Schule oder Personen, mit denen man
// zu einem Inserat schreibt.
app.post('/api/reports', requireAuth, (req, res) => {
  const { listingId, user: partner, reason, details } = req.body || {};
  if (!REPORT_REASONS.includes(reason)) {
    return res.status(400).json({ error: 'Bitte einen Grund für die Meldung auswählen.' });
  }
  if (details !== undefined && (typeof details !== 'string' || details.length > 500)) {
    return res.status(400).json({ error: 'Die Beschreibung darf höchstens 500 Zeichen lang sein.' });
  }
  const state = readState();
  const reporter = currentUser(req, state);
  if (!reporter) return res.status(401).json({ error: 'Nicht eingeloggt.' });
  const listing = state.listings.find(l => l.id === listingId);
  if (!listing || listing.school !== reporter.school) {
    return res.status(404).json({ error: 'Inserat nicht gefunden.' });
  }
  let kind;
  let reportedUsername;
  let excerpt = [];
  const partnerUser = partner === undefined ? undefined : userByPublicId(state, partner);
  if (partner !== undefined && !partnerUser) {
    return res.status(404).json({ error: 'Unterhaltung nicht gefunden.' });
  }
  if (partner === undefined) {
    if (listing.ownerUsername === reporter.username) {
      return res.status(400).json({ error: 'Du kannst dein eigenes Inserat nicht melden.' });
    }
    kind = 'listing';
    reportedUsername = listing.ownerUsername;
  } else {
    const conversation = conversationMessages(state, reporter.username, listing.id, partnerUser.username);
    if (!conversation.length) {
      return res.status(404).json({ error: 'Unterhaltung nicht gefunden.' });
    }
    kind = 'conversation';
    reportedUsername = partnerUser.username;
    // Der Admin sieht nur die letzten Nachrichten der gemeldeten Person an dich.
    excerpt = conversation.filter(m => m.from === partnerUser.username).slice(-5)
      .map(m => ({ text: m.text, createdAt: m.createdAt }));
  }
  if (state.reports.some(r => r.status === 'open' && r.reporter === reporter.username &&
      r.listingId === listing.id && r.reportedUsername === reportedUsername && r.kind === kind)) {
    return res.json({ ok: true, duplicate: true });
  }
  if (!recordActivity(reporter, 'reports', DAY, MAX_REPORTS_PER_DAY)) {
    return res.status(429).json({ error: 'Du hast heute schon sehr viele Meldungen geschickt. Bitte morgen erneut versuchen.' });
  }
  state.reports.push({
    id: 'r' + crypto.randomBytes(8).toString('hex'),
    kind,
    listingId: listing.id,
    listingTitle: listing.title,
    reportedUsername,
    reporter: reporter.username,
    reason,
    details: (details || '').trim(),
    excerpt,
    status: 'open',
    createdAt: Date.now(),
  });
  writeState(state);
  res.json({ ok: true });
});

app.post('/api/admin/reports/:id/resolve', requireAuth, requireAdmin, (req, res) => {
  const state = readState();
  const report = state.reports.find(r => r.id === req.params.id);
  if (!report) return res.status(404).json({ error: 'Meldung nicht gefunden.' });
  report.status = 'resolved';
  report.resolvedAt = Date.now();
  report.resolvedBy = req.username;
  writeState(state);
  res.json({ ok: true });
});

function setBlocked(req, res, blocked) {
  const state = readState();
  const user = state.users.find(u => u.username === req.params.username && u.admin !== true);
  if (!user) return res.status(404).json({ error: 'Nutzerkonto nicht gefunden.' });
  if (blocked && user.status === 'pending') {
    return res.status(409).json({ error: 'Dieses Konto ist noch nicht freigeschaltet. Lehne es stattdessen ab.' });
  }
  user.status = blocked ? 'blocked' : 'active';
  writeState(state);
  if (blocked) endSessionsOf(user.username);
  res.json({ ok: true });
}

app.post('/api/admin/users/:username/block', requireAuth, requireAdmin, (req, res) => setBlocked(req, res, true));
app.post('/api/admin/users/:username/unblock', requireAuth, requireAdmin, (req, res) => setBlocked(req, res, false));

app.post('/api/admin/schools', requireAuth, requireAdmin, async (req, res, next) => {
  const { name, password } = req.body || {};
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (!trimmed || trimmed.length > 80) {
    return res.status(400).json({ error: 'Bitte einen Schulnamen mit höchstens 80 Zeichen angeben.' });
  }
  if (!validNewPassword(password, 8)) {
    return res.status(400).json({ error: 'Das Schulpasswort braucht mindestens 8 Zeichen und darf höchstens 72 UTF-8-Bytes lang sein.' });
  }
  try {
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const state = readState();
    if (state.schools.some(s => s.name.toLowerCase() === trimmed.toLowerCase())) {
      return res.status(409).json({ error: 'Diese Schule gibt es schon.' });
    }
    const base = slugify(trimmed);
    let id = base;
    for (let n = 2; state.schools.some(s => s.id === id); n++) id = base + '-' + n;
    state.schools.push({ id, name: trimmed, passwordHash });
    writeState(state);
    res.json({ ok: true, school: { id, name: trimmed } });
  } catch (error) {
    next(error);
  }
});

app.put('/api/admin/schools/:id/password', requireAuth, requireAdmin, async (req, res, next) => {
  const { password } = req.body || {};
  if (!validNewPassword(password, 8)) {
    return res.status(400).json({ error: 'Das Schulpasswort braucht mindestens 8 Zeichen und darf höchstens 72 UTF-8-Bytes lang sein.' });
  }
  try {
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const state = readState();
    const school = state.schools.find(s => s.id === req.params.id);
    if (!school) return res.status(404).json({ error: 'Schule nicht gefunden.' });
    school.passwordHash = passwordHash;
    writeState(state);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------- Admin-Konten ----------
function adminInputProblem(state, username, name, password) {
  if (typeof username !== 'string' || !USERNAME_PATTERN.test(username)) {
    return 'Der Nutzername darf nur a–z, Ziffern, Punkt, Bindestrich und Unterstrich enthalten (3–30 Zeichen).';
  }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) {
    return 'Bitte einen Namen mit höchstens 60 Zeichen angeben.';
  }
  if (!validNewPassword(password, 11)) {
    return 'Das Admin-Passwort braucht mindestens 11 Zeichen und darf höchstens 72 UTF-8-Bytes lang sein.';
  }
  if (state.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
    return 'Dieser Nutzername ist schon vergeben.';
  }
  return null;
}

function newAdmin(username, name, passwordHash) {
  return {
    username, name: name.trim(), klasse: 'Administration', admin: true, status: 'active',
    publicId: newPublicId(), passwordHash, createdAt: Date.now(), lastLoginAt: Date.now(),
  };
}

app.get('/api/admin/legal', requireAuth, requireAdmin, (req, res) => {
  const { legal } = readState();
  res.json({ legal, complete: legalComplete(legal) });
});

app.put('/api/admin/legal', requireAuth, requireAdmin, (req, res) => {
  const result = validateLegal(req.body);
  if (result.error) return res.status(400).json({ error: result.error });
  const state = readState();
  state.legal = { ...result.legal, updatedAt: Date.now() };
  writeState(state);
  res.json({ ok: true, complete: legalComplete(state.legal) });
});

app.post('/api/admin/admins', requireAuth, requireAdmin, async (req, res, next) => {
  const { username, name, password } = req.body || {};
  try {
    const problem = adminInputProblem(readState(), username, name, password);
    if (problem) return res.status(400).json({ error: problem });
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const state = readState();
    const latestProblem = adminInputProblem(state, username, name, password);
    if (latestProblem) return res.status(409).json({ error: latestProblem });
    state.users.push(newAdmin(username, name, passwordHash));
    writeState(state);
    res.status(201).json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/admins/:username', requireAuth, requireAdmin, (req, res) => {
  const state = readState();
  if (req.params.username === req.username) {
    return res.status(400).json({ error: 'Du kannst dein eigenes Admin-Konto nicht entfernen.' });
  }
  if (!state.users.some(u => u.username === req.params.username && u.admin === true)) {
    return res.status(404).json({ error: 'Admin-Konto nicht gefunden.' });
  }
  state.users = state.users.filter(u => u.username !== req.params.username);
  for (const report of state.reports) {
    if (report.resolvedBy === req.params.username) report.resolvedBy = null;
  }
  writeState(state);
  endSessionsOf(req.params.username);
  res.json({ ok: true });
});

app.put('/api/admin/own-password', requireAuth, requireAdmin, async (req, res, next) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !validNewPassword(newPassword, 11)) {
    return res.status(400).json({ error: 'Bitte das aktuelle Passwort und ein neues mit mindestens 11 Zeichen angeben.' });
  }
  try {
    const admin = currentUser(req, readState());
    if (!await bcrypt.compare(currentPassword, admin.passwordHash)) {
      return res.status(403).json({ error: 'Das aktuelle Passwort ist falsch.' });
    }
    const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    const state = readState();
    const latest = state.users.find(u => u.username === req.username && u.admin === true);
    if (!latest) return res.status(404).json({ error: 'Admin-Konto nicht gefunden.' });
    latest.passwordHash = passwordHash;
    writeState(state);
    // Andere Sitzungen dieses Admins beenden, die aktuelle bleibt bestehen.
    const current = tokenHash((req.headers.authorization || '').slice(7));
    for (const [hash, session] of sessions) {
      if (session.username === req.username && hash !== current) sessions.delete(hash);
    }
    saveSessions();
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

function pendingUser(state, username) {
  return state.users.find(u => u.username === username && u.admin !== true && u.status === 'pending');
}

app.post('/api/admin/users/:username/approve', requireAuth, requireAdmin, (req, res) => {
  const state = readState();
  const user = pendingUser(state, req.params.username);
  if (!user) return res.status(404).json({ error: 'Kein wartendes Konto mit diesem Nutzernamen.' });
  user.status = 'active';
  writeState(state);
  res.json({ ok: true });
});

app.post('/api/admin/users/:username/reject', requireAuth, requireAdmin, (req, res) => {
  const state = readState();
  if (!pendingUser(state, req.params.username)) {
    return res.status(404).json({ error: 'Kein wartendes Konto mit diesem Nutzernamen.' });
  }
  state.users = state.users.filter(u => u.username !== req.params.username);
  writeState(state);
  res.json({ ok: true });
});

app.put('/api/admin/user-password', requireAuth, requireAdmin, async (req, res, next) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || !username || !validNewPassword(password, 8)) {
    return res.status(400).json({ error: 'Bitte Nutzername und ein neues Passwort mit mindestens 8 Zeichen und höchstens 72 UTF-8-Bytes angeben.' });
  }
  try {
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const state = readState();
    const user = state.users.find(u => u.username === username && u.admin !== true);
    if (!user) return res.status(404).json({ error: 'Nutzerkonto nicht gefunden.' });
    user.passwordHash = passwordHash;
    writeState(state);
    endSessionsOf(username);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---------- Konto loeschen ----------
app.delete('/api/account', requireAuth, async (req, res, next) => {
  const { password } = req.body || {};
  if (typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Bitte gib zur Bestätigung dein Passwort ein.' });
  }
  try {
    const user = currentUser(req, readState());
    if (!user) return res.status(401).json({ error: 'Nicht eingeloggt.' });
    if (user.admin === true) {
      return res.status(403).json({ error: 'Admin-Konten werden in der Verwaltung von einem anderen Admin entfernt.' });
    }
    if (!await bcrypt.compare(password, user.passwordHash)) {
      return res.status(403).json({ error: 'Das Passwort ist falsch.' });
    }
    const state = readState();
    if (!state.users.some(u => u.username === user.username)) return res.json({ ok: true });
    const images = removeAccount(state, user.username);
    writeState(state);
    deleteImages(images);
    res.clearCookie(IMAGE_COOKIE, imageCookieOptions(req));
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/users/:username', requireAuth, requireAdmin, (req, res) => {
  const state = readState();
  if (!state.users.some(u => u.username === req.params.username && u.admin !== true)) {
    return res.status(404).json({ error: 'Nutzerkonto nicht gefunden.' });
  }
  const images = removeAccount(state, req.params.username);
  writeState(state);
  deleteImages(images);
  res.json({ ok: true });
});

// ---------- Logout ----------
app.post('/api/logout', requireAuth, (req, res) => {
  const auth = req.headers.authorization || '';
  endSession(auth.slice(7));
  res.clearCookie(IMAGE_COOKIE, imageCookieOptions(req));
  res.json({ ok: true });
});

// ---------- Bilder ausliefern ----------
// Nur fuer angemeldete Mitglieder der Schule, zu der das Inserat gehoert (und
// fuer Admins). Allen anderen antwortet der Server mit 404, damit nicht einmal
// erkennbar ist, ob es das Bild gibt.
app.get('/uploads/:file', (req, res) => {
  res.set('Cache-Control', 'private, no-cache');
  res.set('X-Content-Type-Options', 'nosniff');
  const notFound = () => res.status(404).type('text/plain').send('Nicht gefunden.');
  const session = sessionFor(cookieValue(req, IMAGE_COOKIE));
  const file = imageFile(req.params.file);
  if (!session || !file || path.basename(file) !== req.params.file) return notFound();
  const state = readState();
  const viewer = state.users.find(u => u.username === session.username);
  const url = '/uploads/' + req.params.file;
  const listing = state.listings.find(l => (l.images || []).includes(url));
  if (!viewer || !listing) return notFound();
  const owner = state.users.find(u => u.username === listing.ownerUsername);
  const allowed = viewer.admin === true ||
    (viewer.status === 'active' && viewer.school === listing.school && owner?.status !== 'blocked');
  if (!allowed) return notFound();
  res.sendFile(file, { dotfiles: 'deny' }, error => {
    if (error && !res.headersSent) notFound();
  });
});

// Prueft ein Limit im gleitenden Zeitfenster und vermerkt die neue Aktion.
// Liefert false, wenn das Limit erreicht ist (dann wird nichts vermerkt).
function recordActivity(user, kind, windowMs, limit) {
  const since = Date.now() - windowMs;
  const recent = user.activity[kind].filter(time => time > since);
  if (recent.length >= limit) return false;
  recent.push(Date.now());
  user.activity[kind] = recent;
  return true;
}

function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

function imageFile(url) {
  const file = path.basename(String(url));
  return /^[0-9a-f]{32}\.(jpg|png|webp)$/.test(file) ? path.join(UPLOAD_DIR, file) : null;
}

function userImageBytes(state, username) {
  return state.listings.filter(l => l.ownerUsername === username)
    .flatMap(l => l.images || [])
    .reduce((sum, url) => sum + (imageFile(url) ? fileSize(imageFile(url)) : 0), 0);
}

function totalImageBytes() {
  try {
    return fs.readdirSync(UPLOAD_DIR).reduce((sum, file) => sum + fileSize(path.join(UPLOAD_DIR, file)), 0);
  } catch {
    return 0;
  }
}

// ---------- Bilder ----------
function decodeImages(images) {
  if (images === undefined) return [];
  if (!Array.isArray(images) || images.length > MAX_IMAGES) {
    throw Object.assign(new Error(`Höchstens ${MAX_IMAGES} Bilder pro Inserat.`), { status: 400, expose: true });
  }
  return images.map(dataUrl => {
    const match = typeof dataUrl === 'string' && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    const type = match && IMAGE_TYPES[match[1]];
    const bytes = match && Buffer.from(match[2], 'base64');
    if (!type || !bytes.length || bytes.length > MAX_IMAGE_BYTES ||
        !type.magic.every((value, index) => bytes[index] === value)) {
      throw Object.assign(new Error('Ein Bild ist ungültig oder größer als 2 MB.'), { status: 400, expose: true });
    }
    return { bytes, ext: type.ext };
  });
}

function saveImages(decoded) {
  try {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  fs.accessSync(DATA_DIR, fs.constants.W_OK);
} catch (error) {
  console.error(`\nDer Datenordner ${DATA_DIR} ist nicht beschreibbar (${error.code || error.message}).
Prüfe DATA_DIR. Bei Render: Ist unter „Disks“ eine Disk mit genau diesem Mount Path
angelegt? Ohne Disk DATA_DIR entfernen (dann gehen die Daten bei jedem Neustart verloren).\n`);
  process.exit(1);
}
loadSessions();
  return decoded.map(({ bytes, ext }) => {
    const file = crypto.randomBytes(16).toString('hex') + '.' + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, file), bytes, { mode: 0o600 });
    return '/uploads/' + file;
  });
}

function deleteImages(urls) {
  for (const url of urls || []) {
    const file = imageFile(url);
    if (file) fs.rm(file, { force: true }, () => {});
  }
}

// ---------- Inserate ----------
// Mitglieder sehen nur die Inserate ihrer eigenen Schule, der Admin sieht alle.
app.get('/api/listings', requireAuth, (req, res) => {
  const state = readState();
  const user = currentUser(req, state);
  if (!user) return res.status(401).json({ error: 'Nicht eingeloggt.' });
  const blocked = new Set(state.users.filter(u => u.status === 'blocked').map(u => u.username));
  const listings = user.admin === true ? state.listings
    : state.listings.filter(l => l.school === user.school && !blocked.has(l.ownerUsername));
  res.json({ listings: listings.map(l => listingView(l, user, state)) });
});

app.post('/api/listings', requireAuth, (req, res, next) => {
  const { title, category, price, condition, grade, emoji, desc, images } = req.body || {};
  if (!title || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'Titel fehlt.' });
  }
  const state = readState();
  const owner = currentUser(req, state);
  if (!owner) return res.status(401).json({ error: 'Nicht eingeloggt.' });
  if (owner.admin === true) {
    return res.status(403).json({ error: 'Das Admin-Konto gehört zu keiner Schule und kann keine Inserate aufgeben.' });
  }
  if (state.listings.filter(l => l.ownerUsername === owner.username).length >= MAX_ACTIVE_LISTINGS) {
    return res.status(429).json({ error: `Du hast schon ${MAX_ACTIVE_LISTINGS} aktive Inserate. Bitte lösche erst ein altes Inserat.` });
  }
  let decoded;
  try {
    decoded = decodeImages(images);
  } catch (error) {
    return next(error);
  }
  const newBytes = decoded.reduce((sum, image) => sum + image.bytes.length, 0);
  if (newBytes && userImageBytes(state, owner.username) + newBytes > MAX_USER_IMAGE_BYTES) {
    return res.status(413).json({ error: 'Dein Speicherplatz für Bilder ist voll. Bitte lösche alte Inserate mit Bildern.' });
  }
  if (newBytes && totalImageBytes() + newBytes > MAX_TOTAL_IMAGE_BYTES) {
    return res.status(507).json({ error: 'Der Bildspeicher des Servers ist voll. Bitte ohne Bilder inserieren oder einen Admin informieren.' });
  }
  if (!recordActivity(owner, 'listings', DAY, MAX_LISTINGS_PER_DAY)) {
    return res.status(429).json({ error: `Du kannst höchstens ${MAX_LISTINGS_PER_DAY} Inserate pro Tag aufgeben. Bitte morgen erneut versuchen.` });
  }
  const imageUrls = saveImages(decoded);
  const listing = {
    id: 'l' + crypto.randomBytes(8).toString('hex'),
    title: String(title).trim().slice(0, 200),
    category: String(category || 'sonstiges').slice(0, 40),
    price: Number.isFinite(Number(price)) ? Math.max(0, Number(price)) : 0,
    condition: String(condition || '').slice(0, 60),
    grade: String(grade || '').slice(0, 60),
    emoji: String(emoji || '📦').slice(0, 8),
    desc: String(desc || '').slice(0, 2000),
    images: imageUrls,
    school: owner.school,
    ownerUsername: owner.username,
    createdAt: Date.now(),
  };
  state.listings.push(listing);
  writeState(state);
  res.json({ listing: listingView(listing, owner, state) });
});

app.delete('/api/listings/:id', requireAuth, (req, res) => {
  const state = readState();
  const listing = state.listings.find(l => l.id === req.params.id);
  if (!listing) {
    return res.status(404).json({ error: 'Inserat nicht gefunden.' });
  }
  const user = currentUser(req, state);
  if (listing.ownerUsername !== req.username && user?.admin !== true) {
    return res.status(403).json({ error: 'Das ist nicht dein Inserat.' });
  }
  state.listings = state.listings.filter(l => l.id !== req.params.id);
  for (const report of state.reports) {
    if (report.listingId === listing.id && report.kind === 'listing' && report.status === 'open') {
      report.status = 'resolved';
      report.resolvedAt = Date.now();
      report.resolvedBy = req.username;
    }
  }
  writeState(state);
  deleteImages(listing.images);
  res.json({ ok: true });
});

// ---------- Nachrichten ----------
// Jede Nachricht haengt an einem Inserat. "read" gilt fuer den Empfaenger,
// "hiddenFor" listet die Nutzer, die die Unterhaltung bei sich geloescht haben.
function visibleMessages(state, username) {
  return state.messages.filter(m =>
    (m.from === username || m.to === username) && !(m.hiddenFor || []).includes(username));
}

function conversationMessages(state, username, listingId, other) {
  return state.messages.filter(m => m.listingId === listingId &&
    ((m.from === username && m.to === other) || (m.from === other && m.to === username)));
}

app.get('/api/messages', requireAuth, (req, res) => {
  const state = readState();
  const viewer = currentUser(req, state);
  if (!viewer) return res.status(401).json({ error: 'Nicht eingeloggt.' });
  res.json({ messages: visibleMessages(state, req.username).map(m => messageView(m, viewer, state)) });
});

app.post('/api/messages', requireAuth, (req, res) => {
  const { listingId, to, text } = req.body || {};
  if (!text || !String(text).trim()) {
    return res.status(400).json({ error: 'Nachricht ist leer.' });
  }
  const state = readState();
  const listing = state.listings.find(l => l.id === listingId);
  if (!listing) {
    return res.status(404).json({ error: 'Inserat nicht gefunden.' });
  }
  const fromUser = currentUser(req, state);
  if (!fromUser) return res.status(401).json({ error: 'Nicht eingeloggt.' });
  // Erlaubt sind nur zwei Wege: an den Besitzer des Inserats schreiben, oder
  // als Besitzer jemandem antworten, der zu diesem Inserat schon geschrieben hat.
  // "to" ist die oeffentliche Kennung des Gespraechspartners.
  const addressed = to === undefined || to === null ? undefined : userByPublicId(state, to)?.username;
  if (to !== undefined && to !== null && !addressed) {
    return res.status(404).json({ error: 'Empfänger nicht gefunden.' });
  }
  let recipientUsername;
  if (listing.ownerUsername !== fromUser.username) {
    if (addressed !== undefined && addressed !== listing.ownerUsername) {
      return res.status(403).json({ error: 'Du kannst zu diesem Inserat nur dem Anbieter schreiben.' });
    }
    recipientUsername = listing.ownerUsername;
  } else {
    if (!addressed || addressed === fromUser.username) {
      return res.status(400).json({ error: 'Du kannst dir nicht selbst schreiben.' });
    }
    const wroteFirst = state.messages.some(m => m.listingId === listing.id && m.from === addressed && m.to === fromUser.username);
    if (!wroteFirst) {
      return res.status(403).json({ error: 'Du kannst nur Personen antworten, die dir zu diesem Inserat geschrieben haben.' });
    }
    recipientUsername = addressed;
  }
  const toUser = state.users.find(u => u.username === recipientUsername);
  if (!toUser || toUser.status !== 'active') {
    return res.status(404).json({ error: 'Empfänger nicht gefunden.' });
  }
  // Nachrichten nur innerhalb der eigenen Schule. Das Admin-Konto gehoert zu
  // keiner Schule und schreibt deshalb keine Nachrichten.
  if (!fromUser.school || fromUser.school !== listing.school || toUser.school !== listing.school) {
    return res.status(403).json({ error: 'Nachrichten sind nur innerhalb der eigenen Schule möglich.' });
  }
  if (!recordActivity(fromUser, 'messages', HOUR, MAX_MESSAGES_PER_HOUR)) {
    return res.status(429).json({ error: `Du kannst höchstens ${MAX_MESSAGES_PER_HOUR} Nachrichten pro Stunde senden. Bitte warte etwas.` });
  }
  const message = {
    id: 'm' + crypto.randomBytes(8).toString('hex'),
    listingId: listing.id,
    listingTitle: listing.title,
    from: fromUser.username,
    to: toUser.username,
    text: String(text).trim().slice(0, 2000),
    read: false,
    createdAt: Date.now(),
  };
  state.messages.push(message);
  writeState(state);
  res.json({ message: messageView(message, fromUser, state) });
});

// "other" ist die oeffentliche Kennung des Gespraechspartners.
function conversationRequest(req, res, state) {
  const { listingId, other } = req.body || {};
  const partner = userByPublicId(state, other);
  if (typeof listingId !== 'string' || !partner) {
    res.status(404).json({ error: 'Unterhaltung nicht gefunden.' });
    return null;
  }
  return { listingId, other: partner.username };
}

app.post('/api/messages/read', requireAuth, (req, res) => {
  const state = readState();
  const convo = conversationRequest(req, res, state);
  if (!convo) return;
  let changed = false;
  for (const m of conversationMessages(state, req.username, convo.listingId, convo.other)) {
    if (m.to === req.username && m.read !== true) {
      m.read = true;
      changed = true;
    }
  }
  if (changed) writeState(state);
  res.json({ ok: true });
});

app.post('/api/messages/hide', requireAuth, (req, res) => {
  const state = readState();
  const convo = conversationRequest(req, res, state);
  if (!convo) return;
  for (const m of conversationMessages(state, req.username, convo.listingId, convo.other)) {
    m.hiddenFor = [...new Set([...(m.hiddenFor || []), req.username])];
    if (m.to === req.username) m.read = true;
  }
  // Haben beide Seiten die Unterhaltung geloescht, wird sie endgueltig entfernt.
  state.messages = state.messages.filter(m => !(m.hiddenFor || []).includes(m.from) || !(m.hiddenFor || []).includes(m.to));
  writeState(state);
  res.json({ ok: true });
});

app.use('/api', (error, req, res, next) => {
  if (!error.status || error.status >= 500) console.error(error);
  const message = error.expose ? error.message
    : error.type === 'entity.too.large' ? 'Die Bilder sind zusammen zu groß.'
    : 'Die Anfrage konnte nicht verarbeitet werden.';
  res.status(error.status || 500).json({ error: message });
});

try {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  fs.accessSync(DATA_DIR, fs.constants.W_OK);
} catch (error) {
  console.error(`\nDer Datenordner ${DATA_DIR} ist nicht beschreibbar (${error.code || error.message}).
Prüfe DATA_DIR. Bei Render: Ist unter „Disks“ eine Disk mit genau diesem Mount Path
angelegt? Ohne Disk DATA_DIR entfernen (dann gehen die Daten bei jedem Neustart verloren).\n`);
  process.exit(1);
}
loadSessions();
// Erstes Admin-Konto: wird nur angelegt, solange es noch keinen Admin gibt.
// Weitere Admins legt ein Admin danach in der Verwaltung an.
const initialState = readState();
if (!initialState.users.some(u => u.admin === true)) {
  const { ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) {
    console.warn('Es gibt noch kein Admin-Konto. Zum Anlegen ADMIN_USERNAME, ADMIN_PASSWORD und optional ADMIN_NAME setzen und neu starten.');
  } else {
    const problem = adminInputProblem(initialState, ADMIN_USERNAME, ADMIN_NAME || 'Admin', ADMIN_PASSWORD);
    if (problem) throw new Error('Erstes Admin-Konto: ' + problem);
    initialState.users.push(newAdmin(ADMIN_USERNAME, ADMIN_NAME || 'Admin', bcrypt.hashSync(ADMIN_PASSWORD, SALT_ROUNDS)));
  }
}
writeState(initialState);

// ---------- Aufraeumjob ----------
// Entfernt regelmaessig abgelaufene Inserate, alte Nachrichten, inaktive und
// nie freigeschaltete Konten, alte erledigte Meldungen und verwaiste Bilder.
function runCleanup() {
  try {
    const now = Date.now();
    const state = readState();
    const before = JSON.stringify(state);
    const images = [];
    for (const user of [...state.users]) {
      if (user.admin === true) continue;
      const expired = user.status === 'pending'
        ? now - (user.createdAt ?? user.lastLoginAt) > RETENTION.pendingUsers
        : now - user.lastLoginAt > RETENTION.inactiveUsers;
      if (expired) images.push(...removeAccount(state, user.username));
    }
    const oldListings = state.listings.filter(l => now - l.createdAt > RETENTION.listings);
    images.push(...oldListings.flatMap(l => l.images || []));
    const oldIds = new Set(oldListings.map(l => l.id));
    state.listings = state.listings.filter(l => !oldIds.has(l.id));
    state.messages = state.messages.filter(m => now - m.createdAt <= RETENTION.messages);
    state.reports = state.reports.filter(r => r.status === 'open' ||
      now - (r.resolvedAt ?? r.createdAt) <= RETENTION.reports);
    for (const user of state.users) {
      for (const kind of Object.keys(user.activity)) {
        user.activity[kind] = user.activity[kind].filter(time => now - time < DAY);
      }
    }
    if (JSON.stringify(state) !== before) writeState(state);
    deleteImages(images);
    // Bilder, die zu keinem Inserat (mehr) gehoeren, z. B. nach einem Absturz.
    const referenced = new Set(state.listings.flatMap(l => l.images || []).map(url => path.basename(String(url))));
    for (const file of fs.readdirSync(UPLOAD_DIR)) {
      const full = path.join(UPLOAD_DIR, file);
      if (!referenced.has(file) && now - fs.statSync(full).mtimeMs > HOUR) fs.rmSync(full, { force: true });
    }
  } catch (error) {
    console.error('Aufräumen fehlgeschlagen:', error);
  }
}
runCleanup();
setInterval(runCleanup, CLEANUP_INTERVAL).unref();

const server = app.listen(PORT, () => {
  console.log(`SchoolSupply läuft auf http://localhost:${PORT}`);
});

// Bei einem Deploy oder Neustart schickt die Plattform SIGTERM: laufende
// Anfragen noch zu Ende bearbeiten, dann beenden.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log(`${signal} erhalten, SchoolSupply wird beendet …`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10000).unref();
  });
}
