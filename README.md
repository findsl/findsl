# FinDSL

Eine domänenspezifische Sprache für die deutsche steuerliche Finanzverwaltung.

**Hintergründe, Doku und Beispiele: [findsl.org](https://findsl.org).**

## Idee

FinDSL ist eine **funktionale, getypte DSL**, um steuerliche Berechnungen aus den
Gesetzestexten formal und deklarativ zu beschreiben. Aus einer FinDSL-Quelle
entstehen ein Interpreter-Lauf, **Zielsprachencode** (Java, TypeScript,
JavaScript), generierte **Dokumentation** (PDF/HTML) und ein
**DIN-66001-Diagramm**.

Vollständige Sprachreferenz: [`SPEC.md`](SPEC.md).

## Editoren & Installation

Die [Installationsanleitung](docs/install.md) beschreibt die veröffentlichten
Pakete für VS Code und die Kommandozeile. Zum Bauen aus dem Quellcode wird
Node.js 26 wie in der CI empfohlen. Alle Befehle im Projektstamm ausführen.

**VS Code / VSCodium** (`apps/vscode`) · [Funktionen](https://findsl.org/werkzeuge/vscode/)

```bash
npm ci
npm run dist
```

Das Projekt in VS Code öffnen und den Extension Host mit F5 starten.
In `examples/kst/kst.test.findsl` einen Prüfblock über die Schaltfläche
oberhalb von `prüfe` ausführen.

**JetBrains-IDEs** (`apps/intellij`, via [LSP4IJ](https://github.com/redhat-developer/lsp4ij)) — [Details auf findsl.org](https://findsl.org/werkzeuge/intellij/)

```bash
npm run binary:lsp                         # natives LSP-Server-Binary
cd apps/intellij && ./gradlew buildPlugin  # Plugin-ZIP → build/distributions/
```

Build-/Sandbox-Details: [`apps/intellij/README.md`](apps/intellij/README.md).

## Build & Beispiele

```bash
npm ci                                    # bei einem frischen Checkout
npm run check                             # Parser, Build, Editoren, Lint, Bundles und Tests
node packages/cli/dist/findsl.cjs test examples
npm run binary                             # natives, Node-freies findsl-Binary
```

Vollständige Beispielmodule (Quelle + Tests + Doku) unter
[`examples/`](examples) (`kst`, `kraftst`, `gewst`, `est`). Aufbau des
Monorepos: [`docs/02-repository-struktur.md`](docs/02-repository-struktur.md).

## Lizenz & kommerzielle Nutzung

Copyright © 2026 **devtank42 GmbH**, bereitgestellt unter einem **Dual-Lizenz-Modell**:

- **Open Source — [EUPL-1.2](LICENSE)** (reziprok/Copyleft; erfasst — näher an der
  AGPL — auch die Bereitstellung als Online-Dienst).
- **Kommerzielle Lizenz** ohne Copyleft-Pflichten, mit Gewährleistung/Support/SLA:
  [`LICENSE-COMMERCIAL.md`](LICENSE-COMMERCIAL.md).

Solange keine schriftliche kommerzielle Vereinbarung besteht, gilt ausschließlich
die EUPL-1.2. Eingebettete Gesetzeswortlaute/Berechnungsregeln sind amtliche Werke
(§ 5 UrhG) und gemeinfrei; geschützt sind Sprachdesign, Implementierung und
Toolchain. Beiträge erfordern ein CLA — siehe [`CONTRIBUTING.md`](CONTRIBUTING.md)
und [`CLA.md`](CLA.md).

**Kooperation / kommerzielle Anfragen:** contact@devtank42.de

<!-- Umami Tracking -->
![](https://analytics.findsl.org/p/TS7EtYYoW)
