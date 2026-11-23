# Boxhand

Web-Oberfläche für [tsbox](https://github.com/rif223/tsbox), inspiriert von Dockhand. Eine einzelne Go-Binary mit
eingebautem Web-Frontend (React, Mantine, Vite), die mit dem tsbox-Daemon (`tsboxd`) spricht.

**Seiten:**

- **Dashboard:** Kennzahlen, Umgebungen mit CPU/RAM, was Aufmerksamkeit braucht, Speicher, letzte Aktivität und nächste Zeitpläne, Tag-Filter
- **Logs:** mehrere Boxen links auswählen, eine gemeinsame Live-Konsole rechts
- **Projekte:** Projekte mit ihren Boxen als Tabelle oder Karten, Status-Filter, Treiber, Live-CPU/RAM, Mehrfachauswahl, Log-Leiste; Fenster für eine Box (Übersicht, Logs, Webseiten, Limits, Ereignisse, Inspect) und ein Projekt (Dateien mit Code-Editor, Verlauf, `up`/`down`); „Skript starten“ für einzelne Dateien
- **Zeitpläne:** Boxen und Projekte per Cron
- **Aktivität:** Daemon-Events (Abstürze, OOM, Watchdog …) und Boxhand-Aktionen (wer hat was ausgelöst)
- **Speicher** (kv-Daten, nur lesend) und **SDKs**
- **Einstellungen:** Allgemein, Umgebungen, Benachrichtigungen, Benutzer, API-Tokens, Sicherheit, Über (`tsbox doctor`)
- **Benachrichtigungen:** Abstürze, OOM, Circuit Breaker, Quarantäne, Verstöße und fehlgeschlagene Zeitpläne an ntfy, Discord, Slack, Gotify oder einen Webhook (gleiche Meldungen höchstens einmal pro Minute)

Die Umgebung wählt man oben links; Suche mit Strg+K; Hell/Dunkel unten links, Englisch/Deutsch in den Einstellungen.

## Umgebungen

Jede Box wählt ihren Treiber selbst (`driver` pro Box in der `tsbox.json` oder beim Starten eines Skripts). Ein
tsbox-Daemon unter Linux kann so `gvisor`, `firecracker` und `dev` gleichzeitig betreiben. Eine Umgebung ist ein
Daemon, den Boxhand anspricht; unter **Einstellungen → Umgebungen** legt man mehrere an:

- **Von Boxhand verwaltet:** eigener User-Daemon mit eigenem State-Ordner, optional ohne Leerlauf-Ende.
- **Vorhandener Daemon:** feste Adresse, z. B. `unix:///run/tsbox/tsboxd.sock`.
- **Automatisch:** wie die tsbox-CLI.
- **Entfernt:** eine andere Boxhand im Netz, über HTTPS mit API-Token und Zertifikats-Fingerabdruck.

Jedes Projekt gehört zu einer Umgebung; `up`/`down` laufen dort. Oben in der Seitenleiste wählt man die angezeigte
Umgebung.

## Starten

```bash
boxhand                       # http://127.0.0.1:7878
```

| Flag / Umgebung | Bedeutung |
|---|---|
| `--listen` / `BOXHAND_LISTEN` | Adresse, Standard `127.0.0.1:7878` |
| `--host` / `TSBOX_HOST` | Daemon-Adresse (`unix:///run/tsbox/tsboxd.sock`, `npipe://…`); leer = wie die tsbox-CLI |
| `--tsbox` / `BOXHAND_TSBOX` | Pfad zur tsbox-CLI (für `up`/`down`, `doctor`, Daemon-Autostart) |
| `--data` / `BOXHAND_DATA` | Wo die Projektliste gespeichert wird |
| `--tls-cert`, `--tls-key` / `BOXHAND_TLS_CERT`, `BOXHAND_TLS_KEY` | HTTPS; auf Netzwerkadressen Pflicht, außer mit `--insecure-http` hinter einem TLS-Reverse-Proxy |
| `BOXHAND_PASSWORD` | Einmalige Übernahme: wird beim ersten Start zum Konto `admin` |

**Konten:** Beim ersten Öffnen legt man das erste Admin-Konto an, vorher bleibt Boxhand gesperrt. Im Netzwerk braucht
das zusätzlich den einmaligen Code aus dem Startlog. Rollen: Admin und Nur Lesen. Passwort verloren:
`boxhand user reset-password <name>`.

Plattformen: Linux (System-Daemon über `/run/tsbox/tsboxd.sock`, Gruppe `tsbox`, oder User-Daemon), macOS und
Windows (User-Daemon, Treiber `dev` ohne Isolation, Boxhand zeigt dann eine Warnung).

**Sicherheit:** Zugriff auf den tsbox-Socket entspricht Root- bzw. docker-group-Rechten. Boxhand lauscht daher
standardmäßig nur lokal, prüft bei Loopback den Host-Header (gegen DNS-Rebinding) und verlangt für ändernde
API-Aufrufe den Header `X-Boxhand: 1` (gegen CSRF). Für Fernzugriff HTTPS nutzen, direkt oder über einen
Reverse Proxy.

## Entwickeln

```bash
make build                    # web/ bauen und in die Binary einbetten
go run ./cmd/boxhand --dev    # nur API
cd web && npm run dev         # Vite auf :5173, leitet /api an :7878 weiter
```

Beispiele in `examples/`:

- **Projekte** (eine `tsbox.json` mit einer oder mehreren Boxen, starten mit Up; Treiber `dev`, damit sie überall
  laufen, unter Linux besser `gvisor` oder `firecracker` eintragen):
  - `demo`: eine Box mit Ticker-Skript (kv + log) und einem absichtlich abstürzenden Skript
  - `shop`: drei Boxen (`orders`, `mailer`, `reports`); `reports` führt zwei Skripte aus
  - `monitoring`: `heartbeat`, `checks` (zwei Skripte, Warnungen und Fehler im Log) und `migrate`, ein einmaliger Job, der danach „beendet“ ist
- **Einzelne Skripte ohne Projekt** in `examples/single/` (über „Skript starten“ bzw. `tsbox run`):
  `hello.ts`, `counter.ts` (kv), `clock.ts` (läuft dauerhaft), `crashy.ts` (stürzt ab, mit `on-failure:3` starten)
