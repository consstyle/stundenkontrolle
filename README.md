# Stundenkontrolle

Vergleicht die verrechneten Stunden der Subunternehmer mit der Excel-Stundenliste und erstellt Regie-Rapporte direkt aus der Stundenliste. Das Programm läuft lokal auf dem eigenen Windows-PC: Rechnungen und Excel-Listen verlassen den Computer nicht.

## Installieren

1. Unter [Releases](https://github.com/consstyle/stundenkontrolle/releases/latest) die Datei `Stundenkontrolle-Setup.zip` herunterladen.
2. ZIP-Datei ganz entpacken (Rechtsklick, «Alle extrahieren»).
3. Doppelklick auf `Installieren.cmd`.
4. Das Programm startet über das Symbol «Stundenkontrolle» auf dem Desktop oder im Startmenü.

Es braucht keine Administratorrechte. Installiert wird nach `%LOCALAPPDATA%\Programs\Stundenkontrolle`.

## Aktualisieren

Nichts zu tun: Bei jedem Start holt das Programm die neuste Version aus diesem Repository, sofern Internet vorhanden ist. Ohne Internet startet es mit der installierten Version. Dabei wird nur Programmcode heruntergeladen, es wird nichts hochgeladen.

Ändern sich die mitgelieferten Bibliotheken, braucht es einmalig das neue Setup aus den Releases.

## Funktionen

- Eine oder mehrere Rechnungen (PDF, Bild, Screenshot) gegen die Stundenliste prüfen, pro verrechnetem Zeitraum.
- Übersicht über alle Rechnungen mit Total und Warnung, wenn dieselben Tage in zwei Rechnungen stehen.
- Regie-Rapport pro Woche aus der Stundenliste, zum Drucken oder als PDF.
- Jede Zahl mit Quellenangabe (Datei, Blatt, Zeilen).

## Entwicklung

```
npm install
npm start
```

Danach läuft die App unter http://localhost:3210. Das Setup-Paket entsteht mit `node instalador/construir.mjs`.
