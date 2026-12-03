# MatBew – Materialbewirtschaftung mit QR-Etiketten

Windows-Programm zum Verwalten, Ausgeben und Zurücknehmen von Material. Jedes Materialstück
bekommt ein Etikett mit einem einmaligen QR-Code; ausgegeben und zurückgenommen wird per
Scanner (USB-Kabel oder Bluetooth). Alle Daten liegen **ausschließlich auf dem Rechner, auf dem
MatBew installiert ist**, und werden automatisch gesichert.

## Funktionen

- **Material**: Bezeichnung, Kategorie, Lagerort, Hersteller, Modell, Seriennummer, Inventarnummer,
  Anschaffung, Preis, Prüftermin, Foto, Notizen und frei definierbare Zusatzfelder. Einzelstücke
  oder Mengenartikel mit Mindestbestand, auch Verbrauchsmaterial.
- **QR-Codes**: `MB1.` + 10 Zeichen. Jeder Code wird nur einmal vergeben, auch nicht nach dem
  Löschen eines Materials oder dem Ersatz eines Etiketts. MatBew prüft dafür gegen ein
  Verzeichnis aller jemals vergebenen Codes. Ein Zählerstand außerhalb der Datenbank verhindert
  Wiederholungen auch nach dem Zurückspielen einer älteren Sicherung.
- **Etiketten**: Gestaltung im Editor mit Text, Platzhaltern für Materialdaten, QR-Code, Logo,
  Foto, Bild und Rahmen; freie Größe und Vorlagen. Gedruckt wird auf Etikettendrucker (ein Etikett
  pro Seite), auf A4-Etikettenbögen (z. B. Avery Zweckform, mit Startposition und
  Feinjustierung) oder auf Normalpapier.
- **Ausgabe und Rücknahme**: Person wählen, Material scannen, fertig. Teilrückgaben,
  Rückgabefristen und Überfällig-Hinweise sind möglich.
- **Materialausgabeliste**: Wird beim Ausgeben erzeugt und auf A4 zum Unterschreiben gedruckt oder
  als PDF gespeichert. Texte, Bedingungen und Logo lassen sich einstellen. Unterschriebene Listen
  werden vermerkt.
- **CSV-Import**: Vorhandene Material- und Personenlisten aus Excel übernehmen (Material bzw.
  Personen → **CSV-Import**). Spalten werden automatisch zugeordnet, deutsche Datums- und
  Zahlenformate erkannt und Dubletten (gleiche Serien-, Inventar- oder Personalnummer)
  übersprungen. Vor dem Import zeigt eine Prüfung jede Zeile mit Ergebnis; importiert wird ganz
  oder gar nicht, vorher wird automatisch gesichert. Danach lassen sich die Etiketten der neuen
  Materialien direkt drucken.
- **Inventur per Scanner**: Lagerort wählen, alles scannen, Mengenartikel zählen. MatBew zeigt
  laufend, was noch fehlt, was am falschen Lagerort liegt und wo Mengen abweichen. Beim Abschluss
  lassen sich gezählte Mengen und Lagerorte übernehmen; das Inventurprotokoll wird auf A4 zum
  Unterschreiben gedruckt (siehe [Inventur](#inventur)).
- **Übersichten**: Startseite mit Kennzahlen; außerdem offene, überfällige und unsignierte
  Ausgaben, eine Bewegungsliste (alle Aus- und Rückgaben, Export als CSV) und Personen samt
  ausgeliehenem Material.
- **Benutzer und Rechte**:
  - Rollen: Administrator, Lager (Ausgabe & Pflege), Nur lesen.
  - Sperre nach Fehlversuchen, automatische Abmeldung, Änderungsprotokoll.
- **Datensicherung**:
  - Automatisch, beim Beenden und auf Knopfdruck, wahlweise verschlüsselt.
  - Optional zusätzlich auf eine externe Festplatte an diesem Rechner (dann immer verschlüsselt).
  - Hinweise auf der Startseite, wenn eine Sicherung fehlt, die externe Festplatte länger nicht
    angeschlossen war oder BitLocker aus ist.
  - Wiederherstellen direkt im Programm.

## Installation

1. Die Installationsdatei `MatBew-Setup-<Version>.exe` laden: auf der GitHub-Seite des Projekts
   rechts unter **Releases** die neueste Version öffnen. Dort liegt auch `SHA256SUMS.txt` mit der
   Prüfsumme der Datei.
   (Testversionen aus Entwicklungszweigen: **Actions** → „Windows-Programm“ → Lauf → Artefakt
   **MatBew-Windows**, 30 Tage verfügbar.)
2. Installieren. Die Datei ist nicht signiert, daher meldet Windows einen „Unbekannten Herausgeber“:
   **Weitere Informationen → Trotzdem ausführen**.
3. Beim ersten Start Organisation und Administrator-Konto anlegen. Danach unter
   **Einstellungen → Benutzer** die weiteren Benutzer anlegen.

### Aktualisieren

MatBew sucht nicht selbst nach Updates, denn es verbindet sich nicht mit dem Internet. So
aktualisieren Sie:

1. MatBew beenden. Dabei wird gesichert, falls sich etwas geändert hat.
2. Die neue `MatBew-Setup-<Version>.exe` von **Releases** ausführen. Sie installiert über die
   vorhandene Version.
3. MatBew starten. Muss der Datenbankaufbau umgestellt werden, sichert MatBew vorher automatisch
   (Sicherung „vor-update“) und stellt die Daten dann um.

Die installierte Version steht auf der Anmeldeseite und unter **Einstellungen → Allgemein**.
Zurück zu einer älteren Version: Hat die neue Version den Datenbankaufbau bereits umgestellt,
startet die ältere nicht mit diesen Daten. Sie meldet dann „Datenbank stammt von einer neueren
Programmversion“. Dann in der neuen Version die Sicherung „vor-update“ wiederherstellen und danach
die ältere Version installieren.

### Wo liegen die Daten?

Alle Daten liegen ausschließlich auf diesem Rechner:

| Was | Ort |
| --- | --- |
| Datenbank, Einstellungen | `C:\ProgramData\MatBew\Daten` |
| Sicherungen (Standard) | `C:\ProgramData\MatBew\Daten\Sicherungen` |
| Programmeinstellungen (z. B. gewählter COM-Port) | `%APPDATA%\MatBew` |

MatBew öffnet **keinen Netzwerkdienst** und baut **keine Verbindungen** zu anderen Rechnern oder
ins Internet auf. Alle Windows-Benutzer dieses Rechners arbeiten mit denselben Daten. Wer was
darf, regeln die MatBew-Benutzerkonten.

Beim Deinstallieren bleiben die Daten erhalten. Sie werden nach einer Neuinstallation wieder
verwendet.

## Scanner anschließen

**USB-Kabel oder Bluetooth (Tastatur-Modus, HID):** Das ist der Normalfall. Der Scanner „tippt“
den Code wie eine Tastatur, und MatBew erkennt Scans auf jeder Seite automatisch, ohne dass ein
Eingabefeld angeklickt werden muss.

- Bluetooth-Scanner unter Windows wie eine Tastatur koppeln: **Einstellungen → Bluetooth und
  Geräte → Gerät hinzufügen**.
- Für den Scanner das Tastaturlayout **Deutsch** einstellen, falls möglich. Die Codes sind aber so
  gewählt, dass sie auch bei US-Layout richtig ankommen.
- Als Abschluss **Enter** (CR) einstellen. Das empfehlen wir, nötig ist es nicht.
- Bluetooth-Scanner tippen oft langsamer. Kommen Scans nicht an, unter **Einstellungen → Scanner**
  die Geschwindigkeit auf „Langsam (Bluetooth)“ stellen.

**Serieller Modus (COM-Port, Bluetooth-SPP oder USB-Seriell):** Unter **Einstellungen → Scanner**
im Bereich „Bluetooth-SPP oder USB-Seriell“ den Port wählen und verbinden. MatBew verbindet sich bei jedem Start erneut.

Unter **Einstellungen → Scanner** gibt es einen Testbereich, der jeden Scan anzeigt.

## Datensicherheit und Datensicherung

**Was MatBew selbst tut:**

- Passwörter werden nur als scrypt-Hash gespeichert.
- Nach 5 Fehlversuchen wird das Konto gesperrt, mit steigender Dauer.
- Wer längere Zeit nichts tut, wird automatisch abgemeldet.
- Rollen begrenzen, wer Material, Benutzer und Einstellungen ändern darf.
- Ein Änderungsprotokoll hält fest, wer wann was geändert hat.
- Daten bleiben auf diesem Rechner: kein Netzwerkdienst, keine Verbindungen ins Internet.
- Sicherungen sind nur auf Laufwerken dieses Rechners erlaubt. Netzwerkordner lehnt MatBew ab.

**Sicherungen** werden unter **Einstellungen → Sicherung** eingerichtet:

- Eine automatische Sicherung im eingestellten Abstand ist Standard: alle 24 Stunden.
- **Gestaffelte Aufbewahrung** je Speicherort: Es bleiben die neuesten 14 Sicherungen, dazu von
  den letzten 8 Wochen und 12 Monaten jeweils die letzte Sicherung. So reicht der Bestand etwa ein
  Jahr zurück, ohne dass der Ordner vollläuft (einstellbar). Die Seite zeigt, wie viel Platz die
  Sicherungen belegen.
- Zusätzlich wird bei jedem Beenden von MatBew gesichert, wenn sich etwas geändert hat.
- Mit einem **Sicherungspasswort** werden die Sicherungen mit AES-256-GCM verschlüsselt. Ohne das
  Passwort lassen sie sich auf einem anderen Rechner nicht wiederherstellen, also bitte sicher
  aufbewahren.
- Ein **zweiter Speicherort** kann eingestellt werden, z. B. eine externe Festplatte. Dafür ist ein
  Sicherungspasswort Pflicht, damit die Daten bei Verlust der Festplatte nicht lesbar sind.
  Netzwerkordner (`\\Server\Freigabe`, verbundene Netzlaufwerke) sind nicht erlaubt.
- Ist die externe Festplatte nicht angeschlossen, sichert MatBew in den ersten Ordner und holt die
  Sicherung auf der Festplatte nach, sobald sie wieder angeschlossen ist (Prüfung alle 10 Minuten).
- **Hinweise auf der Startseite und in der Kopfleiste** erscheinen, wenn
  - noch keine Sicherung vorhanden ist oder die letzte Sicherung überfällig oder fehlgeschlagen ist,
  - die externe Festplatte seit mehr als 7 Tagen keine Sicherung bekommen hat,
  - auf einem Sicherungslaufwerk wenig Platz frei ist,
  - BitLocker auf dem Laufwerk mit den Daten aus ist. Diesen Hinweis kann ein Administrator
    ausblenden, z. B. wenn Windows Home kein BitLocker hat.
- Jede Sicherung wird nach dem Schreiben geprüft.
- Wiederherstellen geht im Programm, auch aus einer Sicherungsdatei an einem anderen Ort
  (z. B. von der USB-Festplatte), unabhängig von ihrer Größe. Vorher wird der aktuelle Stand
  automatisch gesichert. Vor jedem CSV-Import wird ebenfalls gesichert.

**Empfehlungen:**

- Zwei USB-Festplatten im Wechsel als zweiten Speicherort nutzen. Eine davon wird jeweils sicher
  an einem anderen Ort aufbewahrt, z. B. im Tresor. Dazu ein Sicherungspasswort festlegen.
- **BitLocker** einschalten, auch für die USB-Festplatten („BitLocker To Go“). Dann sind die Daten
  bei Diebstahl nicht lesbar.
- Ab und zu eine Wiederherstellung ausprobieren: **Einstellungen → Datensicherung →
  Wiederherstellen**.

## Inventur

1. **Inventur → Inventur beginnen**, Lagerort wählen (oder „Alle Lagerorte“). MatBew merkt sich,
   welches Material dort sein sollte. Ausgegebenes Material wird nicht im Lager erwartet.
2. Alles im Lager scannen. Einzelstücke sind damit erfasst, bei Mengenartikeln fragt MatBew nach
   der gezählten Menge. Statt zu scannen geht auch die Nummer im Eingabefeld oder **Erfassen** bzw.
   **Zählen** in der Liste. Ein Ton und eine Meldung zeigen sofort, wenn etwas auffällt:
   - Material eines anderen Lagerorts,
   - Material, das laut MatBew ausgegeben ist (dann die Rücknahme buchen),
   - ausgemustertes Material.
3. Mit den Filtern **Noch offen**, **Abweichungen**, **Erfasst** und **Ausgegeben** behält man den
   Überblick. **Zählliste drucken** gibt den Zwischenstand mit einer Spalte zum Eintragen aus.
4. **Abschließen**: Nicht gescannte Einzelstücke gelten als fehlend. Auf Wunsch werden gezählte
   Mengen als Bestand übernommen (ausgegebene Mengen werden dazugerechnet und als Bewegung
   „Inventur“ vermerkt). Falsch einsortiertes Material lässt sich dem Lagerort zuordnen.
   Vorgefundenes Material bekommt das Datum „Zuletzt bei Inventur“.
5. **Protokoll drucken**: Fehlbestand, Abweichungen und Vorgefundenes mit Unterschriftsfeldern.
   Abgeschlossene Inventuren bleiben unverändert gespeichert.

Eine laufende Inventur lässt sich unterbrechen und später fortsetzen, auch nach einem Neustart.
Pro Lagerort läuft höchstens eine Inventur gleichzeitig.

## Materialausgabeliste

Die Liste ist vorerst nach einem eigenen Entwurf gestaltet: Kopf mit Logo, Empfängerdaten,
Positionen mit Rückgabespalte, Bedingungen und Unterschriften für Ausgabe und Rückgabe.
Die Texte lassen sich unter **Einstellungen → Ausgabeliste** anpassen. Die **endgültige Vorlage
folgt noch** und wird dann übernommen.

## Entwicklung

Voraussetzung: Node.js 22.16 oder neuer.

```bash
npm install
npm run dev:server      # Datenserver für die Entwicklung (Port 47801, Daten in .devdata/)
npm run dev             # Oberfläche im Browser (http://localhost:5173)
npm run desktop         # Programm (Electron) starten
npm run check           # Typprüfung, Tests, Build
npm run e2e             # Oberflächentest im Browser (nach npm run build, braucht Playwright)
npm run desktop:smoke   # Programmtest des echten Programms (unter Linux: xvfb-run -a …)
npm run icons           # Programmsymbol aus public/favicon.svg erzeugen
```

Die Windows-Installationsdatei entsteht in GitHub Actions (`.github/workflows/desktop.yml`).
Dort wird das fertig gepackte Programm vor dem Hochladen getestet.

**Neue Version veröffentlichen:**

1. Die Versionsnummer erhöhen: `npm version 0.2.0 --no-git-tag-version`. Das ändert
   `package.json` und `package-lock.json`.
2. Die Änderung nach `main` bringen.
3. Ist der Windows-Test grün, legt der Workflow das Release `v0.2.0` mit Installationsdatei und
   Prüfsumme an.

Pushes auf `main` ohne neue Versionsnummer erzeugen kein Release.
