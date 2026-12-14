# SchoolSupply bei Render betreiben

Render baut die App direkt aus GitHub und liefert sie mit HTTPS aus. Die Datei
`render.yaml` im Repository enthält alle Einstellungen („Blueprint“).

> **Wichtig:** Render löscht bei jedem Neustart und jedem Deploy das Dateisystem.
> Die App speichert alles (Konten, Inserate, Nachrichten, Fotos) in `DATA_DIR`.
> Deshalb braucht sie eine **Persistent Disk** – und die gibt es nur auf einem
> bezahlten Plan (z. B. *Starter*). Der kostenlose Plan taugt nur zum Ausprobieren:
> Daten verschwinden, der Server schläft nach 15 Minuten ein und alle werden abgemeldet.

## Einrichten

1. Auf [render.com](https://render.com) mit GitHub anmelden und Render Zugriff auf
   das Repository geben.
2. **New → Blueprint** → Repository auswählen. Render liest `render.yaml` und legt an:
   - Web Service `schoolsupply` in **Frankfurt**, Plan *Starter*
   - Build `npm ci`, Start `npm start`, Health-Check `/healthz`
   - Disk `schoolsupply-data` (1 GB) unter `/var/data`
   - `DATA_DIR=/var/data`, `TRUST_PROXY=1`, `NODE_VERSION=22`
3. Render fragt nach `ADMIN_USERNAME`, `ADMIN_PASSWORD` und `ADMIN_NAME`.
   Langes, eigenes Passwort wählen. Diese Werte stehen **nicht** im Repository.
4. **Apply** – nach dem Build läuft die App unter `https://schoolsupply-….onrender.com`.
5. Als Admin anmelden, Schulen und Schulpasswörter anlegen und unter
   **Verwaltung → Impressum & Datenschutz** alle Angaben ausfüllen.
6. Im Render-Dashboard unter **Environment** die Variablen `ADMIN_USERNAME`,
   `ADMIN_PASSWORD` und `ADMIN_NAME` **löschen**. Sie werden ohnehin ignoriert,
   sobald ein Admin existiert, sollen aber nicht dauerhaft dort liegen.

Eigene Domain: im Service unter **Settings → Custom Domains** eintragen und den
DNS-Eintrag setzen, den Render anzeigt. Das Zertifikat erstellt Render selbst.

## Häufige Fehler

| Meldung im Log | Ursache | Lösung |
|---|---|---|
| `Unknown command: "ci—"` | Build Command falsch abgetippt; die Autokorrektur macht aus `--` einen langen Strich | Build Command auf `npm ci` setzen |
| `Der Datenordner /var/data ist nicht beschreibbar` bzw. `EACCES … mkdir '/var/data/uploads'` | `DATA_DIR=/var/data` gesetzt, aber keine Disk mit diesem Mount Path | Disk mit Mount Path `/var/data` anlegen (bezahlter Plan) – oder zum Testen `DATA_DIR` löschen |
| `Es gibt noch kein Admin-Konto` | `ADMIN_USERNAME`/`ADMIN_PASSWORD` fehlen | Beide setzen und neu deployen |

## Updates

`autoDeploy` ist eingeschaltet: Jede Änderung auf dem verbundenen Branch (`main`)
wird automatisch gebaut und ausgerollt. Mit einer Disk gibt es dabei eine kurze
Unterbrechung; Anmeldungen bleiben erhalten.

## Backups

Render erstellt von Disks regelmäßig Snapshots – Aufbewahrung und Wiederherstellung
im Dashboard unter der Disk prüfen. Zusätzlich ab und zu selbst sichern, z. B. über
**Shell** im Dashboard:

```bash
tar -czf /tmp/schoolsupply-backup.tar.gz -C /var/data .
```

und die Datei anschließend herunterladen (oder `state.json` regelmäßig kopieren).

## Datenschutz

- Render ist ein **US-Unternehmen**, auch wenn der Server in Frankfurt steht.
  Im Feld **Hosting-Anbieter** Name und Anschrift von Render angeben, dazu
  „Server in Frankfurt (EU)“.
- Render verarbeitet technisch bedingt Verbindungsdaten (z. B. IP-Adressen) in
  eigenen Protokollen. Die App selbst protokolliert nichts – das am besten ebenfalls
  im Feld Hosting-Anbieter erwähnen.
- Mit Render einen **Auftragsverarbeitungsvertrag (DPA)** abschließen und mit
  Schulleitung bzw. Datenschutzbeauftragter/m klären, ob ein US-Anbieter für
  Schülerdaten in Ordnung ist. Sonst: eigener Server nach [HOSTING.md](HOSTING.md).
