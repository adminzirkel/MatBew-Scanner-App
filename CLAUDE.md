# CLAUDE.md – Projektleitfaden

MatBew: Windows-Programm (Electron) zur Materialbewirtschaftung mit einmaligen QR-Codes,
gestaltbaren Etiketten, Ausgabe/Rücknahme per Scanner oder Webcam und druckbarer Materialausgabeliste.
Angelehnt an die Zutrittskontrolle (`adminzirkel/Zutrittskontrolle-`).

**Vorgabe des Nutzers: Die Daten liegen ausschließlich auf dem Rechner, auf dem MatBew installiert
ist.** Deshalb gibt es keinen Netzwerkdienst, keinen Server- oder Arbeitsplatz-Betrieb, keine
Cloud und keine Netzwerkordner für Sicherungen (`checkBackupFolder` in `server/backup.ts`).
Der Rechner dient ausschließlich MatBew. Deshalb dürfen bewusst alle Windows-Benutzer den
Datenordner ändern, und es gibt keine Beschränkung auf eine Windows-Gruppe. Wer was darf,
regeln die MatBew-Benutzerkonten.

## Grundregeln

- Oberfläche, Doku und Commit-Nachrichten auf **Deutsch**, Bezeichner im Code auf Englisch.
- **Änderungen immer als Pull Request nach `main`** (Wunsch des Nutzers): auf dem Arbeitszweig
  committen, Zweig pushen und einen Pull Request anlegen bzw. den offenen ergänzen. Nie direkt
  nach `main` pushen.
- Vor jedem Commit: `npm run check` (Typen, Tests, Build).
  Bei Änderungen an der Oberfläche zusätzlich `npm run build && npm run e2e`,
  an Programm oder Datenkern zusätzlich `xvfb-run -a npm run desktop:smoke`.
- Nur fiktive Testdaten.
- Keine Verbindungen ins Netz zur Laufzeit (CSP in `vite.config.ts`, Sperre in `desktop/main.ts`):
  keine CDNs, Webfonts oder Analytics. Im Programm wird kein Port geöffnet.
- Keine nativen Node-Module. SQLite kommt aus `node:sqlite` (in Electron eingebaut), der
  Programmteil wird mit esbuild gebündelt, im Paket gibt es keine `node_modules`.
- **Materialausgabeliste** nach Vordruck Bw-2522/V-02.04 (A4 quer, `src/components/IssueSheet.tsx`,
  Seitenaufteilung 19/21 Zeilen in `shared/issueSheet.ts`). Vorgabe des Nutzers: **keine Personen
  verwalten, keine Ausweise scannen**. Der Empfänger steht frei als Text je Zeile
  (`issue_lines.recipient`), frühere Empfänger sind nur Vorschläge (`GET /recipients`).
  Spalte „Versorgungsnummer“ = Seriennummer, sonst Versorgungsnummer (`sheetNumberFor`).
- **Kennung statt M-Nr** (Vorgabe des Nutzers): Angezeigt und auf Etiketten gedruckt wird
  `materialIdent()` (`shared/materialInfo.ts`): Seriennummer, sonst Versorgungsnummer. Die interne
  Materialnummer (`materials.number`) bleibt nur als Rückfall und für Exporte. Ist die Kennung nicht
  eindeutig (`Material.identShared`: ohne Seriennummer, Versorgungsnummer bei einem anderen Material
  ohne Seriennummer), steht die M-Nr dabei: `components/Ident.tsx` in Listen, `materialIdentFull()`
  auf dem Etikett (`{kennung}`). Das Materialformular warnt vorher. Einzelstücke haben die
  Einheit „EA“, ein **Satz** ist ein Einzelstück mit Einheit „SE“ (`singleUnit`, `kindLabel`; Import
  erkennt „Satz“/„SE“). Kein Kaufdatum/Preis (Spalten `purchase_date`, `price`, `inspection_due`
  bleiben in der Datenbank, werden aber nicht mehr verwendet).

## Befehle

```bash
npm run dev:server      # Datenserver für Entwicklung im Browser (Port 47801, .devdata/)
npm run dev             # Vite (Proxy /api → 47801)
npm run desktop         # Build + Electron
npm run check           # typecheck + vitest + build
npm run e2e             # Browser-Oberflächentest (Playwright/Chromium), Fotos in .e2e/
npm run desktop:smoke   # Electron-Programmtest; MATBEW_DESKTOP_EXE=<exe> für gepacktes Programm
npm run desktop:build   # Windows-Installer (nur in GitHub Actions, windows-latest)
npm run icons           # desktop/icon.png aus public/favicon.svg
```

## Aufbau

- `shared/`: Typen, Rollen, QR-Code-Format, Etiketten-Layout, CSV. Wird von Server und Oberfläche
  gemeinsam genutzt. `recurrence.ts`: Wiederholungen (`RepeatRule`, `occurrences`, `describeRepeat`),
  alle Tage als „JJJJ-MM-TT“ in UTC gerechnet. `holidays.ts`: Feiertage je Bundesland (Osterformel,
  ohne Internet), Einstellung `holidayRegion` (Vorgabe `DE` = bundesweit).
- `server/`: Datenkern, läuft im Electron-Hauptprozess (Aufruf nur über IPC).
  - `core.ts`: Datenordner, Datenbank öffnen und migrieren, Sicherungen und Zeitplan,
    Änderungsstand (`revision`, für „Sicherung beim Beenden“).
  - `core.issues()`: Hinweise zu Datensicherung und Datenschutz (`GET /status`, Startseite und
    Kopfleiste). Dazu gehören überfällige Sicherungen, eine fehlende externe Festplatte,
    wenig Platz und BitLocker aus. Den BitLocker-Status liefert `desktop/main.ts` über PowerShell
    (`driveEncryption`).
  - Ein zweiter Speicherort ist nur mit Sicherungspasswort erlaubt. Ist er wieder erreichbar,
    holt `backupIfDue` die Sicherung nach.
  - `db.ts`: Schema als `MIGRATIONS`-Liste. Neue Migration nur anhängen, nie ändern
    (`user_version`).
  - `api.ts`: Router `add(method, path, access, handler)`. `access` ist `public`, `auth` oder eine
    Mindestrolle (`roleAllows`).
  - Fachlogik in `materials.ts`, `issues.ts`, `meta.ts`.
    Stammdaten in `meta.ts`: Kategorien (vorbelegt nur „Funkgerät“), Zubehörarten je Kategorie
    (`accessory_types`, z. B. FSP mit `default_qty` 3), Prüfarten (`inspection_types`, Frist in
    Wochen/Monaten, Kategorien) und Fahrzeuge (`vehicles`, `materials.vehicle_id`).
    Prüfungen je Material in `material_inspections` (mehrere je Gerät); `Material.inspectionDue`
    ist das früheste `next_due`. `POST /materials/:id/inspections/:typeId/done` rechnet mit
    `addInterval` weiter. Zubehör am Gerät: `materials.accessories` (JSON je Zubehörart, ohne
    Eintrag gilt `default_qty`, siehe `accessoryCount`). Das frühere Personenverzeichnis (`persons`)
    ist mit Migration 5 gelöscht. Migrationen, die Daten entfernen, stehen in `VACUUM_AFTER`
    (`db.ts`), damit nichts in freien Seiten der Datei zurückbleibt.
  - Zustände (`materials.status`): `active` (Verfügbar), `repair` (Instandsetzung), `retired`
    (Ausgemustert). „Ausgegeben (MAL)“ und „Leihe“ werden aus offenen Zeilen berechnet (`issuedQty`,
    `loanedQty`). `'defect'` gibt es seit Migration 4 nicht mehr und wird beim Einlesen zu `repair`
    (`parseStatusValue`). `materials.notes` ist der Kommentar (`PUT /materials/:id/comment`).
    Eine Rücknahme mit Mangel hängt an den Kommentar an (`appendMaterialComment`).
  - `issues.ts`: Eine Ausgabe = eine Ausgabeliste. Die Spalten der Liste (`sheet_name`,
    `sheet_number`, `sheet_date`, `recipient`) werden beim Buchen vorbelegt und bleiben änderbar
    (`PUT /issues/:id/lines`, mehrere Zeilen auf einmal). Mengenänderungen buchen den Bestand mit,
    `POST`/`DELETE …/lines` ergänzt bzw. storniert Zeilen. `issues.person_name` enthält die
    Empfänger der Liste zusammengefasst (`refreshIssue`).
  - Zubehör je Zeile: `issue_lines.accessories` (`LineAccessory[]` mit `qty`/`returned`), höchstens
    Anzahl am Gerät × Menge (`buildAccessories`). Fehlt bei vollständiger Rücknahme etwas, wird es
    am Gerät abgezogen und an den Kommentar angehängt.
  - Frist: MAL standardmäßig `issueDueWeeks` (6) Wochen, Erinnerung `dueReminderDays` (7) vorher
    (`dueIssues`, `GET /status` → `due`, `GET /issues?due=1`, Startseite, Kopfleiste, Menü).
    Neu unterschreiben: `POST /issues/:id/renew` übernimmt gewählte offene Zeilen in eine neue MAL
    (`issues.renewed_from`); alte Zeilen gelten als zurück mit `transferred_to`, Bewegungsart `renew`.
    `POST /issues/renew` fasst Zeilen mehrerer Listen in **eine** neue MAL zusammen (`renewLines`);
    `Issue.renewedFromAll` wird aus `transferred_to` der Quellzeilen berechnet.
  - Offen je Empfänger: `GET /recipients/open`, `GET /open-lines?recipient=`. Empfänger werden in JS
    verglichen (`recipientKey`), weil SQLite `NOCASE` keine Umlaute faltet. Keine Personentabelle.
  - `inspections.ts`: Prüfungen durchführen (`inspection_records`, `performInspection`), auch beim
    Scan auf `#/pruefungen` und bei „Prüfung durchgeführt“. Gleiches Gerät, Prüfart und Datum
    ergibt `duplicate`. „Nicht bestanden“ setzt Instandsetzung und hängt den Mangel an den Kommentar.
    `undoInspection` stellt den vorherigen Termin wieder her. Fällige Prüfungen über
    `GET /inspections/due` (Filter Prüfart, Fahrzeug, Kategorie), Protokoll über
    `GET /inspections/records`.
  - `workshop.ts`: Werkstattaufträge (`workshop_orders`, `workshop_items`, `workshop_documents`),
    Nummer `W-JJJJ-0001` (Zähler `workshop-JJJJ`, erst nach der Prüfung aller Geräte vergeben).
    Abgabe setzt `repair`, Rückkehr `repaired` → `active` oder `retired`. Oberfläche: Abgabe und
    Rückkehr auf **einer** Seite (`WorkshopScanPage`, `#/werkstatt/erfassen`): Ein Gerät mit offenem
    Werkstatteintrag kommt in die Rückkehr, sonst in die Abgabe; „Buchen“ bucht Rückkehr, dann
    Abgabe. `?auftrag=` gibt zu einem Auftrag ab, `?rueckkehr=` belegt die Rückkehr eines Auftrags
    vor, `?material=` übernimmt ein Gerät. `#/werkstatt/abgabe` und `#/werkstatt/rueckkehr` leiten um. Ändert jemand den Zustand
    von Hand, schließt `releaseWorkshopItems` offene Einträge. Belege liegen als BLOB in der Datenbank
    (nur PDF/JPEG/PNG/WebP mit Prüfung der Dateisignatur, höchstens 8 MB, 30 je Auftrag).
  - Leihe = Ausgabe mit `issues.kind = 'loan'`: eigener Zähler `loan-JJJJ` und Präfix `loanPrefix`,
    Bewegungsart `loan`, Entleiher in jeder Zeile (`recipient`), Rückgabedatum Pflicht, kein
    Verbrauchsmaterial. Vorgabe des Nutzers: Leihe ist selten, **kein Leihschein**; gedruckt wird
    die normale Materialausgabeliste (`IssueSheet`). Oberfläche: Schalter „Leihe“ auf `IssuePage`
    (`kind`-Zustand, `?leihe=1`; `#/leihe` leitet dorthin um). Erkennbar am Kennzeichen „Leihe“.
  - `IssuePage` = **Ausgabe & Rücknahme auf einer Seite** (`#/ausgabe`, `#/ruecknahme` leitet um,
    `?material=ID`, `?suche=`). Der Scan entscheidet (`routeMaterial`): im Lager → Ausgabeliste,
    ausgegeben → Rücknahme (`components/ReturnPanel.tsx`, `useReturns`); Mengenartikel teils/teils →
    Rückfrage „Ausgeben/Zurücknehmen“. „Buchen“ fragt zuerst alles ab, bucht dann die Rücknahme
    (`POST /returns`) und danach die Ausgabe (Tausch eines Geräts in einem Vorgang). Beim Buchen hat
    die Liste keine Datumsspalte (`SheetGrid` `hideDate`, Datum = Buchungstag, später änderbar).
  - `IssuePage` hat vier Modi: sofort buchen, vormerken („Ausgabe am“/„Leihe ab“ in der Zukunft oder
    `?vormerken=1`), Vormerkung ändern (`?vormerkung=ID&aendern=1`) und Vormerkung ausgeben
    (`?vormerkung=ID`: Scan bestätigt die Zeile, ein anderes Einzelstück derselben Kategorie ersetzt
    eine unbestätigte, Spalte „Status“ in `SheetGrid`). Liste und Einzelansicht in
    `pages/ReservationsPage.tsx` (`#/vormerkungen`, `#/vormerkungen/:id`).
  - `reservations.ts`: Vormerkungen (Migration 9: `reservations`, `reservation_lines`), Nummer
    `VM-JJJJ-0001` (Zähler `reservation-JJJJ`), Zustand `open`/`issued`/`cancelled`. Vorgabe des
    Nutzers: Das Gerät bleibt **verfügbar** und bekommt nur das Kennzeichen „Vorgemerkt“
    (`Material.reservation` = früheste offene, `reservedQty`; Filter `status=reserved`). Zeitraum
    `planned_date` bis `return_date` (ohne: nur der Tag, nicht abgeholt: bis heute). Überschneidende
    Vormerkungen werden abgewiesen (Mengenartikel: Summe ≤ Bestand). Eine normale Ausgabe mit
    Konflikt (`issueConflicts`) braucht `ignoreReservations: true`; die Oberfläche fragt vorher über
    `POST /reservations/conflicts` (`confirmReserved` in `src/domain/reservations.ts`). Ausgegeben wird
    mit `POST /issues` und `reservationId` (`closeReservation` in derselben Transaktion), dabei darf
    ein Gerät durch ein anderes ersetzt werden. Ausmustern und Löschen sperrt `assertNotReserved`.
    Kalender (`openReservationsBy`), `GET /status` → `reservations` (`reservationsDue`), Protokoll
    mit `entity` `reservation`.
  - `stocktakes.ts`: Inventur. Beim Beginnen wird das Material im Umfang festgehalten
    (`stocktake_items`); solange sie läuft, gelten die aktuellen Materialdaten, beim Abschluss
    werden sie eingefroren. Der Zustand je Position kommt aus `itemState()`.
  - `calendar.ts`: Kalender (Migration 8: `calendar_events`, `calendar_exceptions`). Gespeichert
    werden nur eigene Termine; Fristen (Ausgabelisten, Leihen, Prüfungen) und Feiertage werden in
    `calendarRange` berechnet, Überfälliges steht am heutigen Tag. Reihen speichern nur die Regel
    (`repeat_rule`) und `last_date` (NULL = endlos) für die Abfrage; einzelne Termine sind Ausnahmen
    (abgesagt oder geändert, Schlüssel ist der ursprüngliche Tag `occurrence`). Ändern/Löschen mit
    `scope` `this`/`following` (teilt die Reihe)/`all`. Lesen ab `viewer`, Schreiben nur `admin`,
    Protokoll mit Bereich `calendar`. `GET /status` liefert `calendar` (heute, Erinnerungen).
  - `importer.ts`: CSV-Import (Material). Felder und Spaltenzuordnung in
    `shared/importSpec.ts`, CSV lesen in `shared/csv.ts`. `…/check`-Routen sind `readOnly`
    (kein neuer Änderungsstand). Der Import läuft in einer Transaktion, vorher wird gesichert.
  - `auth.ts`: scrypt, Sitzungen, Sperre.
  - `backup.ts`: VACUUM INTO, gzip, AES-256-GCM, Prüfung, nur lokale Sicherungsordner.
    Aufbewahrung gestaffelt (`backupsToKeep`: neueste `keep`, je Woche/Monat die letzte).
  - Wiederherstellen einer Datei aus dem Dateidialog: `mb:open-backup-file` liefert nur eine
    Kennung (`picked`), der Datenkern liest den Pfad über `CoreOptions.pickedFile`.
  - `dev.ts` und `devHttp.ts`: HTTP auf 127.0.0.1 nur für die Entwicklung im Browser.
- `desktop/main.ts`: Programmhülle.
  - Fester Datenordner `C:\ProgramData\MatBew\Daten` (Tests: `MATBEW_DATA_DIR`). Programmeinstellungen
    stehen in `matbew-programm.json` in userData (serieller Port).
  - Protokoll `app://matbew`, IPC `mb:*`, Drucken/PDF, serieller Scanner, Sicherung beim Beenden.
  - `mb:open-document` öffnet einen Beleg (PDF) im Standardprogramm. Die Datei wird dafür in einen
    temporären Ordner geschrieben, der beim Start und beim Beenden geleert wird.
  - `desktop/preload.cjs` ist die einzige Brücke zur Oberfläche (`window.matbew`).
- `src/`: React-Oberfläche (HashRouter, deutsche Pfade wie `#/ausgabe` oder `#/material/:id`).
  - `lib/api.ts`: `api()` und `useApi()`. Nach jeder erfolgreichen Änderung (POST/PUT/DELETE)
    steigt der Änderungsstand, und `useApi` lädt neu.
  - `lib/print.ts` und `components/PrintPortal.tsx`: Drucken über `.print-root`, Seitengröße per
    `@page`.
  - `domain/keyboardScan.ts`: Erkennung von Scannern im Tastatur-Modus anhand der Tippgeschwindigkeit.
  - `components/MaterialSearch.tsx`: **ein** Feld „Scannen oder suchen“ auf allen Erfassungsseiten
    (Ausgabe, Ausgabeliste ergänzen, Werkstatt, Prüfen, Inventur). Vorschläge per Klick, Enter wirkt
    wie ein Scan (`emit(…, 'manual')`), Scanner-Eingaben im Feld gehen an die Seite
    (`data-scan="global"`). Keine zusätzlichen Code-Eingabefelder bauen.
  - Webcam: `components/CameraPanel.tsx` (schwebendes Fenster, offen über Seitenwechsel,
    `cameraOpen` im Scanner-Kontext) und `domain/cameraDecode.ts` (ZXing, per `import()` erst beim
    Öffnen geladen). Scans laufen über `emit(…, 'camera')`. `desktop/main.ts` erlaubt `media` nur für
    Video, nie Audio. Im Oberflächentest ersetzt eine erzeugte Y4M-Datei die Kamera.
  - `components/AccessoryPicker.tsx`: Auswahl „0–3 FSP“ je Zeile (Ausgabe, Liste, Rücknahme).
  - Drucke auf A4 hoch (`A4_PAGE` in `lib/print.ts`, gemeinsame Klassen `.sheet`):
    `RecipientSheet.tsx` (Offen je Empfänger), `StockReport.tsx` (Bestandsnachweis, Gliederung in
    `domain/stockGroups.ts`), `InspectionSheet.tsx` (Prüfprotokoll, Prüfliste).
  - Belege: `components/Documents.tsx` (Webcam-Foto, Datei wählen, Ansicht, Druck) und
    `lib/documents.ts`. Fotos werden vor dem Speichern auf 2400 px verkleinert.
  - `components/SheetGrid.tsx`: bearbeitbare Ausgabeliste wie in Excel (Ausfüllkästchen ziehen,
    Doppelklick bis zum Ende, Strg+D, markierte Zeilen gemeinsam ändern).
  - Kalender: `pages/CalendarPage.tsx` (`#/kalender?ansicht=liste&monat=JJJJ-MM&tag=…`, Filter in
    localStorage), `components/EventDialog.tsx` (bei Reihen zuerst den Umfang wählen),
    `components/CalendarSheet.tsx` (Monat A4 quer mit 10 mm Rand, Liste A4 hoch),
    `domain/calendarView.ts`. Verknüpfte Termine führen zu `#/pruefungen?ansicht=pruefen&pruefart=`
    bzw. `#/inventur?neu=1&lagerort=`. Vormerkungen sind ein eigener Filter (`reservations`), Farbe
    Rosa (`--rose-*`, Türkis bleibt den Feiertagen).
  - Kopfleiste: **ein** Feld „Hinweise“ (`HintsMenu`/`buildHints` in `components/StatusIssues.tsx`,
    Daten aus `GET /status`): Datensicherung/Datenschutz, Fristen, Vormerkungen, Termine und
    Erinnerungen, aufklappbar. Keine weiteren Einzelfelder dort einbauen und keine Zahlen an
    Menüpunkten (Vorgabe des Nutzers).
  - Ansichten einer Seite sind Reiter (`.page-tabs`/`.page-tab`, `role="tab"`): Übersichten,
    Prüfungen (Fällig / Prüfen (Scan) / Prüfprotokoll), Kalender (Monat / Liste). Filter und Optionen
    bleiben `.segmented` oder Auswahllisten.
  - Materialseite (`pages/MaterialDetailPage.tsx`): links Verbleib, Vormerkung, Kommentar, Angaben,
    Prüfungen, Werkstatt, Verlauf; rechts kleines Etikett (Klick druckt) mit QR-Code und Foto.
    Kopf: Ausgeben/Zurücknehmen, Bearbeiten und Menü „Weitere“ (`components/MoreMenu.tsx`) für
    seltene Aktionen. Etiketten ohne Druck: Materialliste `?etikett=offen`.
  - Startseite (`pages/DashboardPage.tsx`): 5 Kennzahlen, „Heute zu tun“ (`TodoCard`: Fristen,
    Vormerkungen, fällige Prüfungen, heutige Termine, Mindestbestand), „Nächste Termine“ ab morgen,
    aktuell Ausgegebenes. Kennzahl „Ausgegeben / verliehen“ = `totals.out`, Filter `status=out`.
  - Menü (`components/Layout.tsx`): „Übersichten“ fasst Ausgabelisten, Vormerkungen, Offen je
    Empfänger und Bewegungen als Reiter zusammen (`components/OverviewTabs.tsx`, `OVERVIEW_PATHS`).
    Etiketten-Layouts stehen unter Einstellungen (`#/einstellungen/etiketten`, `#/etiketten` leitet um).
  - Änderungsprotokoll (`pages/settings/AuditLog.tsx`): Filter nach Bereich (`AUDIT_AREAS` in
    `shared/types.ts`, Zuordnung über `audit_log.entity`) und Zeitraum, `GET /audit?area=&from=&to=`.
    Neue `entity`-Werte in `AUDIT_AREAS` eintragen.
  - `styles.css`: gesamtes Design. Farben als CSS-Variablen, heller und dunkler Modus.

## Wichtige Regeln im Code

- **QR-Codes nie wiederverwenden**:
  - Format: `MB1.` + 10 Zeichen (`shared/qrCode.ts`).
  - Jeder vergebene Code steht dauerhaft in der Tabelle `codes`.
  - Höchststände der Zähler werden zusätzlich in `server-config.json` geführt (siehe
    `server/common.ts`). Sie verhindern Wiederholungen auch nach dem Zurückspielen einer älteren
    Sicherung.
- Jede Änderung über die API schreibt ins Änderungsprotokoll (`audit`) und erhöht den Änderungsstand.
  Ausnahme: Einzelne Inventur-Scans stehen nicht im Protokoll, sondern mit Person und Zeit in
  `stocktake_items`. Beginn, Abschluss und Abbruch einer Inventur werden protokolliert.
- Zeiten werden in der Datenbank als ISO-UTC gespeichert. Formatiert wird in `src/lib/format.ts`
  (de-DE).
- Maße von Etiketten und Bögen sind in mm angegeben. Damit Rundungen keine Leerseiten erzeugen,
  sind Etikettenseiten 0,3 mm und A4-Seiten 0,5 mm kürzer.

## Merkliste (Ideen für später, noch nicht umsetzen)

- Werkstatt: Feld „voraussichtlich zurück am“ am Auftrag, das dann im Kalender erscheint. Bis dahin
  trägt der Nutzer den Abholtermin selbst als Termin ein.
- Fahrzeugbeladung (erstmal nicht).

## CI

- `.github/workflows/check.yml` (Ubuntu): typecheck, test, build, e2e.
- `.github/workflows/desktop.yml` (Windows): Installer bauen, gepacktes Programm mit
  `desktop:smoke` testen, `MatBew-Setup-*.exe` als Artefakt hochladen.
  Auf `main` legt der Job `release` für eine neue `version` aus `package.json` das GitHub-Release
  `v<Version>` an (Installer + `SHA256SUMS.txt`). Gibt es das Release schon, passiert nichts.
