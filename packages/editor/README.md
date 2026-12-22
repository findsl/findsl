# @findsl/editor

Einbettbarer **FinDSL-Editor** (Monaco + `@findsl/web`-LSP-Worker) für
Bundler-basierte Websites. `mountFindslEditor()` liefert den Editor mit
VS-Code-paritätischem Highlighting, Diagnostics, CodeLens „Testfälle
ausführen", Gutter-Play-Pfeilen — plus `check()`/`generate()`.

> **Scope:** nur **Editor + check/generate**. Die Preview-/Ergebnis-UI
> (Tabs, Artefakt-Rendering, PDF/PAP) bleibt beim Konsumenten.

## Installation

`@findsl/editor` hält den (versionssensiblen) Monaco-Stack als
**`peerDependencies`** — der Konsument installiert ihn, damit genau **eine**
`@codingame/*`-Instanz existiert (sonst Service-Init-Deadlock):

```bash
npm i @findsl/editor @findsl/web \
  "monaco-languageclient@^11.1.0" \
  @codingame/monaco-vscode-api@41.0.0 \
  @codingame/monaco-vscode-editor-api@41.0.0 \
  @codingame/monaco-vscode-configuration-service-override@41.0.0
```

Die `@codingame/*`-Versionen müssen im **Lockstep** sein (alle `41.0.0`) —
Minor-Drift zwischen `-api` und `-editor-api` ist eine bekannte Bruchquelle.

## Worker hosten

Der LSP-Worker (`@findsl/web/dist`, ~2 MB mit Lazy-Chunks) wird als statisches
Asset ausgeliefert — kein Re-Bundling. Ein mitgeliefertes Bin kopiert ihn:

```jsonc
// package.json
{
  "scripts": {
    "predev":   "findsl-editor-copy-worker",   // → public/findsl-web/
    "prebuild": "findsl-editor-copy-worker"
  }
}
```

`mountFindslEditor` lädt ihn per Default **root-absolut** unter
`/findsl-web/worker.js` — funktioniert auch auf Unterseiten. Abweichendes
Hosting über `workerUrl`.

> **Hinweis:** Hostest du den Worker NICHT am Root (z. B. unter einem
> Base-Path), setze `workerUrl` explizit. Fehlt der Worker, lehnt
> `mountFindslEditor` das Promise ab.

## Vite-Konfiguration

`@findsl/editor` ist **Vite-first** (webpack/CDN: best effort, ungetestet).
Empfohlen ist Vite 8. Mit Vite 7 fehlt im
Dev-Server die Syntax-Hervorhebung, weil beim Vorbündeln Dateien des
Monaco-Stacks verloren gehen; der Produktions-Build ist vollständig. In der
`vite.config`:

```ts
export default {
  worker: { format: 'es' },
  optimizeDeps: {
    // Nicht vorbündeln: Die Grammatik kommt per `?raw`, und die Worker-Adressen
    // in `workerFactory` löst nur Vites normale Pipeline auf.
    exclude: ['@findsl/editor', 'monaco-languageclient/workerFactory'],
    include: [
      'monaco-languageclient/vscodeApiWrapper',
      'monaco-languageclient/editorApp',
      'monaco-languageclient/lcwrapper',
      '@codingame/monaco-vscode-configuration-service-override',
      '@codingame/monaco-vscode-editor-api',
      '@codingame/monaco-vscode-api/extensions',
    ],
  },
};
```

## Verwendung

```ts
import { mountFindslEditor } from '@findsl/editor';

const editor = await mountFindslEditor(document.getElementById('app')!, {
  initialCode: 'konst FREIBETRAG: Euro = 5.000\n',
  theme: 'auto',                       // 'light' | 'dark' | 'auto' | ThemeSpec
  appearance: { fontFamily: "'IBM Plex Mono', monospace" },
  onRun: () => void runPruefen(),      // CodeLens / Gutter-Play
});

const result = await editor.check();              // CheckResult
const java   = await editor.generate('java');     // GenerateResult
const wert   = await editor.evaluate('Kst(50000)'); // EvalResult: { value, type, text }
editor.getCode();
editor.setCode('…');
editor.dispose();
```

### Theme an ein eigenes Design-System koppeln

`theme` akzeptiert einen `ThemeSpec` mit **aufgelösten sRGB-Hex** (kein oklch):

```ts
const handle = await mountFindslEditor(el, {
  theme: { base: 'dark', colorCustomizations: { 'editor.background': '#050f13' } },
});
// Bei eigenem Theme-Wechsel zur Laufzeit:
handle.setTheme({ base: 'light', colorCustomizations: { 'editor.background': '#fdfcfa' } });
```

Die **Theme-Quelle** (CSS-Var, `data-theme`, Toggle) bleibt beim Konsumenten;
das Paket liest kein DOM-Attribut. `'auto'` folgt `prefers-color-scheme` live.

**CSS-Custom-Properties / `data-theme` (Convenience):** Hat dein Design-System
oklch-Tokens + einen `data-theme`-Toggle, kapselt der optionale Helfer
`themeFromCssVars` das Auflösen zu sRGB-Hex (Canvas-Probe) und das Lesen der
Basis — kein API-Zwang:

```ts
import { mountFindslEditor, themeFromCssVars } from '@findsl/editor';

const colorMap = { 'editor.background': '--paper', 'editorGutter.background': '--paper' };
const handle = await mountFindslEditor(el, { theme: themeFromCssVars(colorMap) });

// Editor dem Theme-Toggle folgen lassen:
new MutationObserver(() => handle.setTheme(themeFromCssVars(colorMap)))
  .observe(document.documentElement, { attributeFilter: ['data-theme'] });
```

### Gutter-Play-Pfeile (CSS)

Die Play-Pfeile je `testfall` nutzen die Klasse `findsl-editor__playglyph` —
der Konsument stylt sie (z. B. ein ▶-Glyph):

```css
.findsl-editor__playglyph::before { content: '▶'; cursor: pointer; }
```

## API

`mountFindslEditor(container, options?) → Promise<FindslEditorHandle>`

Das Promise lehnt ab, wenn der Editor nicht starten kann, z. B. weil der Worker
fehlt. Bereits gestartete Teile sind dann wieder beendet.

| Handle | |
|--------|--|
| `getCode()` / `setCode(code)` | Inhalt lesen/setzen (`setCode` löst `onChange` nicht aus) |
| `check()` | `findsl/check` → `CheckResult` |
| `generate(target)` | `findsl/generate` → `GenerateResult` |
| `evaluate(expr)` | `findsl/eval` → `EvalResult` (Ausdruck im Dokument-Scope) |
| `onChange(fn)` / `onRun(fn)` | Listener; geben Unsubscribe zurück |
| `setTheme(theme)` | Theme zur Laufzeit |
| `dispose()` | alle Wrapper + Listener abräumen |
| `advanced.{client, uri}` | Escape-Hatch (KEINE stabile API) |

## Lizenz

EUPL-1.2 — siehe [`LICENSE`](LICENSE).
