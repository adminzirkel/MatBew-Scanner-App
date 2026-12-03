# MatBew – Materialbewirtschaftung mit QR-Etiketten

Windows-Programm zum Verwalten, Ausgeben und Zurücknehmen von Material. Jedes Materialstück
bekommt ein Etikett mit einem einmaligen QR-Code; ausgegeben und zurückgenommen wird per
Scanner (USB-Kabel oder Bluetooth). Die Daten liegen zentral auf einem Server-PC und werden
automatisch gesichert.

## Funktionen

- **Material**: Bezeichnung, Kategorie, Lagerort, Hersteller, Modell, Seriennummer, Inventarnummer,
  Anschaffung, Preis, Prüftermin, Foto, Notizen und frei definierbare Zusatzfelder. Einzelstücke
  oder Mengenartikel mit Mindestbestand, auch Verbrauchsmaterial.
- **QR-Codes**: `MB1.` + 10 Zeichen. Jeder Code wird nur einmal vergeben, auch nicht nach dem
  Löschen eines Materials oder dem Ersatz eines Etiketts. Der Server prüft dafür gegen ein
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
- **Übersichten**: Startseite mit Kennzahlen; außerdem offene, überfällige und unsignierte
  Ausgaben, eine Bewegungsliste (alle Aus- und Rückgaben, Export als CSV) und Personen samt
  ausgeliehenem Material.
- **Benutzer und Rechte**:
  - Rollen: Administrator, Lager (Ausgabe & Pflege), Nur lesen.
  - Sperre nach Fehlversuchen, automatische Abmeldung, Änderungsprotokoll.
- **Datensicherung**:
  - Automatisch, beim Beenden und auf Knopfdruck, wahlweise verschlüsselt.
  - Optional in einen zweiten Ordner, z. B. ein NAS.
  - Wiederherstellen direkt im Programm.

## Installation

1. Die Installationsdatei `MatBew-Setup-<Version>.exe` laden:
   GitHub → **Actions** → „Windows-Programm“ → neuester Lauf → Artefakt **MatBew-Windows**.
2. Installieren. Die Datei ist nicht signiert, daher meldet Windows einen „Unbekannten Herausgeber“:
   **Weitere Informationen → Trotzdem ausführen**.
3. Beim ersten Start fragt MatBew nach der Betriebsart.

### Server-PC (Daten liegen hier)

Einen PC wählen, der während der Arbeitszeit läuft, z. B. im Lager oder im Büro.

1. Beim ersten Start **„Dieser PC speichert die Daten“** wählen. Standard-Datenordner:
   `C:\ProgramData\MatBew\Daten`.
2. Organisation und Administrator-Konto anlegen.
3. Für weitere Arbeitsplätze **Einstellungen → Server & Netzwerk → Netzwerkzugang einschalten**.
   Port ist standardmäßig `47800`.
4. Wenn Windows fragt, den Zugriff **nur für private Netzwerke / Domänennetzwerke** zulassen.
   Alternativ in der Windows-Firewall eine eingehende Regel für TCP-Port 47800 anlegen.
5. Adresse und **Fingerabdruck** des Zertifikats notieren. Beides steht auf derselben Seite.

### Weitere Arbeitsplätze

1. Beim ersten Start **„Mit einem MatBew-Server verbinden“** wählen.
2. Die Server-Adresse eingeben, z. B. `192.168.1.20:47800` oder `lager-pc:47800`.
3. Den angezeigten Fingerabdruck mit dem am Server-PC vergleichen und bestätigen.
4. Mit dem eigenen Benutzerkonto anmelden.

Die Verbindung ist verschlüsselt (HTTPS). Der Arbeitsplatz vertraut ausschließlich dem
bestätigten Zertifikat und lehnt jedes andere ab, auch wenn ein fremder Rechner dieselbe Adresse
übernimmt.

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
- Arbeitsplätze verbinden sich nur über HTTPS mit festgelegtem Zertifikat.
- Die Oberfläche darf keine Verbindungen ins Internet aufbauen.

**Sicherungen** werden unter **Einstellungen → Sicherung** eingerichtet:

- Eine automatische Sicherung im eingestellten Abstand ist Standard: alle 24 Stunden, die
  neuesten 30 bleiben erhalten.
- Zusätzlich wird bei jedem Beenden des Server-PCs gesichert.
- Mit einem **Sicherungspasswort** werden die Sicherungen mit AES-256-GCM verschlüsselt. Ohne das
  Passwort lassen sie sich nicht wiederherstellen, also bitte sicher aufbewahren.
- Ein **zweiter Ordner** kann eingestellt werden, z. B. ein Netzlaufwerk/NAS oder ein USB-Laufwerk.
- Jede Sicherung wird nach dem Schreiben geprüft.
- Wiederherstellen geht im Programm. Vorher wird der aktuelle Stand automatisch gesichert.

**Empfehlungen:**

- **3-2-1-Regel**: 3 Kopien auf 2 verschiedenen Datenträgern, 1 davon außer Haus. Zum Beispiel
  Server-PC, NAS und ein regelmäßig getauschtes USB-Laufwerk oder ein Cloud-Speicher, der die
  verschlüsselten Sicherungen erhält.
- Am Server-PC **BitLocker** einschalten, damit die Daten bei Diebstahl nicht lesbar sind.
- Den Datenordner nicht in einem Synchronisationsordner (OneDrive, Dropbox …) ablegen, sondern nur
  die Sicherungen dorthin kopieren.
- Ab und zu eine Wiederherstellung auf einem Test-PC ausprobieren.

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
npm run desktop:smoke   # Programmtest: Server-PC + Arbeitsplatz (unter Linux: xvfb-run -a …)
npm run icons           # Programmsymbol aus public/favicon.svg erzeugen
```

Die Windows-Installationsdatei entsteht in GitHub Actions (`.github/workflows/desktop.yml`).
Dort wird das fertig gepackte Programm vor dem Hochladen getestet.
