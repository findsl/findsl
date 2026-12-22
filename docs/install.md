# Installation

FinDSL wird in mehreren Varianten ausgeliefert. Wähle die für deinen
Anwendungsfall passende.

## Übersicht

| Variante | Zielgruppe | Bezugsquelle |
|---|---|---|
| **VS Code Extension** | Steuerberater\:innen, Anwender\:innen | [GitHub Releases](https://github.com/findsl/findsl/releases) / [Open VSX](https://open-vsx.org/extension/devtank42/findsl) |
| **IntelliJ-/JetBrains-Plugin** | Anwender\:innen von JetBrains-IDEs ab 2024.2 | [GitHub Releases](https://github.com/findsl/findsl/releases) |
| **Natives CLI-Binary** | Kommandozeilen-Nutzung, CI-Skripte | [GitHub Releases](https://github.com/findsl/findsl/releases) |
| **npm-Pakete** | Entwickler\:innen, eigene Tooling-Pipelines | `npm install @findsl/cli` |

> **Hinweis zur Java-Runtime:** Es gibt **kein** separates Maven-Central-
> Artefakt. Das CLI emittiert die Runtime-Quellen
> (`org/findsl/runtime/*.java`) bei jedem `findsl codegen --lang java`
> direkt ins Ausgabeverzeichnis — der Output ist damit ein vollständig
> autonomes Java-Projekt ohne externe Dependency. Siehe Abschnitt
> [Java-Codegen-Output](#java-codegen-output).

---

## VS Code Extension

Die Erweiterung `devtank42.findsl` enthält den Sprachserver. Ein separates CLI
ist für den Editorbetrieb optional.

1. Die VSIX-Datei von [GitHub Releases](https://github.com/findsl/findsl/releases)
   herunterladen und im Downloadverzeichnis installieren. Dabei `<version>`
   durch die gewünschte Versionsnummer ersetzen.
   ```bash
   code --install-extension findsl-<version>.vsix
   ```
2. Eine Testdatei wie [kst.test.findsl](../examples/kst/kst.test.findsl)
   zusammen mit dem zugehörigen Modul öffnen.
3. Über einem `prüfe`-Block die Tests starten und das Ergebnis kontrollieren.

In Editoren mit [Open VSX](https://open-vsx.org/extension/devtank42/findsl),
zum Beispiel VSCodium, kannst du direkt nach `devtank42.findsl` suchen. Im
VS Code Marketplace gibt es die Erweiterung nicht. In VS Code installierst du für
ein Update die neue VSIX-Datei auf demselben Weg.

---

## IntelliJ-/JetBrains-Plugin

Voraussetzung ist IntelliJ IDEA oder eine andere JetBrains-IDE ab 2024.2. Das
Plugin baut auf [LSP4IJ](https://github.com/redhat-developer/lsp4ij) auf. Bei
der Installation aus einer Datei wird LSP4IJ nicht automatisch mitinstalliert.

1. **Einstellungen → Plugins → Marketplace** öffnen, nach `LSP4IJ` suchen und
   das Plugin installieren.
2. `findsl-intellij-<version>.zip` von
   [GitHub Releases](https://github.com/findsl/findsl/releases) herunterladen.
   Die Datei nicht entpacken.
3. **Einstellungen → Plugins → ⚙ → Plugin von Festplatte installieren…**
   wählen, die ZIP-Datei auswählen und die IDE neu starten.
4. Eine `.findsl`-Datei öffnen. Beim ersten Mal lädt das Plugin den
   Sprachserver vom passenden GitHub-Release und prüft ihn per SHA-256.

Das FinDSL-Plugin gibt es nur als Download, nicht im JetBrains Marketplace. Für
ein Update die neue ZIP-Datei auf demselben Weg installieren.

**Umstieg von 1.2.0:** Das Plugin hat eine neue ID. Entferne vorher das alte
Plugin „FinDSL" unter **Einstellungen → Plugins → Installiert**, sonst sind
beide aktiv.

Ohne Zugriff auf GitHub trägst du unter **Einstellungen → FinDSL** die Pfade
zu Sprachserver und CLI ein. Für Linux auf ARM64 gibt es keine fertigen
Binaries. Dort müssen beide selbst gebaut und ebenso eingetragen werden.

---

## Natives CLI-Binary

Vorgefertigte Binaries für macOS, Linux und Windows liegen auf
[GitHub Releases](https://github.com/findsl/findsl/releases).

### Linux

```bash
# Beispiel: x64
curl -L -o findsl.tar.gz \
  https://github.com/findsl/findsl/releases/latest/download/findsl-<version>-linux-x64.tar.gz
tar -xzf findsl.tar.gz
sudo mv findsl-*/findsl /usr/local/bin/
findsl --help
```

**Signatur prüfen (empfohlen):** das Tarball ist mit dem FinDSL-Maintainer-
GPG-Key signiert.

```bash
gpg --recv-keys --keyserver keys.openpgp.org <KEY_ID>
curl -L -o findsl.tar.gz.asc \
  https://github.com/findsl/findsl/releases/latest/download/findsl-<version>-linux-x64.tar.gz.asc
gpg --verify findsl.tar.gz.asc findsl.tar.gz
```

### macOS — unsigniert, manueller Erstausführung-Schritt

> ⚠️ Die macOS-Binaries sind **nicht** von Apple notarisiert. Beim ersten
> Ausführen meldet macOS **„Apple konnte nicht verifizieren, dass „findsl"
> frei von Schadsoftware ist, die deinen Mac beschädigen oder deine
> Privatsphäre gefährden könnte."** Das ist erwartet — der Workaround ist
> einmalig pro Binary nötig.

1. Tarball entpacken:
   ```bash
   curl -L -o findsl.tar.gz \
     https://github.com/findsl/findsl/releases/latest/download/findsl-<version>-darwin-arm64.tar.gz
   tar -xzf findsl.tar.gz
   sudo mv findsl-*/findsl /usr/local/bin/
   ```
2. Beim **ersten Aufruf** Quarantäne-Attribut entfernen:
   ```bash
   xattr -d com.apple.quarantine /usr/local/bin/findsl
   ```
   _Alternative ohne Terminal (aktuelles macOS):_ Binary einmal starten
   (wird blockiert), dann **Systemeinstellungen → Datenschutz & Sicherheit**
   öffnen — ganz unten erscheint „findsl wurde blockiert…" →
   **„Trotzdem öffnen"**; beim erneuten Start „Öffnen" bestätigen. macOS
   merkt sich die Freigabe.

   > Hinweis: Der frühere Finder-Trick „Rechtsklick → Öffnen" wurde ab
   > macOS 15 (Sequoia) entfernt — dort führt nur noch der Weg über die
   > Systemeinstellungen (oder `xattr` oben).

3. Verifizieren:
   ```bash
   findsl --help
   ```

**Warum unsigniert?** Apple verlangt für Notarisierung eine kostenpflichtige
Developer-ID-Mitgliedschaft. FinDSL ist ein freies Projekt — wir verzichten
bewusst auf diese laufende Gebühr. Wer einer signierten Variante mehr traut,
kann die [`@findsl/cli`-npm-Variante](#npm-paket) wählen (npm signiert mit
Sigstore-Provenance).

### Windows — unsigniert, SmartScreen-Hinweis

> ⚠️ Die Windows-`.exe` ist **nicht** Authenticode-signiert. SmartScreen
> warnt **„Der Computer wurde durch Windows geschützt"** — die Datei
> ist trotzdem ausführbar.

1. `findsl-<version>-windows-x64.zip` herunterladen, entpacken.
2. `findsl.exe` ausführen → SmartScreen-Dialog erscheint.
3. **„Weitere Informationen"** anklicken → **„Trotzdem ausführen"**.
4. Optional: `findsl.exe` in einen Pfad-Ordner kopieren (z. B.
   `%USERPROFILE%\bin`).

**Warum unsigniert?** Authenticode-Zertifikate kosten 200-400 €/Jahr. Wer
eine Bestätigung der Integrität möchte, prüft die `SHA256SUMS`-Datei aus
dem GitHub Release:

```powershell
Get-FileHash findsl-<version>-windows-x64.zip -Algorithm SHA256
# Hash mit Eintrag in SHA256SUMS vergleichen
```

`SHA256SUMS.asc` ist GPG-signiert — die Authentizität der Hashes lässt
sich damit unabhängig prüfen.

---

## npm-Paket

Die npm-CLI läuft mit Node.js 22 (ab 22.22.2), 24 (ab 24.15.0) und ab 26.

> **Version 1.3.0 nicht über npm installieren.** `@findsl/cli` und
> `@findsl/core` brechen dort mit „Maximum call stack size exceeded" ab. Ab
> 1.3.1 ist das behoben. Die nativen Binaries und die VSIX-Datei von 1.3.0 sind
> nicht betroffen.

```bash
# Global als CLI
npm install -g @findsl/cli
findsl --help

# Als Projekt-Abhängigkeit
npm install @findsl/cli
npx findsl --help
```

Die npm-Pakete sind mit **Sigstore-Provenance** signiert
(SLSA Level 3) — npm verifiziert die Herkunft (GitHub-Repo + Commit-SHA)
automatisch beim Install.

Sigstore-Provenance manuell prüfen:
```bash
npm view @findsl/cli --json | jq '.dist.attestations'
```

---

## Java-Codegen-Output

Für JVM-Projekte, die aus FinDSL generierten Java-Code einbinden.

```bash
findsl codegen examples/kst -l java -o src/main/java
```

Das CLI schreibt **zwei Arten** von Dateien:

1. **Generat-Module** — pro `*.findsl` ein Interface + Impl-Klasse. Der
   Package-Pfad spiegelt die Unterverzeichnisse des angegebenen Ordners. Aus
   `examples/kst/kst.findsl` entstehen mit dem Befehl oben `Kst.java` und
   `KstImpl.java` direkt in `src/main/java`. Mit `examples` als Ordner liegen
   sie in `src/main/java/kst`.
2. **Runtime-Quellen** — `src/main/java/org/findsl/runtime/*.java`
   (17 Dateien, JDK-only, keine externen Dependencies).

Der Output ist ein **autonomes Java-Projekt** — kein `findsl-runtime`-JAR
aus Maven Central nötig. Einfach mit `javac` oder Gradle/Maven kompilieren:

```bash
# Reines javac
javac -d build $(find src/main/java -name '*.java')

# Gradle: kein zusätzlicher dependency-Eintrag nötig
./gradlew compileJava
```

**Eigenschaften:**

- **Air-gapped** — kein Netzwerk beim Build des Generats nötig.
- **Lockstep** — CLI-Version und mit-emittierte Runtime sind per Definition
  gleich. Mismatch unmöglich.
- **Auditierbar** — die Runtime liegt sichtbar im Projekt, kann mit-geprüft
  werden (relevant für Finanzverwaltung/Steuer-Audits).
- **Idempotent** — wiederholtes `findsl codegen` überschreibt die Runtime-
  Dateien, kein Drift.

**Bekannte Einschränkung:** der Package-Name `org.findsl.runtime` ist fest
verdrahtet (keine `--runtime-package`-Option). Bei mehreren FinDSL-Generaten
ins selbe Projekt landet die Runtime im identischen Verzeichnis und wird
beim zweiten Lauf überschrieben — kein Compile-Konflikt.

---

## Umstieg von 1.2.0

Direkt auf 1.3.1 oder neuer wechseln. Diese Änderungen können bestehende
Projekte betreffen:

- **Aufzählungswerte importieren.** Werte aus einer anderen Datei müssen einzeln
  im `verwende` stehen. Der Import der Aufzählung allein genügt nicht mehr. Bisher
  galten unbekannte großgeschriebene Namen still als Aufzählungswert, jetzt sind
  sie ein Fehler.
  ```findsl
  verwende { Rechtsform, Verein, Gesellschaft } aus "./rechtsform"
  ```
- **`codegen` lehnt fehlerhafte Dateien ab.** Es gelten dieselben Fehler wie bei
  `findsl parse`.
- **Neue Mindestversion für Node.js.** `@findsl/cli`, `@findsl/core` und
  `@findsl/lsp` brauchen Node.js 22.22.2, 24.15.0 oder ab 26.
- **Interne Pfade von `@findsl/core`.** `docgen/math.js` und `docgen/quelle.js`
  liegen jetzt unter `language/`, `language/findsl-commands.js` unter `server/`.
  Stabil ist nur der neue Einstieg
  `import { loadProject } from '@findsl/core'`, siehe
  [README](../packages/core/README.md).
- **`@findsl/editor` nutzt Monaco 41.** Pakete und Vite-Konfiguration wie im
  [README](../packages/editor/README.md) anpassen.
- **IntelliJ-Plugin neu installieren.** Es hat eine neue ID, siehe
  [oben](#intellij-jetbrains-plugin).

---

## Versionierung

Alle Artefakte werden im **Lockstep** veröffentlicht — eine
FinDSL-Version `X.Y.Z` bedeutet, dass `@findsl/core@X.Y.Z`,
`@findsl/cli@X.Y.Z`, das `.vsix`, das IntelliJ-Plugin und das Native-Binary
zueinander passen. Mischen ist nicht
unterstützt.

Für Details zum Release-Prozess siehe [RELEASING.md](../RELEASING.md).
