// SchoolSupply – Impressum und Datenschutzerklaerung
// Die Angaben zum Betreiber tragen Admins in der Verwaltung ein. Die
// Datenschutzerklaerung beschreibt, was diese App tatsaechlich verarbeitet,
// einschliesslich der eingestellten Speicherfristen.

// Feldname -> Bezeichnung, Hoechstlaenge, Pflichtfeld
const LEGAL_FIELDS = {
  operatorName: { label: 'Betreiber (Name oder Organisation)', max: 120, required: true },
  address: { label: 'Anschrift', max: 300, required: true, multiline: true },
  email: { label: 'E-Mail-Adresse', max: 120, required: true },
  phone: { label: 'Telefon (freiwillig)', max: 60 },
  representative: { label: 'Vertreten durch (z. B. Schulleitung, freiwillig)', max: 200 },
  contentResponsible: { label: 'Inhaltlich verantwortlich (freiwillig)', max: 200 },
  dpo: { label: 'Datenschutzbeauftragte:r – Name und Kontakt (freiwillig)', max: 300, multiline: true },
  hoster: { label: 'Hosting-Anbieter – Name und Anschrift', max: 300, required: true, multiline: true },
  authority: { label: 'Zuständige Datenschutz-Aufsichtsbehörde', max: 300, required: true, multiline: true },
  legalBasis: { label: 'Rechtsgrundlagen der Verarbeitung', max: 1500, required: true, multiline: true },
  extra: { label: 'Weitere Hinweise (freiwillig)', max: 2000, multiline: true },
};

const DEFAULT_LEGAL_BASIS =
  'Die Verarbeitung erfolgt zur Bereitstellung der Schulbörse für die Mitglieder der teilnehmenden ' +
  'Schulen (Art. 6 Abs. 1 lit. b DSGVO) sowie zum Schutz vor Missbrauch und zur Sicherheit des Dienstes ' +
  '(Art. 6 Abs. 1 lit. f DSGVO).';

function defaultLegal() {
  const legal = { updatedAt: null };
  for (const key of Object.keys(LEGAL_FIELDS)) legal[key] = '';
  legal.legalBasis = DEFAULT_LEGAL_BASIS;
  return legal;
}

// Prueft die Eingaben aus der Verwaltung. Liefert { legal } oder { error }.
function validateLegal(input) {
  if (!input || typeof input !== 'object') return { error: 'Ungültige Angaben.' };
  const legal = {};
  for (const [key, field] of Object.entries(LEGAL_FIELDS)) {
    const value = input[key] === undefined ? '' : input[key];
    if (typeof value !== 'string') return { error: `„${field.label}“ ist ungültig.` };
    const trimmed = value.trim().replace(/\r\n/g, '\n');
    if (trimmed.length > field.max) {
      return { error: `„${field.label}“ darf höchstens ${field.max} Zeichen lang sein.` };
    }
    if (!field.multiline && trimmed.includes('\n')) return { error: `„${field.label}“ muss einzeilig sein.` };
    legal[key] = trimmed;
  }
  if (legal.email && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(legal.email)) {
    return { error: 'Bitte eine gültige E-Mail-Adresse angeben.' };
  }
  return { legal };
}

function legalComplete(legal) {
  return Object.entries(LEGAL_FIELDS).every(([key, field]) => !field.required || Boolean(legal[key]));
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ESCAPES[ch]);
}

// Mehrzeilige Angaben: maskieren, dann Zeilenumbrueche als <br>.
function lines(value) {
  return esc(value).replace(/\n/g, '<br>');
}

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)} – SchoolSupply</title>
<link rel="stylesheet" href="/style.css">
</head>
<body class="legal-body">
<main class="legal-page">
  <a class="legal-back" href="/">← Zurück zu SchoolSupply</a>
  ${body}
  <p class="legal-links"><a href="/impressum">Impressum</a> · <a href="/datenschutz">Datenschutzerklärung</a></p>
</main>
</body>
</html>`;
}

function incompleteNotice(legal) {
  return legalComplete(legal) ? '' :
    '<p class="legal-warning">Diese Angaben sind noch nicht vollständig. Ein Admin muss sie unter ' +
    '„Verwaltung → Impressum &amp; Datenschutz“ ergänzen.</p>';
}

function contactBlock(legal) {
  return `<p>${esc(legal.operatorName) || '<em>Betreiber noch nicht angegeben</em>'}<br>
${lines(legal.address) || '<em>Anschrift noch nicht angegeben</em>'}</p>
<p>E-Mail: ${legal.email ? `<a href="mailto:${esc(legal.email)}">${esc(legal.email)}</a>` : '<em>noch nicht angegeben</em>'}
${legal.phone ? `<br>Telefon: ${esc(legal.phone)}` : ''}</p>`;
}

function renderImpressum(legal) {
  return page('Impressum', `
  <h1>Impressum</h1>
  ${incompleteNotice(legal)}
  <h2>Angaben gemäß § 5 DDG</h2>
  ${contactBlock(legal)}
  ${legal.representative ? `<h2>Vertreten durch</h2><p>${esc(legal.representative)}</p>` : ''}
  ${legal.contentResponsible ? `<h2>Inhaltlich verantwortlich</h2><p>${esc(legal.contentResponsible)}</p>` : ''}
  <h2>Inhalte der Mitglieder</h2>
  <p>Inserate und Nachrichten werden von den Mitgliedern der teilnehmenden Schulen selbst
  verfasst. Wer rechtswidrige Inhalte bemerkt, kann sie über „Melden“ in der App oder per
  E-Mail an die oben genannte Adresse mitteilen; sie werden nach Kenntnis zeitnah entfernt.</p>
  ${legal.extra ? `<h2>Weitere Hinweise</h2><p>${lines(legal.extra)}</p>` : ''}
`);
}

function daysText(value) {
  return value === 1 ? '1 Tag' : `${value} Tagen`;
}

// retention: Speicherfristen in Tagen (listings, messages, inactiveUsers, pendingUsers, reports)
function renderPrivacy(legal, retention) {
  const updated = legal.updatedAt
    ? new Date(legal.updatedAt).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : null;
  return page('Datenschutzerklärung', `
  <h1>Datenschutzerklärung</h1>
  ${incompleteNotice(legal)}
  <p>Diese Erklärung beschreibt, welche personenbezogenen Daten die Schulbörse SchoolSupply
  verarbeitet, wofür und wie lange.</p>

  <h2>1. Verantwortlich</h2>
  ${contactBlock(legal)}
  ${legal.dpo ? `<h2>2. Datenschutzbeauftragte:r</h2><p>${lines(legal.dpo)}</p>` : ''}

  <h2>${legal.dpo ? 3 : 2}. Welche Daten wir verarbeiten</h2>
  <ul>
    <li><strong>Konto:</strong> Vorname, Klasse, Nutzername, Schule, Passwort (nur als
      verschlüsselter Hash, nie im Klartext), Zeitpunkt der Registrierung, der Bestätigung
      dieser Datenschutzerklärung und der letzten Anmeldung, Freischaltungs- bzw. Sperrstatus.</li>
    <li><strong>Inserate:</strong> Titel, Beschreibung, Preis, Kategorie, Zustand, Jahrgang
      und hochgeladene Fotos.</li>
    <li><strong>Nachrichten</strong> zwischen Mitgliedern zu einem Inserat, einschließlich
      Gelesen-Status.</li>
    <li><strong>Meldungen:</strong> Grund, freiwillige Beschreibung und bei gemeldeten Personen
      die letzten bis zu fünf Nachrichten dieser Person an die meldende Person.</li>
    <li><strong>Schutz vor Missbrauch:</strong> Die IP-Adresse wird nur im Arbeitsspeicher und
      nur kurzzeitig (höchstens eine Stunde) verwendet, um zu viele Anmelde- und
      Registrierungsversuche zu begrenzen. Die Zeitpunkte eigener Inserate, Nachrichten und
      Meldungen werden gespeichert, um Spam zu begrenzen, und nach spätestens 30 Stunden
      gelöscht.</li>
  </ul>
  <p>Die App selbst führt keine Zugriffsprotokolle und erstellt keine Nutzungsprofile.</p>

  <h2>${legal.dpo ? 4 : 3}. Wofür</h2>
  <p>Ausschließlich um die Schulbörse bereitzustellen: Konten verwalten, Inserate anzeigen,
  Nachrichten zustellen, Missbrauch verhindern und Meldungen bearbeiten.</p>

  <h2>${legal.dpo ? 5 : 4}. Rechtsgrundlagen</h2>
  <p>${lines(legal.legalBasis)}</p>

  <h2>${legal.dpo ? 6 : 5}. Wer die Daten sieht</h2>
  <ul>
    <li>Andere Mitglieder <strong>derselben Schule</strong> sehen deine Inserate mit Fotos sowie
      deinen Vornamen und deine Klasse. Deinen Nutzernamen sehen sie nicht.</li>
    <li>Nachrichten sehen nur die beiden Beteiligten. Admins sehen Nachrichten nur, soweit sie
      Teil einer Meldung sind.</li>
    <li>Admins der Schulbörse sehen Konten (Vorname, Klasse, Nutzername, Schule, Status),
      alle Inserate und Meldungen, um den Dienst zu verwalten.</li>
    <li>Der Hosting-Anbieter betreibt den Server im Auftrag des Betreibers:<br>
      ${lines(legal.hoster) || '<em>noch nicht angegeben</em>'}</li>
  </ul>
  <p>Eine Weitergabe an andere Dritte findet nicht statt. Es werden keine Werbe-, Analyse- oder
  Tracking-Dienste, keine externen Schriftarten und keine Inhalte anderer Anbieter geladen.</p>

  <h2>${legal.dpo ? 7 : 6}. Cookies und Speicher im Browser</h2>
  <ul>
    <li>Nach der Anmeldung wird ein technisch notwendiges Cookie gesetzt, damit Fotos nur
      angemeldeten Mitgliedern der eigenen Schule angezeigt werden. Es enthält nur eine
      zufällige Sitzungskennung, ist für Skripte nicht lesbar und gilt höchstens 7 Tage bzw.
      bis zur Abmeldung.</li>
    <li>Im lokalen Speicher des Browsers wird der zuletzt verwendete Nutzername abgelegt, damit
      er bei der nächsten Anmeldung vorausgefüllt ist. Er verlässt das Gerät nicht und kann
      über die Browsereinstellungen gelöscht werden.</li>
  </ul>

  <h2>${legal.dpo ? 8 : 7}. Wie lange die Daten gespeichert werden</h2>
  <ul>
    <li>Inserate mit Fotos: bis zum Löschen, spätestens nach ${daysText(retention.listings)}.</li>
    <li>Nachrichten: bis beide Beteiligten die Unterhaltung löschen, spätestens nach
      ${daysText(retention.messages)}.</li>
    <li>Konten: bis zur Löschung durch dich oder einen Admin; Konten ohne Anmeldung werden nach
      ${daysText(retention.inactiveUsers)} gelöscht, nie freigeschaltete Konten nach
      ${daysText(retention.pendingUsers)}.</li>
    <li>Erledigte Meldungen: nach ${daysText(retention.reports)}.</li>
    <li>Anmeldungen (Sitzungen): höchstens 7 Tage.</li>
  </ul>
  <p>Beim Löschen eines Kontos werden alle Inserate mit Fotos und alle Nachrichten des Kontos
  sofort entfernt. Sicherungskopien (Backups) des Servers können Daten noch bis zu ihrer
  turnusmäßigen Löschung enthalten.</p>

  <h2>${legal.dpo ? 9 : 8}. Deine Rechte</h2>
  <p>Du hast das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17),
  Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch
  (Art. 21). Dein Konto kannst du jederzeit selbst unter „Mein Profil → Konto löschen“
  entfernen. Für alle anderen Anliegen genügt eine E-Mail an die oben genannte Adresse.</p>
  <p>Du kannst dich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren (Art. 77 DSGVO).
  Zuständig ist:<br>${lines(legal.authority) || '<em>noch nicht angegeben</em>'}</p>

  <h2>${legal.dpo ? 10 : 9}. Sicherheit</h2>
  <p>Passwörter werden nur als bcrypt-Hash gespeichert. Fotos und Inserate sind nur für
  angemeldete Mitglieder der jeweiligen Schule abrufbar. Die Verbindung sollte ausschließlich
  verschlüsselt (HTTPS) erfolgen.</p>

  ${legal.extra ? `<h2>Weitere Hinweise</h2><p>${lines(legal.extra)}</p>` : ''}
  ${updated ? `<p class="legal-updated">Stand: ${esc(updated)}</p>` : ''}
`);
}

module.exports = { LEGAL_FIELDS, defaultLegal, validateLegal, legalComplete, renderImpressum, renderPrivacy };
