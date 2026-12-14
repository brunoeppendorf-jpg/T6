# SchoolSupply auf einem eigenen Server betreiben

Diese Anleitung bringt SchoolSupply auf einen kleinen eigenen Server (VPS) mit
eigener Domain, **HTTPS über Caddy** und **täglichen Backups**. Befehle der
Reihe nach ins Terminal kopieren. Rechne mit etwa einer Stunde.

## Was du brauchst

- Einen kleinen Cloud-Server (VPS) mit **Ubuntu 24.04**, am besten mit Standort
  in Deutschland (z. B. Hetzner Cloud oder netcup, kleinstes Paket reicht).
- Eine **Domain** bzw. Subdomain, z. B. `schoolsupply.deine-domain.de`.
- Ein Terminal (Mac: „Terminal“, Windows: „PowerShell“).

In allen Befehlen `DEINE-SERVER-IP`, `schoolsupply.deine-domain.de` und den
Benutzernamen `admin` durch deine eigenen Werte ersetzen.

---

## 1. Server mieten

1. Beim Anbieter einen Server mit **Ubuntu 24.04** erstellen.
2. Wird nach einem **SSH-Key** gefragt: auf deinem Rechner `ssh-keygen`
   ausführen (alles mit Enter bestätigen) und den Inhalt von
   `~/.ssh/id_ed25519.pub` beim Anbieter einfügen.
3. Die **IP-Adresse** des Servers notieren.

## 2. Domain auf den Server zeigen lassen

Beim Domain-Anbieter einen **A-Eintrag** anlegen:

| Typ | Name | Wert |
|---|---|---|
| A | `schoolsupply` | IP-Adresse des Servers |

Das kann einige Minuten bis Stunden dauern. Prüfen mit
`ping schoolsupply.deine-domain.de` – es muss die Server-IP erscheinen.

## 3. Server absichern

```bash
ssh root@DEINE-SERVER-IP
apt update && apt upgrade -y
adduser admin                      # Passwort festlegen, Rest mit Enter
usermod -aG sudo admin
rsync --archive --chown=admin:admin ~/.ssh /home/admin

# Firewall: nur SSH, HTTP und HTTPS. Port 3000 bleibt von außen zu.
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw enable                         # mit "y" bestätigen
exit
```

Ab jetzt so anmelden: `ssh admin@DEINE-SERVER-IP`

## 4. Node.js und SchoolSupply installieren

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs git
node -v                            # sollte v22.x zeigen

git clone https://github.com/brunoeppendorf-jpg/T6.git ~/schoolsupply
cd ~/schoolsupply
npm ci --omit=dev
```

Ist das Repository **privat**, fragt `git clone` nach Benutzername und
Passwort. Als Passwort ein Token verwenden: GitHub → Settings → Developer
settings → Personal access tokens → Fine-grained tokens, nur für dieses
Repository mit „Contents: Read-only“.

Datenverzeichnis anlegen (hier liegen alle Konten, Nachrichten und Fotos):

```bash
sudo mkdir -p /var/lib/schoolsupply
sudo chown admin:admin /var/lib/schoolsupply
chmod 700 /var/lib/schoolsupply
```

**Daten von einem alten Server übernehmen?** Vor dem ersten Start, auf dem alten
Rechner im Projektordner:

```bash
scp data/state.json admin@DEINE-SERVER-IP:/var/lib/schoolsupply/
scp -r data/uploads admin@DEINE-SERVER-IP:/var/lib/schoolsupply/   # falls vorhanden
```

## 5. Dauerhaft starten mit PM2

```bash
sudo npm install -g pm2
cd ~/schoolsupply
```

**Erster Start mit Admin-Konto.** Gibt es in übernommenen Daten schon einen
Admin, die drei `ADMIN_*`-Variablen weglassen.

```bash
read -rsp 'Admin-Passwort (mind. 11 Zeichen): ' PW; echo
ADMIN_USERNAME=dein-name ADMIN_NAME="Dein Name" ADMIN_PASSWORD="$PW" \
  TRUST_PROXY=1 DATA_DIR=/var/lib/schoolsupply PORT=3000 \
  pm2 start server.js --name schoolsupply
unset PW
pm2 logs schoolsupply --lines 20   # "SchoolSupply läuft auf ..." – mit Strg+C beenden
```

Jetzt **ohne** Passwort neu starten, damit es nicht in der PM2-Konfiguration
gespeichert bleibt:

```bash
pm2 delete schoolsupply
TRUST_PROXY=1 DATA_DIR=/var/lib/schoolsupply PORT=3000 pm2 start server.js --name schoolsupply
pm2 save
pm2 startup
```

`pm2 startup` gibt einen Befehl aus, der mit `sudo env PATH=...` beginnt. Diesen
Befehl **einmal kopieren und ausführen** – dann startet die App nach einem
Server-Neustart automatisch.

> `TRUST_PROXY=1` ist wichtig, weil Caddy vor der App steht. Ohne diese
> Einstellung würde die Sperre gegen zu viele Anmeldeversuche alle gemeinsam
> treffen.

## 6. HTTPS mit Caddy

Caddy holt das HTTPS-Zertifikat (Let's Encrypt) automatisch und erneuert es selbst.

```bash
sudo apt install -y caddy
sudo nano /etc/caddy/Caddyfile
```

Den gesamten Inhalt durch Folgendes ersetzen:

```
schoolsupply.deine-domain.de {
    encode zstd gzip
    reverse_proxy localhost:3000
}
```

Speichern mit `Strg+O`, Enter, `Strg+X`. Dann:

```bash
sudo systemctl reload caddy
```

**Fertig!** Öffne `https://schoolsupply.deine-domain.de`. Klappt HTTPS nicht
sofort, ist meist der DNS-Eintrag aus Schritt 2 noch nicht überall angekommen:
ein paar Minuten warten und `sudo systemctl reload caddy` wiederholen.
Fehlersuche: `sudo journalctl -u caddy --since "10 min ago"`.

## 7. In der App einrichten

1. Startseite → **Admin-Login** → mit deinem Admin-Konto anmelden.
2. **Verwaltung** → Schulen anlegen bzw. Schulpasswörter setzen.
3. Schulpasswörter an die Schulen weitergeben.
4. Unter **Impressum & Datenschutz** Betreiber, Anschrift, E-Mail, Hosting-Anbieter
   und Aufsichtsbehörde eintragen und speichern. Kontrolle: `/impressum` und
   `/datenschutz` zeigen keinen gelben Hinweis mehr.
5. Neue Konten unter **Neue Konten freischalten** bestätigen.

---

## Tägliche Backups

Alles Wichtige liegt in `/var/lib/schoolsupply`. Ein Backup jeden Tag um 3 Uhr,
das die letzten 14 Tage aufhebt:

```bash
mkdir -p ~/backups
chmod 700 ~/backups
crontab -e        # beim ersten Mal "nano" wählen
```

Ganz unten diese Zeile einfügen und speichern:

```
0 3 * * * tar czf /home/admin/backups/schoolsupply-$(date +\%F).tar.gz -C /var/lib schoolsupply && find /home/admin/backups -name 'schoolsupply-*.tar.gz' -mtime +14 -delete
```

Prüfen am nächsten Tag: `ls -lh ~/backups`

Diese Backups liegen auf demselben Server – fällt er aus, sind sie mit weg.
Deshalb zusätzlich:

- beim Anbieter die **automatischen Server-Backups** einschalten, und/oder
- regelmäßig ein Backup auf deinen eigenen Rechner holen:
  ```bash
  scp 'admin@DEINE-SERVER-IP:~/backups/schoolsupply-*.tar.gz' .
  ```

Die Backups enthalten personenbezogene Daten von Schüler:innen – sicher und
nicht länger als nötig aufbewahren.

### Backup zurückspielen

```bash
pm2 stop schoolsupply
sudo mv /var/lib/schoolsupply /var/lib/schoolsupply.alt
sudo tar xzf ~/backups/schoolsupply-JJJJ-MM-TT.tar.gz -C /var/lib
sudo chown -R admin:admin /var/lib/schoolsupply
pm2 start schoolsupply
```

Wenn alles läuft, `/var/lib/schoolsupply.alt` löschen.

---

## Updates einspielen

```bash
ssh admin@DEINE-SERVER-IP
cd ~/schoolsupply
git pull
npm ci --omit=dev
pm2 restart schoolsupply
```

Anmeldungen bleiben über Neustarts hinweg erhalten. Ab und zu auch das System
aktualisieren: `sudo apt update && sudo apt upgrade -y`

## Nützliche Befehle

| Was | Befehl |
|---|---|
| Läuft die App? | `pm2 status` |
| Meldungen / Fehler ansehen | `pm2 logs schoolsupply` |
| App neu starten | `pm2 restart schoolsupply` |
| Caddy-Fehler | `sudo journalctl -u caddy --since "10 min ago"` |
| Platz auf der Platte | `df -h` |

## Vor dem Start mit echten Schüler:innen

Mit der Schulleitung bzw. dem oder der Datenschutzbeauftragten klären:
**Impressum**, **Datenschutzerklärung**, ein **Auftragsverarbeitungsvertrag
(AVV)** mit dem Server-Anbieter (bei Hetzner und netcup im Kundenkonto) und ob
bei jüngeren Schüler:innen eine Einwilligung der Erziehungsberechtigten nötig ist.
