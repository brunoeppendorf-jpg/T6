# SchoolSupply – Server für die Schulsachen-Börse

Kleiner selbst gehosteter Server für die Schulsachen-Börse. Kein Cloud-Dienst, keine
Abhängigkeit von Claude – läuft komplett auf eurem eigenen Server.

## Was du brauchst

- Einen Server/Rechner mit **Node.js** (Version 18 oder neuer). Prüfen mit:
  ```
  node -v
  ```
  Falls nicht installiert: https://nodejs.org (LTS-Version reicht).

## Installation

1. Diesen Ordner (`schoolsupply`) auf den Server kopieren.
2. Im Ordner ausführen:
   ```
   npm install
   ```
3. Server starten:
   ```
   npm start
   ```
4. Im Browser öffnen: `http://<Server-Adresse>:3000`

Konten, Inserate und Nachrichten werden standardmäßig in `data/state.json`
gespeichert. Nach einem Serverneustart können sich alle mit ihrem bestehenden
Konto erneut anmelden.

Wenn das Hosting bei einem Update oder Neustart das Dateisystem ersetzt, muss
`DATA_DIR` auf ein dauerhaftes, beschreibbares Verzeichnis zeigen, zum Beispiel:

```bash
DATA_DIR=/var/lib/schoolsupply npm start
```

Beim Umstieg den bisherigen Server stoppen und die vorhandene `data/state.json`
als `state.json` in das neue Verzeichnis kopieren, bevor der neue Server startet.
Das Verzeichnis ist für einen einzelnen Serverprozess vorgesehen.

## Schulzugang und Admin-Konto einrichten

Beim ersten Start mit dieser Version ein eigenes Admin-Passwort mit mindestens
11 Zeichen über die Umgebungsvariable `ADMIN_PASSWORD` setzen. In Bash lässt
es sich eingeben, ohne es in die Shell-Historie zu schreiben.

```bash
read -rsp 'Admin-Passwort: ' SCHOOLSUPPLY_ADMIN_SECRET
echo
ADMIN_PASSWORD="$SCHOOLSUPPLY_ADMIN_SECRET" npm start
unset SCHOOLSUPPLY_ADMIN_SECRET
```

Der Server legt einmalig das Admin-Konto **Bruno Eppendorf** mit dem Nutzernamen
`bruno-eppendorf` an. Ist dieser Nutzername schon belegt, beim ersten Start
zusätzlich `ADMIN_USERNAME` auf einen freien Nutzernamen setzen. Danach genügt
`npm start` mit demselben Datenverzeichnis. Bei einem Hosting-Anbieter kann das
Startpasswort über dessen Einstellungen für Umgebungsvariablen gesetzt und nach
der Einrichtung wieder entfernt werden.

Auf der Startseite **Admin-Login** öffnen und sich mit dem Admin-Konto anmelden.
Oben erscheint dann **Verwaltung**. Dort kann Bruno:

- **Schulen anlegen** (Name + Schulpasswort mit mindestens acht Zeichen). Eine
  Schule erscheint in der Schulauswahl der Anmeldung, sobald sie ein
  Schulpasswort hat.
- **Das Schulpasswort jeder Schule einzeln ändern.** Die Änderung gilt für
  künftige Anmeldungen und Registrierungen; bereits angemeldete Mitglieder
  bleiben angemeldet.
- **Schülerpasswörter zurücksetzen.** Die Konten lassen sich nach Schule filtern
  und durchsuchen. Das neue Passwort separat an die Person weitergeben;
  bestehende Sitzungen dieses Kontos werden beendet.
- Als Admin alle Inserate aller Schulen sehen und bei Bedarf löschen.

Mitglieder wählen bei der Anmeldung zuerst ihre Schule, geben das Schulpasswort
ein und melden sich erst danach mit ihrem persönlichen Konto an oder
registrieren sich. Jedes Konto gehört zu genau einer Schule und sieht nur die
Inserate dieser Schule.

Beim Update von der Ein-Schul-Version werden alle bestehenden Konten, Inserate
und das bisherige Schulpasswort automatisch der **Sportschule Halle** zugeordnet.

## Bilder und Nachrichten

- Zu jedem Inserat können bis zu vier Bilder hochgeladen werden. Der Browser
  verkleinert sie vorher; gespeichert werden sie unter `DATA_DIR/uploads` und
  beim Löschen des Inserats mit entfernt. Die Bilder sind über ihre zufällige
  Adresse ohne Anmeldung abrufbar – bitte keine Fotos von Personen hochladen.
- Bei einer neuen Nachricht erscheint eine Mitteilung, die per Klick direkt die
  Unterhaltung öffnet. Der Zähler oben zeigt nur ungelesene Nachrichten; beim
  Öffnen einer Unterhaltung gilt sie als gelesen.
- Unterhaltungen lassen sich löschen. Sie verschwinden nur beim eigenen Konto;
  haben beide Seiten gelöscht, wird die Unterhaltung vom Server entfernt.

## Dauerhaft laufen lassen

Node-Prozesse laufen nicht automatisch weiter, wenn du das Terminal schließt. Zwei
gängige Optionen:

**Mit PM2** (einfach, empfohlen für den Einstieg):
```
npm install -g pm2
pm2 start server.js --name schoolsupply
pm2 save
pm2 startup
```

**Mit systemd** (falls ihr einen Linux-Server verwaltet): eine kleine `.service`-Datei
einrichten, die `node server.js` im Hintergrund startet und bei einem Serverneustart
automatisch mitstartet. Sag Bescheid, falls du dabei Hilfe brauchst.

## Hinter einem Reverse Proxy betreiben

Läuft die App hinter einem Reverse Proxy (z. B. Caddy oder nginx auf demselben
Server) oder bei einer Hosting-Plattform wie Railway oder Render, muss
`TRUST_PROXY` gesetzt werden:

```bash
TRUST_PROXY=1 DATA_DIR=/var/lib/schoolsupply npm start
```

Die Zahl gibt an, wie viele Proxys vor der App stehen; bei einem einzelnen
Caddy oder nginx ist das `1`. Ohne diese Einstellung sieht der Server bei allen
Anfragen nur die Adresse des Proxys, und der Schutz gegen zu viele
Anmeldeversuche sperrt dann alle Nutzer:innen gemeinsam. Ohne Proxy (App direkt
über Port 3000 erreichbar) `TRUST_PROXY` nicht setzen, sonst könnte jemand eine
falsche Absenderadresse vortäuschen und die Sperre umgehen.

## Erreichbarkeit im Schulnetz / von außen

- **Nur im Schulnetz erreichbar:** reicht meist schon die interne IP-Adresse des
  Servers + Port 3000, z. B. `http://192.168.1.50:3000`.
- **Über eine echte Domain / von außen erreichbar:** dafür würde man normalerweise
  einen Reverse Proxy (z. B. nginx) davorsetzen, der Port 3000 nach außen z. B. als
  `https://schulsachen.eure-schule.de` bereitstellt. Das ist ein zusätzlicher
  Konfigurationsschritt auf dem Server – sag Bescheid, falls ihr das wollt, dann bauen
  wir das mit ein.

## Wichtig zu wissen

- **Passwörter werden gehasht gespeichert** (bcrypt, 12 Salt-Runden). Im Klartext
  landet ein Passwort nie in `data/state.json` – auch nicht kurzzeitig. Der
  Passwort-Hash verlässt den Server außerdem nie: die API liefert an den Browser
  immer nur Name, Klasse und Nutzername zurück.
- **Sitzungen** bleiben im Arbeitsspeicher. Nach einem Serverneustart meldet
  man sich erneut an. Der Browser merkt sich den zuletzt verwendeten Nutzernamen.
- **Keine Verschlüsselung/HTTPS von Haus aus.** Läuft die Seite nur im Schulnetz, ist
  das Restrisiko überschaubar. Soll sie von außen erreichbar sein, gehört unbedingt
  ein Reverse Proxy mit HTTPS (z. B. via Let's Encrypt) davor – sonst reisen auch
  gehashte Passwörter unverschlüsselt durchs Netz.
- **Einfache Speicherung.** Alle Daten liegen in einer einzelnen JSON-Datei – für eine
  Schule/Klasse ausreichend, aber kein Ersatz für eine echte Datenbank bei sehr vielen
  gleichzeitigen Nutzer:innen.
- **Datenschutz-Check vor dem Live-Betrieb:** Da hier Namen, Klassen und Passwörter von
  (teils minderjährigen) Schüler:innen verarbeitet werden, würde ich das vor dem
  echten Einsatz kurz mit der Schulleitung / dem oder der Datenschutzbeauftragten der
  Schule absprechen – insbesondere Informationspflichten (Datenschutzerklärung) und ob
  bei jüngeren Schüler:innen eine Einwilligung der Erziehungsberechtigten nötig ist.
  Das kann dieses Projekt technisch nicht für euch entscheiden.
