# Projekt: ÖHTB Handkassen-System

Digitales System zur revisionssicheren Erfassung, Kontrolle und Verwaltung aller
Handkassen-Buchungen der ÖHTB Wohnen GmbH. Bezug: Lastenheft "Digitales
Handkassen-System", Version 1.0.

## Leitprinzipien (nicht verhandelbar)

- **Nur kostenfreie / Open-Source-Bibliotheken.** Keine kostenpflichtigen Dienste.
- **Alles lokal lauffähig.** Keine externen Cloud-Dienste. Die fertige Anwendung
  läuft vollständig auf einem ÖHTB-Server, offline.
- **Maximal schlank.** Wenige, bewährte Bausteine. Keine unnötigen Abstraktionen,
  keine spekulativen Features. Im Zweifel die einfachere Lösung.
- **Wartbar.** Verbreitete Standardtechnologien, klare Benennung auf Deutsch/Englisch
  gemischt wie im Code üblich (Domänenbegriffe deutsch: buchung, kostenstelle, konto).

## Tech-Stack

- Frontend: React + Vite + TypeScript + Tailwind CSS
- Backend: Node.js + Express + TypeScript
- Datenbank: PostgreSQL, Zugriff über Prisma ORM
- Auth: Suite-SSO – Anmeldung und Passwörter liegen zentral im Suite-Portal; das Tool
  prüft das gemeinsame JWT-Cookie (lib/suiteAuth.ts) und provisioniert Benutzer beim Login
- PDF: serverseitig (pdfkit)
- Betrieb: Docker + Docker Compose, ausschließlich über die OEHTB-Suite (Suite-Root)

### Betrieb / Start

- **Entwicklung:** `docker compose up -d` in diesem Ordner startet NUR die
  Entwicklungs-Datenbank (Container `handkassen-dev-db`, Daten in `postgres-data/`).
  Backend per `npm run dev` im backend-Ordner, Konfiguration aus `backend/.env`
  (Vorlage `backend/.env.example`). Login läuft auch lokal über das Suite-Portal.
- **Produktion:** NUR über die Suite im übergeordneten Ordner
  (`docker compose --profile produktion up -d --build` bzw. `SERVER - *.bat` dort).
  Es gibt keinen eigenständigen Handkassen-Betrieb mehr; die hiesige
  `docker-compose.yml` enthält bewusst keinen App-/Backup-Dienst und kein
  benanntes Volume, damit sie die Produktivdaten (`handkassen_db_data`) nie
  berühren kann.

## Domänenregeln (zentral, immer beachten)

- **Geldbeträge immer als Ganzzahl in Cent speichern und rechnen.** Niemals Float.
- Eine Rechnung = eine Buchung. Keine Sammelrechnungen.
- Eine Buchung kann mehrere Positionen haben (Split): jede Position hat
  Betrag (Cent, immer positiv), Steuersatz, Konto, Text und einen Typ
  (Ausgabe/Einnahme; null = Typ der Buchung). Positionen vom Typ der Buchung
  zählen plus, die des anderen Typs minus; das Ergebnis muss exakt dem
  Buchungsbetrag (= tatsächlich bezahlt) entsprechen. Beispiel Hofer:
  10 + 20 (Ausgabe) − 5 Pfand retour (Einnahme) = 25. Exporte geben je
  Position eine Zeile mit eigenem Typ/Buchungscode aus.
- Erlaubte Steuersätze kommen aus der Tabelle "steuersatz" (durch Admin pflegbar).
  buchungValidieren erhält die aktiven Sätze als Parameter. Standard/Fallback: 0, 10, 20.
  Ausländische/handgeschriebene Belege: 0.
- Trinkgeld -> Konto 76900 "Spenden & Trinkgelder" (0 %).
- Pfand retour wird als eigene Einnahme-Zeile erfasst.
- Das Buchungsformular erfasst jeden Beleg gleich (kein Schalter „Splitbuchung“):
  Kopf mit Tag, Typ und Gesamtbetrag laut Beleg, darunter die Buchungszeilen
  (Art, Konto, Betrag, Steuersatz, Beschreibung). Die erste Zeile übernimmt den
  Gesamtbetrag als Vorschlag; ein offener Rest wird als weitere Zeile
  vorgeschlagen. Die Buchungsbeschreibung ergibt sich aus den Zeilentexten.
- Buchungsnummer wird automatisch fortlaufend vergeben.
- Belegnummer wird automatisch fortlaufend vergeben und hängt an der Buchung
  (Spalte buchung.belegnummer); sie wird IMMER vergeben, auch ohne hinterlegtes Foto.
- Buchungsdatum = tagesaktuell; Belegdatum frei wählbar.
- Ersteller wird automatisch und unveränderbar hinterlegt.
- Erfasser:innen sind **je Kostenstelle separat freigeschaltet** (Tabelle
  benutzer_kostenstelle). Nutzer sehen nur Daten ihrer zugewiesenen Kostenstellen.
- Mehrere Firmen (Tabelle firma): Kostenstelle und Konto gehören zu genau einer
  Firma (Konto.nummer nur je Firma eindeutig, Kostenstelle.nummer global, weil
  sie in Belegnummer und Belegdateinamen steckt). Gebucht werden darf nur auf
  Konten der Firma der Kostenstelle. Sichtbarkeit einer Firma ergibt sich aus
  den freigeschalteten Kostenstellen; finanzen/admin sehen alle. Exporte
  (BMD, BMD-ZIP, CSV) verlangen ?firma=, optional ?kostenstelle= für den
  Export einer einzelnen Kostenstelle. Firmenwechsel einer Kostenstelle bzw.
  eines Kontos (nur Admin) auch mit Buchungen, aber nicht mehr nach der ersten
  Monatsfreigabe (gesperrte Buchungen bzw. freigegebener Abschluss).
- Monatsabschluss-Status: offen -> eingereicht -> geprüft -> freigegeben.
  Solange die Periode nicht freigegeben ist, werden Buchungen direkt bearbeitet
  (PUT /buchungen/:id; alte/neue Werte im audit_log, Nummern bleiben). Nach
  Freigabe ist die Periode gesperrt (weder Bearbeiten noch Löschen).
- Stornieren gibt es nicht mehr (Rückmeldung Testphase 2026-12): kein Endpunkt,
  kein Knopf. Die Spalte buchung.storniert bleibt für den Altbestand; solche
  Buchungen zählen nirgends zum Saldo.
- Kassensaldo je Kostenstelle, EINE Logik (lib/saldo.ts) für Kassabericht,
  Detailbericht, Zählliste und Soll des Monatsabschlusses: Anfangssaldo einer
  Periode = Endsaldo der vorherigen (Saldovortrag) = Startbestand der
  Kostenstelle (anfangssaldoCent) + alle Buchungen davor; Endsaldo =
  Anfangssaldo + Einnahmen − Ausgaben. Einnahmen/Ausgaben zählen je
  Buchungszeile mit ihrer Art (wie im Export). Der Kassenstand der
  Buchungsmaske (kostenstelle.saldoCent, bei jeder Buchung fortgeschrieben)
  muss dem Endsaldo über alle Buchungen entsprechen (Test
  saldo.integration.test.ts).
- Löschen (DELETE /buchungen/:id) nur in offener, nicht gesperrter Periode; die
  Belegnummer landet in `freie_belegnummer` und wird NUR von der nächsten neuen
  Buchung desselben Monats wiederverwendet (niedrigste zuerst), nie über die
  Monatsgrenze. Offene Lücken sind nur ein Hinweis (Buchungsliste, Abschluss,
  Export), keine Sperre. Nummernvergabe läuft unter pg_advisory_xact_lock.

## Revisionssicherheit

- Jede datenändernde Aktion schreibt einen Eintrag ins `audit_log`
  (wer, wann, Aktion, betroffener Datensatz, alte/neue Werte).
- Das audit_log wird nur angehängt, nie verändert oder gelöscht.
- Gelöschte Buchungen stehen vollständig (inkl. Positionen und Beleg) als
  alteWerte im audit_log (`buchung.geloescht`).

## Rollen

- erfasser: bucht, lädt Belege, macht Tages-/Monatsabschluss (nur eigene Kostenstellen)
- leitung: prüft und gibt Abschlüsse der zugeordneten Standorte frei
- finanzen: zentrale Endkontrolle, BMD-Export, organisationsweite Sicht
- admin: verwaltet Benutzer, Kostenstellen, Stammdaten

## Tests

- Buchungslogik (Split-Summe, Steuersätze, Saldoberechnung) mit Unit-Tests absichern.
- Tests vor jedem Commit ausführen lassen.

## Arbeitsweise

- Größere Änderungen vorher als kurzen Plan zeigen, dann umsetzen.
- Keine echten Personen-/Buchungsdaten in Beispielen; Seed-Daten sind fiktiv.
