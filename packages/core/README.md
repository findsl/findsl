# @findsl/core

Sprachkern von **FinDSL** — der DSL für ausführbare, prüfbare Modelle des
deutschen Steuerrechts. Bündelt Grammatik/AST, Validator + Typsystem,
Interpreter (bit-genaues Semantik-Orakel), Dokumentations-Generator und
Codegen (Java/TS/JS).

> Programmier-Schnittstelle für Tooling. Für die Kommandozeile siehe
> [`@findsl/cli`](https://www.npmjs.com/package/@findsl/cli), für den Browser
> [`@findsl/web`](https://www.npmjs.com/package/@findsl/web).

## Installation

```bash
npm install @findsl/core
```

## Verwendung

`loadProject` nimmt Dateien, Verzeichnisse (rekursiv) oder Glob-Muster.
Es liest nur; geschrieben wird nichts.

### Prüfen

```js
import { loadProject } from '@findsl/core';

const project = await loadProject('examples/kst');
for (const { file, line, col, severity, message } of project.diagnostics) {
    console.log(`${file}:${line}:${col} ${severity} ${message}`);
}
console.log(`${project.files.length} Dateien geprüft`);
```

### Ausführen

```js
import { loadProject } from '@findsl/core';

const project = await loadProject('examples/kst');
for (const { file, report, loadError } of await project.check()) {
    console.log(file, loadError?.message ?? `${report.passed}/${report.total} bestanden`);
}
```

### Erzeugen

```js
import { loadProject } from '@findsl/core';

const project = await loadProject('examples/kst');
const { files, problems } = await project.generate('java');   // oder 'ts', 'js'
for (const { path, content } of files) console.log(path, content.length);
for (const { file, message } of problems) console.error(file, message);
```

Importe dürfen nur Dateien im Projektverzeichnis laden. Das ist
`loadProject(ziele, { root })`, sonst das Arbeitsverzeichnis, wenn das Ziel
darin liegt, sonst das Verzeichnis des Ziels.

## Öffentlich und intern

| Import | Status |
|---|---|
| `@findsl/core` | Öffentlich, fällt unter SemVer |
| `@findsl/core/<ordner>/<datei>.js` | Intern. Weiter importierbar, kann sich aber in jeder Version ändern |

Öffentlich sind die exportierten Funktionen und Typen. Der Wortlaut von
Meldungen und der erzeugte Code gehören nicht dazu und können sich auch in
einer Minor-Version ändern. Fehlt dir etwas in der öffentlichen API, öffne
bitte ein Issue.

Das Paket `typescript` wird zur Laufzeit gebraucht: `generate('js')` entfernt
damit die Typen aus dem erzeugten TypeScript.

## Lizenz

EUPL-1.2 — Teil des [findsl/findsl](https://github.com/findsl/findsl)-Monorepos.
