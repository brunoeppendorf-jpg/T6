# SchoolSupply – Server für die Schulsachen-Börse

Kleiner selbst gehosteter Server für eine Schulsachen-Börse mehrerer Schulen.
Kein Cloud-Dienst, keine externen Abhängigkeiten zur Laufzeit (auch keine
Google Fonts oder CDNs) – alles läuft auf eurem eigenen Server.

Eine Schritt-für-Schritt-Anleitung für einen eigenen Server mit Domain,
**HTTPS über Caddy** und **täglichen Backups** steht in [HOSTING.md](HOSTING.md).
Für den Betrieb bei **Render** siehe [RENDER.md](RENDER.md).

## Was du brauchst

- Einen Server/Rechner mit **Node.js 18 oder neuer** (empfohlen: 22). Prüfen mit
  `node -v`. Falls nicht installiert: https://nodejs.org (LTS-Version).

## Installation und erster Start

```bash
npm ci --omit=dev
```

Beim **ersten Start** legt der Server das erste Admin-Konto an. Dafür
Nutzernamen, Anzeigenamen und ein Passwort mit mindestens 11 Zeichen angeben.
So landet das Passwort nicht in der Shell-Historie:

```bash
read -rsp 'Admin-Passwort: ' SCHOOLSUPPLY_ADMIN_SECRET; echo
ADMIN_USERNAME=dein-name ADMIN_NAME="Dein Name" \
  ADMIN_PASSWORD="$SCHOOLSUPPLY_ADMIN_SECRET" npm start
unset SCHOOLSUPPLY_ADMIN_SECRET
```

Danach genügt `npm start`. Die drei `ADMIN_*`-Variablen wirken nur, solange es
noch gar kein Admin-Konto gibt; bestehende Admins bleiben unverändert. Weitere
Admins legt ein Admin in der Verwaltung an.

Im Browser öffnen: `http://<Server-Adresse>:3000`

## Daten

Alles liegt im Datenverzeichnis (Standard `data/`, besser per `DATA_DIR` ein
dauerhaftes Verzeichnis wie `/var/lib/schoolsupply`):

- `state.json` – Schulen, Konten, Inserate, Nachrichten, Meldungen
- `uploads/` – Fotos der Inserate

Ältere Datenstände werden beim Start automatisch ergänzt (z. B. neue Felder für
Freischaltung, Spam-Limits oder Speicherfristen); dabei geht nichts verloren.
Das Verzeichnis ist für **einen** Serverprozess gedacht.

## So funktioniert die Anmeldung

1. Schule auswählen und das **Schulpasswort** eingeben.
2. Erst danach mit dem eigenen Konto anmelden oder ein neues Profil anlegen.
3. **Neue Konten muss ein Admin freischalten**, bevor sie sich anmelden können.

Bei der Registrierung werden nur **Vorname** (ein Wort) und **Klasse** abgefragt.
Andere Mitglieder sehen nur diese beiden Angaben, nie den Nutzernamen.
Nutzernamen dürfen nur `a–z`, Ziffern, Punkt, Bindestrich und Unterstrich
enthalten (3–30 Zeichen).

Eine Anmeldung gilt **7 Tage**. Sitzungen überstehen Neustarts und Deploys; in
`DATA_DIR/sessions.json` liegt dafür nur ein Hash jedes Tokens.

## Verwaltung für Admins

Auf der Startseite **Admin-Login**, danach oben **Verwaltung**:

- **Meldungen** bearbeiten: gemeldete Inserate löschen, Konten sperren, Meldungen
  als erledigt markieren.
- **Admins** anlegen und entfernen, eigenes Passwort ändern.
- **Schulen** anlegen und das Schulpasswort jeder Schule einzeln ändern.
- **Neue Konten freischalten** oder ablehnen.
- **Schülerkonten** suchen, Passwort zurücksetzen, sperren/entsperren, löschen.
- **Impressum & Datenschutz:** Angaben zum Betreiber, Hoster und zur Aufsichtsbehörde
  eintragen (siehe unten).

Admins gehören zu keiner Schule: Sie sehen alle Inserate, schreiben aber keine
Nachrichten und geben keine Inserate auf.

## Für Mitglieder

- Inserate mit bis zu 4 Fotos (werden im Browser verkleinert).
- Nachrichten nur an den Anbieter eines Inserats oder als Antwort an jemanden,
  der einem geschrieben hat – und nur innerhalb der eigenen Schule.
- **Melden** von Inseraten und Gesprächspartnern.
- **Konto löschen** unter „Mein Profil“ (mit Passwort). Dabei werden Inserate,
  Fotos und Nachrichten sofort gelöscht.

## Schutz und Grenzen

| Was | Grenze |
|---|---|
| Registrierungen | 5 pro Stunde und IP-Adresse |
| Falsche Anmeldeversuche | 20 pro 15 Minuten und IP-Adresse |
| Neue Inserate | 10 pro Tag und Konto |
| Aktive Inserate | 30 pro Konto |
| Nachrichten | 60 pro Stunde und Konto |
| Meldungen | 20 pro Tag und Konto |
| Fotos | 4 pro Inserat, je 2 MB; 40 MB pro Konto (`USER_IMAGE_LIMIT_MB`), 2 GB insgesamt (`IMAGE_STORAGE_LIMIT_MB`) |

- **Fotos** sind nur für angemeldete Mitglieder der Schule des Inserats (und für
  Admins) abrufbar. Dafür setzt der Login ein HttpOnly-Cookie, das nur für
  `/uploads` gilt.
- **Sicherheits-Header** über `helmet`, mit einer strikten
  Content-Security-Policy: Skripte, Styles, Schriften und Bilder kommen nur vom
  eigenen Server, Inline-Skripte sind verboten.
- **Passwörter** werden nur als bcrypt-Hash gespeichert und verlassen den Server nie.

## Impressum und Datenschutzerklärung

Beide Seiten sind ohne Anmeldung unter `/impressum` und `/datenschutz` erreichbar
und auf der Startseite und in der App verlinkt. Die Angaben zum Betreiber
(Name, Anschrift, E-Mail, optional Telefon, Vertretung, Datenschutzbeauftragte:r),
zum Hosting-Anbieter, zur zuständigen Aufsichtsbehörde und die Rechtsgrundlagen
trägt ein Admin unter **Verwaltung → Impressum & Datenschutz** ein. Solange
Pflichtangaben fehlen, zeigen beide Seiten einen deutlichen Hinweis.

Die Datenschutzerklärung beschreibt automatisch, was die App tatsächlich
verarbeitet – einschließlich der eingestellten Speicherfristen. Bei der
Registrierung muss bestätigt werden, dass die Datenschutzerklärung gelesen
wurde. **Die Texte sind eine Vorlage und keine Rechtsberatung:** Bitte vor dem
Start mit der Schulleitung bzw. dem oder der Datenschutzbeauftragten prüfen,
insbesondere die Rechtsgrundlagen und ob bei jüngeren Schüler:innen eine
Einwilligung der Erziehungsberechtigten nötig ist.

## Speicherfristen (automatisches Aufräumen)

Beim Start und danach alle 6 Stunden löscht der Server:

| Was | Nach | Variable |
|---|---|---|
| Inserate (mit Fotos) | 90 Tagen | `LISTING_RETENTION_DAYS` |
| Nachrichten | 180 Tagen | `MESSAGE_RETENTION_DAYS` |
| Konten ohne Anmeldung | 365 Tagen | `INACTIVE_ACCOUNT_DAYS` |
| Nie freigeschaltete Konten | 30 Tagen | `PENDING_ACCOUNT_DAYS` |
| Erledigte Meldungen | 90 Tagen | `RESOLVED_REPORT_DAYS` |

Außerdem werden Fotos entfernt, die zu keinem Inserat mehr gehören. Admin-Konten
werden nie automatisch gelöscht. Bei Konten von vor dieser Version zählt die
Inaktivität ab dem ersten Start der neuen Version.

## Alle Umgebungsvariablen

| Variable | Bedeutung |
|---|---|
| `PORT` | Port (Standard 3000) |
| `DATA_DIR` | Datenverzeichnis (Standard `./data`) |
| `TRUST_PROXY` | Anzahl der Reverse Proxys davor, z. B. `1` hinter Caddy (siehe unten) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_NAME` | erstes Admin-Konto (nur wenn es noch keinen Admin gibt) |
| `USER_IMAGE_LIMIT_MB`, `IMAGE_STORAGE_LIMIT_MB` | Bildspeicher-Grenzen |
| `LISTING_RETENTION_DAYS`, `MESSAGE_RETENTION_DAYS`, `INACTIVE_ACCOUNT_DAYS`, `PENDING_ACCOUNT_DAYS`, `RESOLVED_REPORT_DAYS` | Speicherfristen |

## Hinter einem Reverse Proxy betreiben

Läuft die App hinter Caddy, nginx oder einer Hosting-Plattform, `TRUST_PROXY=1`
setzen. Ohne diese Einstellung sieht der Server bei allen Anfragen nur die
Adresse des Proxys, und die Sperre gegen zu viele Anmeldeversuche trifft alle
Nutzer:innen gemeinsam. Läuft die App **ohne** Proxy direkt auf Port 3000,
`TRUST_PROXY` **nicht** setzen, sonst ließe sich die Sperre mit einer
vorgetäuschten Absenderadresse umgehen.

## Dauerhaft betreiben

Siehe [HOSTING.md](HOSTING.md): eigener Server, PM2, HTTPS mit Caddy,
Firewall, tägliche Backups und Updates.

Oder bei Render (ohne eigenen Server): siehe [RENDER.md](RENDER.md) und `render.yaml`.

## Wichtig zu wissen

- **HTTPS:** Von außen erreichbar nur mit HTTPS (z. B. Caddy, siehe HOSTING.md).
  Im reinen Schulnetz geht es zur Not auch ohne.
- **Einfache Speicherung:** Alle Daten liegen in einer JSON-Datei – für einige
  Schulen ausreichend, aber kein Ersatz für eine Datenbank bei sehr vielen
  gleichzeitigen Nutzer:innen.
- **Schrift:** Inter (SIL Open Font License, siehe `public/fonts/Inter-LICENSE.txt`).
- **Datenschutz-Check vor dem Live-Betrieb:** Hier werden Vornamen, Klassen,
  Nachrichten und Fotos von teils minderjährigen Schüler:innen verarbeitet. Vor
  dem echten Einsatz mit der Schulleitung bzw. dem oder der
  Datenschutzbeauftragten klären: Datenschutzerklärung, Impressum,
  Auftragsverarbeitungsvertrag mit dem Hoster und ob bei jüngeren
  Schüler:innen eine Einwilligung der Erziehungsberechtigten nötig ist.
