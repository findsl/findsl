# @findsl/web

Browser-Bundle der **FinDSL**-Toolchain: der Langium-Sprachserver als
Web-Worker plus `check`/`generate`/`eval` — läuft im Browser, ohne Node. Single
Source: [`@findsl/core`](https://www.npmjs.com/package/@findsl/core); selbst
abhängigkeitsfrei (`dependencies: {}`).

## Installation

```bash
npm install @findsl/web
```

## Exports

| Import | Inhalt |
|---|---|
| `@findsl/web` | API-Typen (`CheckResult`, `GenerateResult`, `EvalResult`, `Target`) |
| `@findsl/web/worker` | LSP-Worker; Custom-Requests siehe unten |
| `@findsl/web/findsl.tmLanguage.json` | TextMate-Grammatik (Editor-Highlighting) |
| `@findsl/web/language-configuration.json` | Klammern / Kommentare / Auto-Indent |

### Custom-Requests

Alle beziehen sich auf ein Dokument, das per LSP geöffnet ist.

| Request | Parameter | Ergebnis |
|---|---|---|
| `findsl/check` | `{ uri }` | `CheckResult`: `prüfe`-Blöcke ausführen |
| `findsl/generate` | `{ uri, target, className? }` | `GenerateResult`: Code oder Doku erzeugen |
| `findsl/eval` | `{ uri, expr }` | `EvalResult`: Ausdruck mit den Namen des Dokuments auswerten |

Der Worker wird als statisches Asset gehostet (separate Datei, kein
Re-Bundling). Für einen fertig verdrahteten Monaco-Editor mit diesem Worker
siehe [`@findsl/editor`](https://www.npmjs.com/package/@findsl/editor).

## Lizenz

EUPL-1.2 — Teil des [findsl/findsl](https://github.com/findsl/findsl)-Monorepos.
