# @findsl/cli

Kommandozeilen-Werkzeug für **FinDSL** — der DSL für ausführbare, prüfbare
Modelle des deutschen Steuerrechts.

## Installation

```bash
npm install -g @findsl/cli      # global → Befehl `findsl`
# oder ohne Installation:
npx @findsl/cli <befehl>
```

## Befehle

| Befehl | Zweck |
|---|---|
| `findsl parse <ziele…>` | `.findsl`-Dateien parsen + validieren |
| `findsl test <ziele…>` | `prüfe`-Blöcke ausführen (Akzeptanztests, bit-genau) |
| `findsl docgen <ziele…> -f pdf\|html\|md` | Aggregierte Dokumentation erzeugen |
| `findsl codegen <ziele…> --lang java\|ts\|js` | Zielsprachencode generieren |
| `findsl papgen <ziele…>` | Programmablaufpläne (DIN 66001) erzeugen |

`<ziele…>` sind Dateien, Verzeichnisse oder Globs. `findsl <befehl> --help`
zeigt die Optionen je Befehl. Der generierte Java-Code ist autonom (Runtime
wird mit ausgeliefert, keine externe Dependency).

### Projektverzeichnis

`verwende … aus "…"` darf nur Dateien im Projektverzeichnis laden. Bei `parse`
und `test` ist das die Angabe von `--root <verzeichnis>`. Ohne `--root` gilt das
Arbeitsverzeichnis, wenn das Ziel darin liegt, sonst das Verzeichnis des Ziels.
Bei `codegen` gilt immer das angegebene Basisverzeichnis. Symbolische Links
werden vor der Prüfung aufgelöst.

### Exit-Codes

| Code | Bedeutung |
|---|---|
| `0` | Alles in Ordnung. Warnungen ändern den Code nicht. |
| `1` | Mindestens ein Ziel fehlt oder ist fehlerhaft, ein Testfall ist nicht bestanden, oder eine Option hat einen ungültigen Wert. |
| `2` | Nur `test`: unbekannter Wert für `--reporter`. |

`docgen` und `papgen` schreiben nichts, wenn eine der Dateien Syntaxfehler
enthält. Andere Fehler melden sie als Warnung.

## Lizenz

EUPL-1.2 — Teil des [findsl/findsl](https://github.com/findsl/findsl)-Monorepos.
