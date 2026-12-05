# MatBew – Materialbewirtschaftung mit QR-Etiketten

Windows-Programm zum Verwalten, Ausgeben und Zurücknehmen von Material. Jedes Materialstück
bekommt ein Etikett mit einem einmaligen QR-Code; ausgegeben und zurückgenommen wird per
Scanner (USB-Kabel oder Bluetooth) oder mit der Webcam. Alle Daten liegen **ausschließlich auf dem Rechner, auf dem
MatBew installiert ist**, und werden automatisch gesichert.

## Funktionen

- **Material**: Bezeichnung, Kategorie, Lagerort, **Fahrzeug**, Hersteller, Modell, Seriennummer,
  Versorgungsnummer, Zubehör, Prüfungen, Foto, Kommentar und frei definierbare Zusatzfelder.
  **Einzelstück (EA)**, **Satz (SE)** – mehrere Teile, die zusammen ausgegeben werden und auf der
  Liste als „1 SE“ stehen – oder Mengenartikel mit Mindestbestand, auch Verbrauchsmaterial. Angezeigt und auf
  das Etikett gedruckt wird die **Kennung**: Seriennummer, sonst Versorgungsnummer (die interne
  Materialnummer bleibt im Hintergrund). Hat ein Gerät keine Seriennummer und ist seine
  Versorgungsnummer schon vergeben, warnt MatBew beim Anlegen; in Listen und auf dem Etikett steht
  dann zusätzlich die Materialnummer.
- **Stammdaten** (Einstellungen → Stammdaten): Kategorien (vorgegeben ist nur **Funkgerät**, weitere
  lassen sich anlegen), **Zubehör je Kategorie** (z. B. 3 Frequenzspeicher „FSP“ je Funkgerät),
  **Prüfarten** mit Frist in Wochen oder Monaten und **Fahrzeuge**.
- **Prüfungen**: Ein Gerät kann mehrere Prüfungen mit unterschiedlichen Fristen haben. Die Seite
  **Prüfungen** zeigt, was fällig ist (filterbar nach Prüfart, Fahrzeug und Kategorie). Geräte
  werden **per Scan** nacheinander als geprüft eingetragen, der nächste Termin wird berechnet. Das
  **Prüfprotokoll** wird auf A4 gedruckt (siehe [Prüfungen](#prüfungen)).
- **Werkstatt**: Abgabe und Rückkehr auf **einer** Seite per Scan, den **Übergabebeleg** mit der
  Webcam fotografieren oder als Datei (PDF, Bild) hinterlegen. Die Belege
  lassen sich am Auftrag und auf der Materialseite ansehen und drucken (siehe [Werkstatt](#werkstatt)).
- **Zustände**: Verfügbar, Ausgegeben (MAL), Leihe, Instandsetzung und Ausgemustert (siehe
  [Zustände und Kommentar](#zustände-und-kommentar)). Der **Kommentar** beschreibt Mängel oder
  Besonderheiten und erscheint in der Materialliste.
- **QR-Codes**: `MB1.` + 10 Zeichen. Jeder Code wird nur einmal vergeben, auch nicht nach dem
  Löschen eines Materials oder dem Ersatz eines Etiketts. MatBew prüft dafür gegen ein
  Verzeichnis aller jemals vergebenen Codes. Ein Zählerstand außerhalb der Datenbank verhindert
  Wiederholungen auch nach dem Zurückspielen einer älteren Sicherung.
- **Etiketten** (Einstellungen → Etiketten): Gestaltung im Editor mit Text, Platzhaltern für
  Materialdaten, QR-Code, Logo, Foto, Bild und Rahmen; freie Größe und Vorlagen. Gedruckt wird auf
  Etikettendrucker (ein Etikett pro Seite), auf A4-Etikettenbögen (z. B. Avery Zweckform, mit
  Startposition und Feinjustierung) oder auf Normalpapier.
- **Ausgabe & Rücknahme auf einer Seite**: Einfach scannen – Material im Lager kommt auf die
  Ausgabeliste, ausgegebenes Material in die Rücknahme. **Buchen** bucht beides auf einmal, so lässt
  sich ein Gerät auch direkt gegen ein anderes tauschen. Personen werden nicht verwaltet; früher
  eingetragene Empfänger erscheinen nur als Vorschläge. Je Zeile wird gewählt, ob und wie viele
  **FSP** (bzw. anderes Zubehör) mitgehen; bei der Rücknahme wird es gezählt. Teilrückgaben sind
  möglich (siehe [Ausgabe und Rücknahme](#ausgabe-und-rücknahme)).
- **Frist 6 Wochen und neu unterschreiben**: Eine Materialausgabeliste gilt standardmäßig 6 Wochen.
  Eine Woche vorher erinnert MatBew auf der Startseite unter „Heute zu tun“, oben unter **Hinweise**
  und am Menüpunkt „Übersichten“. **Neu unterschreiben** übernimmt das gewählte Material in eine neue Liste. Mehrere
  Listen lassen sich dabei zu **einer** neuen Liste zusammenfassen (siehe
  [Neu unterschreiben](#neu-unterschreiben)).
- **Materialausgabeliste**: Nach Vordruck Bw-2522/V-02.04 (A4 quer), wird beim Ausgeben erzeugt und
  zum Unterschreiben gedruckt oder als PDF gespeichert. Alle Zeilen bleiben änderbar, Empfänger
  lassen sich wie in Excel herunterziehen (siehe [Materialausgabeliste](#materialausgabeliste)).
- **Leihe**: Für die seltene Leihe genügt auf der Ausgabeseite der Schalter **Leihe**. Dann zählen
  Entleiher und Rückgabedatum statt der 6-Wochen-Frist; gedruckt wird die normale
  Materialausgabeliste (siehe [Leihe](#leihe)).
- **Vormerkungen**: Ausgaben und Leihen für einen späteren Tag vormerken. Das Gerät bleibt bis dahin
  verfügbar und ist überall als **Vorgemerkt** gekennzeichnet; Vormerkungen stehen im Kalender. Bei
  der Ausgabe werden die Geräte per Scan bestätigt (siehe [Vormerkungen](#vormerkungen)).
- **CSV-Import**: Vorhandene Materiallisten aus Excel übernehmen (Material → **CSV-Import**).
  Spalten werden automatisch zugeordnet, deutsche Datums- und Zahlenformate erkannt und Dubletten
  (gleiche Seriennummer) übersprungen. Vor dem Import zeigt eine Prüfung jede Zeile mit Ergebnis; importiert wird ganz
  oder gar nicht, vorher wird automatisch gesichert. Danach lassen sich die Etiketten der neuen
  Materialien direkt drucken.
- **Inventur per Scanner**: Lagerort wählen, alles scannen, Mengenartikel zählen. MatBew zeigt
  laufend, was noch fehlt, was am falschen Lagerort liegt und wo Mengen abweichen. Beim Abschluss
  lassen sich gezählte Mengen und Lagerorte übernehmen; das Inventurprotokoll wird auf A4 zum
  Unterschreiben gedruckt (siehe [Inventur](#inventur)).
- **Offen je Empfänger**: Alles, was ein Empfänger noch hat, über alle Ausgabelisten und Leihen
  hinweg, als Liste zum Abhaken bei der Rückgabe (siehe
  [Offen je Empfänger und Bestandsnachweis](#offen-je-empfänger-und-bestandsnachweis)).
- **Bestandsnachweis**: Bestand gegliedert nach Kategorie, Fahrzeug oder Lagerort mit Zustand bzw.
  Verbleib, auf A4 mit Unterschriftsfeldern oder als PDF.
- **Kalender**: Eigene Termine, auch wiederkehrend (z. B. „Prüfung der Kammer“ alle 2 Wochen), und
  automatisch eingetragene Fristen – Ausgabelisten, Leihen, Vormerkungen, fällige Prüfungen – sowie Feiertage, je
  Tag zusammengefasst. Monatsansicht und Liste, Druck auf A4 (siehe [Kalender](#kalender)).
- **Startseite**: fünf Kennzahlen und die Liste **Heute zu tun** – abgelaufene und ablaufende
  Fristen, nicht ausgegebene und heutige Vormerkungen, fällige Prüfungen, heutige Termine und
  unterschrittener Mindestbestand, jeweils mit Knopf zum Erledigen. Darunter die nächsten Termine
  und das aktuell ausgegebene Material.
- **Hinweise in der Kopfleiste**: Ein Feld **Hinweise** zeigt die Anzahl; aufgeklappt stehen dort
  Datensicherung und Datenschutz, Fristen, Vormerkungen und Termine mit Link zur passenden Seite.
- **Übersichten** (ein Menüpunkt mit Reitern): **Ausgabelisten** mit den Ansichten offen, läuft ab,
  überfällig, ohne Unterschrift und abgeschlossen, jede Liste mit Knopf zum erneuten Drucken;
  **Vormerkungen**; **Offen je Empfänger**; **Bewegungen** (alle Aus-, Leih- und Rückgaben mit
  Empfänger, Export als CSV).
- **Benutzer und Rechte**:
  - Rollen: Administrator, Lager (Ausgabe & Pflege), Nur lesen.
  - Sperre nach Fehlversuchen, automatische Abmeldung.
  - **Änderungsprotokoll** (Einstellungen → Protokoll): jede Buchung und jede Änderung mit Zeitpunkt
    und Benutzer, filterbar nach Bereich (z. B. Ausgabe, Leihe und Vormerkung, Werkstatt, Kalender) und
    Zeitraum, als CSV speicherbar.
- **Datensicherung**:
  - Automatisch, beim Beenden und auf Knopfdruck, wahlweise verschlüsselt.
  - Optional zusätzlich auf eine externe Festplatte an diesem Rechner (dann immer verschlüsselt).
  - Hinweise auf der Startseite und in der Kopfleiste, wenn eine Sicherung fehlt, die externe
    Festplatte länger nicht angeschlossen war oder BitLocker aus ist.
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

Beim Update auf **Version 0.5** stellt MatBew außerdem um:

- Nicht verwendete Standardkategorien werden entfernt; „Funk & Kommunikation“ heißt jetzt
  **Funkgerät** und bekommt das Zubehör **3 FSP**.
- Einheit „Stück“ wird zu **EA**. Etiketten zeigen die Kennung (Seriennummer, sonst
  Versorgungsnummer) statt der Materialnummer.
- Ein bisheriger Prüftermin wird zur Prüfart **„Prüfung“** (12 Monate).
- Offene Materialausgabelisten ohne Frist bekommen die Frist **Ausgabedatum + 6 Wochen**. Ältere
  Listen erscheinen deshalb gleich als „Frist abgelaufen“ und lassen sich neu unterschreiben.

Mit **Version 0.10** wird aufgeräumt, die Daten bleiben unverändert:

- Auf allen Seiten, auf denen Material erfasst wird (Ausgabe, Werkstatt, Prüfen, Inventur), gibt
  es **ein** Feld „Scannen oder suchen“. Eine eingetippte Nummer mit Enter wirkt wie ein Scan.
- **Werkstatt**: Abgabe und Rückkehr sind eine Seite (**Abgabe & Rückkehr**), der Scan entscheidet.
- Die **Materialseite** zeigt die Angaben breit und das Etikett klein daneben. Seltene Aktionen
  (Etikett drucken, Vormerken, Zustand ändern, Werkstatt, neuer QR-Code, Löschen) stehen im Menü
  **Weitere**.
- Etiketten ohne Druck findet die Materialliste über den Filter **Etikett nicht gedruckt**.
- Ansichten heißen überall gleich und stehen als Reiter oben (Prüfungen, Kalender, Übersichten).
- Im Menü stehen keine Zahlen mehr, alle Hinweise sammelt das Feld **Hinweise** oben.
- Statt „SN / VersNr“ heißt die Spalte überall **Kennung**.

Mit **Version 0.9** wird die Bedienung einfacher, die Daten bleiben unverändert:

- **Ausgabe** und **Rücknahme** sind eine Seite (**Ausgabe & Rücknahme**). Der Scan entscheidet,
  wohin ein Gerät gehört.
- **Material verleihen** ist jetzt der Schalter **Leihe** auf dieser Seite. Auch bisherige Leihen
  werden mit der Materialausgabeliste gedruckt, den Leihschein gibt es nicht mehr.
- **Ausgabelisten**, **Vormerkungen**, **Offen je Empfänger** und **Bewegungen** stehen unter
  dem Menüpunkt **Übersichten** als Reiter, die **Etiketten** unter **Einstellungen**.
- Oben gibt es statt mehrerer Felder ein Feld **Hinweise**, die Startseite zeigt **Heute zu tun**.

Ab Version 0.4.1 wird beim ersten Start das alte Personenverzeichnis aus Version 0.2 (Namen,
Ausweisnummern, Telefon usw.) endgültig aus der Datenbank gelöscht. Empfänger und Entleiher in
Ausgaben, Leihen und Bewegungen bleiben als Text erhalten. Ältere Sicherungen enthalten das
Verzeichnis noch, bis sie nach der Aufbewahrungsfrist automatisch gelöscht werden. Wird eine
solche Sicherung wiederhergestellt, entfernt MatBew das Verzeichnis dabei wieder.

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

**Webcam:** Ohne Handscanner geht es mit einer Webcam. Oben rechts auf das **Kamerasymbol**
klicken: Unten rechts öffnet sich ein kleines Kamerafenster, die Seite darunter bleibt bedienbar.
Etikett (QR-Code) oder Strichcode vor die Kamera halten. Das Fenster bleibt beim Seitenwechsel offen.

- Erkannt werden QR-Codes, Data Matrix und gängige Strichcodes (Code 128, Code 39, EAN, UPC, ITF).
- Derselbe Code wird erst gemeldet, wenn er kurz aus dem Bild war. So entstehen keine doppelten
  Zeilen.
- Ist gerade ein Textfeld aktiv (z. B. Seriennummer beim Anlegen), landet ein fremder Strichcode
  dort. MatBew-Codes gehen immer an die Seite.
- Kamera wählen und Bild spiegeln unter **Einstellungen → Scanner**. Die Bilder werden nur auf
  diesem Rechner ausgewertet und nicht gespeichert. MatBew fragt nur das Kamerabild an, nie das
  Mikrofon.
- Kommt kein Bild: In Windows unter **Einstellungen → Datenschutz und Sicherheit → Kamera** den
  Zugriff für Desktop-Apps erlauben.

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

## Ausgabe und Rücknahme

Beides geschieht auf **einer** Seite (Menü **Ausgabe & Rücknahme**). Es wird einfach gescannt:

- Material **im Lager** kommt auf die Ausgabeliste (oben).
- **Ausgegebenes** Material kommt in die Rücknahme (unten). Ist dasselbe Gerät auf mehreren Listen
  offen, fragt MatBew „Von wem wird zurückgegeben?“.
- Bei **Mengenartikeln**, die teils im Lager und teils ausgegeben sind, fragt MatBew einmal nach:
  **Ausgeben** oder **Zurücknehmen**.
- **Buchen** bucht Rücknahme und Ausgabe zusammen. So lässt sich ein defektes Gerät direkt gegen
  ein anderes tauschen: altes Gerät scannen (Rücknahme), neues Gerät scannen (Ausgabe), buchen.

Ohne Scanner sucht man oben nach Material bzw. unten nach offenen Ausgaben (Empfänger,
Ausgabeliste oder Material). Mit **Beim Scannen sofort zurückbuchen** wird jede Rücknahme direkt
gebucht, ohne erst zu sammeln.

## Materialausgabeliste

Die Liste folgt dem Vordruck **Bw-2522/V-02.04** (DIN A4 quer): Seite 1 mit Überschrift und
Einheit/Teileinheit hat 19 Zeilen, jede weitere Seite 21 Zeilen. Freie Zeilen bleiben für
Handeinträge leer. In der Fußzeile stehen Formularnummer, Seite und die Nummer der Ausgabe in MatBew.

| Spalte | Inhalt |
| --- | --- |
| Menge | automatisch mit Einheit, in der Regel „1 EA“ (änderbar bei Mengenartikeln) |
| Versorgungsartikelbezeichnung | automatisch: Bezeichnung des Materials, mit Zubehör z. B. „Handfunkgerät + 2 FSP“ |
| Versorgungsnummer/Fertigungsnummer/Y-Nummer | automatisch: Seriennummer, sonst Versorgungsnummer |
| Empfänger (Dienstgrad, Name) | je Zeile eintragen, Vorschläge aus früheren Ausgaben |
| Unterschrift | von Hand |
| Datum, Namenszeichen – Ausgabe | automatisch: Ausgabedatum; Namenszeichen von Hand |
| Datum, Namenszeichen – Rückgabe | Rückgabedatum, sobald zurückgebucht („Verbrauch“ bei Verbrauchsmaterial, „neu: A-…“ nach dem Neu-Unterschreiben) |

So wird gearbeitet:

1. **Ausgabe & Rücknahme**: Einheit/Teileinheit und Zweck eintragen, Material scannen oder suchen.
   Die **Frist** ist mit 6 Wochen vorbelegt (änderbar). Ein zweiter Scan desselben Mengenartikels
   erhöht die Menge; mit **+** entsteht eine weitere Zeile für einen anderen Empfänger.
   Bei Funkgeräten in der Spalte **Zubehör** wählen, wie viele **FSP** mitgehen (0 bis Anzahl am
   Gerät, Vorgabe 0). Mehrere markierte Zeilen lassen sich gemeinsam setzen („FSP für markierte“).
2. **Empfänger eintragen** wie in Excel: in die erste Zeile schreiben und das Kästchen unten rechts
   in der Zelle nach unten ziehen (Doppelklick: bis zur letzten Zeile). Strg+D übernimmt den Wert
   der Zeile darüber. Alternativ Zeilen markieren (Umschalt für Bereiche) und Empfänger oder Datum
   für alle markierten setzen. Das funktioniert in jeder Spalte.
3. **Buchen und drucken**. Die Liste wird unterschrieben und abgelegt, der Vermerk „unterschrieben“
   wird in MatBew gesetzt.
4. **Korrigieren**: Auf der Seite der Ausgabe bleiben alle Zeilen änderbar und werden sofort
   gespeichert. Eine geänderte Menge wird auch im Bestand gebucht. Material lässt sich ergänzen
   (scannen oder suchen) und Zeilen lassen sich stornieren, solange nichts davon zurückgegeben
   wurde. Eine als unterschrieben vermerkte Liste ist gegen versehentliche Änderungen gesperrt
   („Trotzdem bearbeiten“).

Überschrift, Vorschlag für die Einheit/Teileinheit und Formularnummer stehen unter
**Einstellungen → Ausgabeliste**.

Die **Rücknahme** läuft auf derselben Seite per Scan oder über die Suche nach Empfänger,
Ausgabeliste oder Material. Mitgegebene FSP sind als zurück vorbelegt. Fehlt etwas, wird die Anzahl angepasst. MatBew zieht
das fehlende Zubehör dann am Gerät ab und vermerkt es im Kommentar des Materials (z. B.
„04.12.2026 Rücknahme A-2026-0003 (Gefr Funk): 1 FSP fehlt“).

Alle Listen stehen unter **Übersichten → Ausgabelisten**. Mit dem Druckersymbol in jeder Zeile wird eine Liste
erneut gedruckt, ohne sie zu öffnen.

### Neu unterschreiben

Nach Ablauf der Frist (Standard 6 Wochen) muss die Materialausgabeliste neu unterschrieben werden.

1. Eine Woche vorher erscheint die Liste auf der Startseite unter **Heute zu tun**, oben unter
   **Hinweise** („1 Liste läuft bald ab“) und unter **Übersichten** in der Ansicht „Läuft ab“.
2. Auf der Liste **Neu unterschreiben** wählen. Alle offenen Zeilen sind angehakt; Material, das
   bald zurückkommt, abwählen. Frist und Einheit/Teileinheit lassen sich anpassen.
3. MatBew legt eine **neue Ausgabeliste** mit demselben Material, denselben Empfängern und demselben
   Zubehör an und druckt sie. In der alten Liste stehen die übernommenen Zeilen als „neu
   unterschrieben: A-…“. Nicht gewähltes Material bleibt dort offen.

**Mehrere Listen zusammenfassen:** Unter **Übersichten → Ausgabelisten** die Listen links anhaken und
**Zusammenfassen und neu unterschreiben** wählen. Das gewählte Material aller markierten Listen
kommt in **eine** neue Ausgabeliste, die alten Listen verweisen darauf. Die neue Liste nennt alle
bisherigen Listen („zusammengefasst aus A-…, A-…“).

Frist (in Wochen) und Vorlauf der Erinnerung (in Tagen) stehen unter **Einstellungen → Allgemein**.

## Offen je Empfänger und Bestandsnachweis

**Offen je Empfänger** (Menü **Übersichten**) listet alle Empfänger, die noch Material haben, mit Anzahl
und abgelaufenen Fristen. Ein Klick zeigt alles Offene dieses Empfängers aus allen Ausgabelisten
und Leihen. **Zum Abhaken drucken** erzeugt eine A4-Liste mit Kästchen und Unterschriftsfeldern
für die Rückgabe. Personen werden dafür nicht gespeichert: Grundlage ist der Empfänger, der in den
Zeilen steht (Groß-/Kleinschreibung egal).

Der **Bestandsnachweis** steht in der Materialliste. Gedruckt wird das Material, das die Filter der
Liste zeigen (ohne Ausgemustertes, außer es ist ausdrücklich gefiltert). Gegliedert wird nach
Kategorie, Fahrzeug oder Lagerort, wahlweise mit einer Spalte „Vorhanden“ zum Abhaken. Je Position
stehen Menge, Zustand bzw. Verbleib (z. B. „Ausgegeben (MAL): OFw Krüger (A-2026-0006)“) und Lagerort
darauf, unten zwei Unterschriftsfelder.

## Prüfungen

Prüfarten (z. B. „Sichtprüfung alle 6 Monate“) legen Administratoren unter **Einstellungen →
Stammdaten** an. Am Gerät stehen die Prüfungen mit letztem und nächstem Termin.

Die Seite hat drei Reiter:

- **Fällig**: alle Prüfungen, die überfällig sind oder in 30 bzw. 90 Tagen fällig werden (Auswahl
  **Zeitraum**), filterbar nach Prüfart, Fahrzeug und Kategorie. **Prüfliste drucken** gibt die
  Liste zum Abarbeiten aus.
- **Prüfen (Scan)**: Prüfart wählen, dann die Geräte nacheinander scannen oder im Feld „Scannen oder
  suchen“ eintippen. Jedes Gerät wird mit dem
  gewählten Datum als **bestanden** eingetragen, der nächste Termin aus der Frist berechnet. Bei
  **nicht bestanden** kommt das Gerät in die Instandsetzung und der Mangel in den Kommentar. Ein
  zweiter Scan desselben Geräts am selben Tag wird nicht doppelt gezählt. Versehen lassen sich
  zurücknehmen.
- **Prüfprotokoll**: alle durchgeführten Prüfungen eines Zeitraums mit Ergebnis, Prüfer und nächstem
  Termin, als A4-Ausdruck mit Unterschriftsfeldern oder als PDF.

„Prüfung durchgeführt“ auf der Materialseite trägt ebenfalls ins Prüfprotokoll ein.

## Werkstatt

Bei der Abgabe in der Werkstatt gibt es einen Übergabebeleg. MatBew hält Abgabe, Beleg und Rückkehr
fest. Beides geschieht auf **einer** Seite (**Werkstatt → Abgabe & Rückkehr**): Ein Gerät, das in
der Werkstatt ist, kommt beim Scan in die Rückkehr, jedes andere in die Abgabe. **Buchen** bucht
beides auf einmal.

1. Geräte scannen (oder auf der Materialseite **Weitere → An Werkstatt abgeben**) und je Gerät den
   Mangel eintragen. Steht das Gerät schon auf Instandsetzung, wird der letzte Kommentar
   vorgeschlagen.
2. Werkstatt und Auftragsnummer der Werkstatt eintragen (beides optional) und den **Übergabebeleg**
   hinterlegen: mit der Webcam fotografieren (auch mehrere Seiten) oder als Datei wählen (PDF,
   JPEG, PNG, z. B. vom Dokumentenscanner). Höchstens 8 MB je Datei, 30 Belege je Auftrag.
3. **An Werkstatt übergeben**: MatBew legt den Auftrag `W-2026-0001` an, die Geräte stehen auf
   Instandsetzung.
4. Kommen die Geräte zurück: auf derselben Seite scannen (oder am Auftrag **Rückkehr erfassen**,
   dann stehen alle offenen Geräte schon in der Liste) und je Gerät **instand gesetzt** (wieder
   verfügbar) oder **nicht instandsetzbar** (ausgemustert) wählen. Sind alle Geräte zurück, ist der
   Auftrag abgeschlossen.

Am Auftrag lassen sich jederzeit weitere Geräte und Belege (auch Rückgabebelege oder Berichte der
Werkstatt) hinzufügen. Die Materialseite zeigt den Werkstattverlauf mit den Belegen. Bilder werden
in MatBew angezeigt und gedruckt, PDF-Belege öffnet MatBew im PDF-Programm des Rechners. Die Belege
liegen in der Datenbank und sind damit in jeder Sicherung enthalten.

## Leihe

Eine Leihe (z. B. an eine andere Einheit) ist selten und braucht keinen eigenen Beleg. Auf
**Ausgabe & Rücknahme** genügt der Schalter **Leihe (Entleiher und Rückgabedatum)**:

1. **Entleiher** (Pflicht, Vorschläge aus früheren Einträgen) und **Rückgabe bis** (Pflicht,
   vorbelegt mit 14 Tagen) eintragen. Sie ersetzen die 6-Wochen-Frist der Ausgabeliste.
2. Material scannen oder suchen. Verbrauchsmaterial kann nicht verliehen werden.
3. **Leihe buchen** und die normale **Materialausgabeliste** drucken und unterschreiben lassen.

Eine Leihe hat einen eigenen Nummernkreis (`L-2026-0001`, Präfix unter **Einstellungen →
Allgemein**) und ist überall am Kennzeichen **Leihe** zu erkennen. Leihen stehen zusammen mit den
Ausgabelisten unter **Übersichten → Ausgabelisten** (Filter „Leihen“) und bleiben dort änderbar, auch
der Entleiher. Die Rücknahme läuft wie bei einer Ausgabe per Scan. Abgelaufene Leihen erscheinen auf
der Startseite und unter **Hinweise**.

## Vormerkungen

Steht schon fest, dass Material an einem späteren Tag ausgegeben oder verliehen wird, lässt es sich
**vormerken**. Das Material bleibt bis dahin in der Kammer und **verfügbar**; es wird nur als
**Vorgemerkt** gekennzeichnet (z. B. „Vorgemerkt 14.12.“). Gebucht wird erst bei der Ausgabe.

**Vormerken:** Auf **Ausgabe & Rücknahme** bei **Ausgabe am** (mit Schalter Leihe: **Leihe ab**)
einen späteren Tag wählen – aus „Ausgabe buchen“ wird dann **Vormerken**. Alternativ auf der
Materialseite **Vormerken** oder unter **Übersichten → Vormerkungen** „Ausgabe vormerken“ bzw.
„Leihe vormerken“. Material wird wie gewohnt gescannt, Empfänger und Zubehör je Zeile lassen sich schon
eintragen.

- Der Ausgabetag ist Pflicht. Bei einer Ausgabe ist **Voraussichtlich zurück** freiwillig, bei einer
  Leihe ist **Rückgabe bis** Pflicht.
- Dasselbe Gerät kann nicht zweimal für überschneidende Zeiträume vorgemerkt werden (ohne
  Rückgabedatum zählt nur der Ausgabetag). Bei Mengenartikeln dürfen Vormerkungen für denselben
  Zeitraum zusammen nicht mehr als den Bestand umfassen.
- Wird vorgemerktes Material vorher normal ausgegeben oder verliehen, warnt MatBew und fragt nach.
  Die Vormerkung bleibt bestehen; das Material muss bis zum Ausgabetag zurück sein.
- Vorgemerktes Material kann nicht ausgemustert oder gelöscht werden, solange die Vormerkung offen
  ist.

**Wo man es sieht:** Materialliste und Materialseite (Kennzeichen „Vorgemerkt“, Filter „Vorgemerkt“,
Karte mit der Vormerkung), Startseite (Kennzahl, „Heute zu tun“ und „Nächste Termine“), Kalender
(eigener Filter „Vormerkungen“, auch im Druck), **Hinweise** in der Kopfleiste (heute oder morgen
auszugeben bzw. nicht abgeholt) und **Übersichten → Vormerkungen**. Bei der Rücknahme eines vorgemerkten Geräts weist MatBew darauf hin,
es bereitzulegen.

**Ausgeben:** Auf der Startseite unter „Heute zu tun“, unter **Vormerkungen**, im Kalender oder an
der Vormerkung **Jetzt ausgeben** wählen.
Die Liste ist mit allen Angaben vorbelegt. Jedes Gerät wird zur Bestätigung gescannt („2 von 3
gescannt“). Ein anderes Gerät **derselben Kategorie** ersetzt ein noch nicht gescanntes, Empfänger
und Zubehör bleiben. Wurde nicht alles gescannt, fragt MatBew nach. Nach dem Buchen wird wie
gewohnt die Materialausgabeliste gedruckt; die Vormerkung gilt als
**ausgegeben** und verweist auf die Ausgabe.

Wird eine Vormerkung am Ausgabetag nicht abgeholt, steht sie als **nicht ausgegeben** beim heutigen
Tag im Kalender und oben unter **Hinweise**, bis sie ausgegeben, auf einen anderen Tag geändert oder
**storniert** wird. Vormerkungen haben einen eigenen Nummernkreis (`VM-2026-0001`); Anlegen, Ändern,
Stornieren und Ausgeben stehen im Änderungsprotokoll (Bereich „Ausgabe, Leihe und Vormerkung“).

## Kalender

Der **Kalender** fasst alles mit Datum zusammen:

- **Termine**: mit oder ohne Uhrzeit, auch über mehrere Tage, mit Ort, Notiz und Farbe. Ein Termin
  kann sich wiederholen: täglich, alle N Wochen an gewählten Wochentagen, monatlich (am selben Tag
  oder z. B. „am 2. Dienstag“) oder jährlich, ohne Ende, bis zu einem Datum oder für eine Anzahl
  Termine.
- **Fristen** (automatisch): Ausgabelisten, die neu unterschrieben werden müssen, Leihen mit
  Rückgabedatum und fällige Prüfungen – je Tag zusammengefasst, z. B. „Sichtprüfung: 5 Geräte“.
  Was schon überfällig ist, steht beim heutigen Tag.
- **Vormerkungen** (automatisch): am Ausgabetag, mit **Jetzt ausgeben** ab dem Ausgabetag. Nicht
  abgeholte Vormerkungen stehen beim heutigen Tag.
- **Feiertage**: gesetzliche Feiertage, ohne Internet berechnet. Vorgabe sind die bundesweiten
  Feiertage, das Bundesland wird unter **Einstellungen → Allgemein** gewählt.

Ein Klick auf einen Tag zeigt rechts alle Einträge mit Links zu den Ausgabelisten und den fälligen
Geräten. Die **Liste** zeigt vier Wochen am Stück. Oben lässt sich auswählen, was angezeigt wird
(Termine, Ausgabelisten, Leihen, Vormerkungen, Prüfungen, Feiertage). **Monat drucken** gibt den Monat auf A4 quer
aus, **Liste drucken** die Termine auf A4 hoch, beides auch als PDF.

Termine anlegen und ändern dürfen **Administratoren**, alle anderen sehen den Kalender. Bei einer
Terminreihe fragt MatBew, was sich ändern soll: **nur dieser Termin** (z. B. verschieben oder
absagen), **dieser und alle folgenden** (z. B. neue Uhrzeit ab sofort) oder **alle Termine der
Reihe**. Abgesagte Termine lassen sich wiederherstellen. Jede Änderung steht im Änderungsprotokoll.

Ein Termin kann mit einer **Prüfung** (Prüfart, optional Fahrzeug und Kategorie) oder einer
**Inventur** (Lagerort) verknüpft werden. Am Termin erscheint dann **Jetzt prüfen** bzw. **Inventur
beginnen**. Mit **Erinnerung** (z. B. 1 Tag vorher) erscheint der Termin vorab oben unter
**Hinweise**; Termine des heutigen Tages stehen dort und auf der Startseite unter „Heute zu tun“.

## Zustände und Kommentar

| Zustand | Bedeutung |
| --- | --- |
| Verfügbar | im Lager, kann ausgegeben oder verliehen werden |
| Ausgegeben (MAL) | mit Materialausgabeliste ausgegeben |
| Leihe | verliehen (Ausgabe mit Schalter „Leihe“, Entleiher und Rückgabedatum) |
| Instandsetzung | defekt oder in Reparatur, kann nicht ausgegeben werden |
| Ausgemustert | nicht mehr im Bestand, bleibt im Verlauf erhalten |

„Ausgegeben (MAL)“ und „Leihe“ ergeben sich aus den Buchungen. **Vorgemerkt** ist kein eigener
Zustand, sondern ein zusätzliches Kennzeichen: Das Gerät ist verfügbar und für einen späteren Tag
vorgemerkt (siehe [Vormerkungen](#vormerkungen)). Instandsetzung und Ausgemustert
werden auf der Materialseite unter **Weitere → Zustand ändern** gesetzt. Die Materialliste zeigt unter
„Alle Zustände“ alles außer ausgemustertem Material. Ausgemustertes erscheint nur, wenn der Filter
„Ausgemustert“ gewählt ist. (Bis Version 0.2 gab es „Defekt“ und „In Reparatur“; beides ist jetzt
„Instandsetzung“.)

Der **Kommentar** steht oben auf der Materialseite und lässt sich dort direkt ändern, z. B. „Display
hat einen Sprung“. Er erscheint auch in der Materialliste und ist durchsuchbar. Wird bei der
Rücknahme **Mangel** angehakt, hängt MatBew den Mangel mit Datum, Ausgabe und Empfänger an den
Kommentar an und setzt das Material auf Instandsetzung.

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
