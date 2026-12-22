/**
 * esbuild-Pipeline (Workspace-Wurzel).
 *
 * Erzeugt die CommonJS-Bundles des Projekts:
 *   - apps/vscode/out/extension/main.cjs  — Extension-Activation (VS-Code-Host)
 *   - apps/vscode/out/language/main.cjs   — FinDSL-Language-Server (LSP-Subprozess, VS Code via IPC)
 *   - packages/lsp/dist/findsl-lsp.cjs    — host-neutraler Language-Server (andere Editoren, z. B. IntelliJ/LSP4IJ, via --stdio)
 *   - packages/cli/dist/findsl.cjs        — self-contained CLI (Grundlage des nativen Binarys)
 *
 * Alle CJS, weil VS Code Extension-/Server-Entrypoints nur als CommonJS
 * lädt; das Projekt ist ESM. `@findsl/core` wird über die `source`-
 * Export-Condition direkt aus dem TypeScript-Quelltext gebündelt
 * (kein vorheriges `tsc` nötig → der Bundle-Smoke-Test bleibt
 * tsc-unabhängig). Nur `vscode` ist ein Host-Modul
 * und bleibt extern.
 */

import * as esbuild from 'esbuild';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

// pdfmake lädt PDFKit über CommonJS. Messung und Font-Registrierung
// müssen dieselbe Instanz benutzen. Die Browser-Variante des Unicode-Tries
// bringt ihre Daten mit und braucht keine externe data.trie im CLI-Bundle.
const pdfBundle = {
    name: 'pdf-bundle',
    setup(build) {
        build.onResolve({ filter: /^pdfkit$/ }, () => ({ path: require.resolve('pdfkit') }));
        build.onResolve({ filter: /^#binary-trie$/ }, ({ resolveDir }) => {
            if (path.basename(resolveDir) === 'unicode-properties') {
                return { path: path.join(resolveDir, 'binaryTrie.browser.js') };
            }
        });
    },
};

const watchMode = process.argv.includes('--watch');
const isProd    = process.argv.includes('--production');

/** @type {import('esbuild').BuildOptions} */
const common = {
    bundle:     true,
    platform:   'node',
    target:     'node20',
    format:     'cjs',
    sourcemap:  !isProd,
    minify:     isProd,
    conditions: ['source'],
    external:   ['vscode'],
    logLevel:   'info',
};

/**
 * Alle Bundles; auch Grundlage der Fremdlizenz-Hinweise (`scripts/license-files.mjs`).
 * @type {Array<import('esbuild').BuildOptions>}
 */
export const builds = [
    {
        ...common,
        entryPoints: ['apps/vscode/src/main.ts'],
        outfile:     'apps/vscode/out/extension/main.cjs',
    },
    {
        ...common,
        entryPoints: ['packages/lsp/src/main.ts'],
        outfile:     'apps/vscode/out/language/main.cjs',
    },
    {
        // Host-neutrales LSP-Server-Bundle (#238): identische Quelle wie das
        // vscode-`language`-Target, aber an einem eigenständig adressierbaren
        // Pfad und ohne vscode-`external` — der Server importiert weder
        // `vscode` noch `vscode-languageclient`, sondern spricht reines LSP.
        // Grundlage für andere Editoren (IntelliJ via LSP4IJ, #237) und das
        // Node-SEA-Binary (#239).
        ...common,
        entryPoints: ['packages/lsp/src/main.ts'],
        outfile:     'packages/lsp/dist/findsl-lsp.cjs',
        external:    [],
    },
    {
        // Self-contained CLI: ein CJS-Bundle (alles inkl. @findsl/core
        // aus TS-Quelle, builtins.json statisch inline, pdfmake/langium/
        // markdown-it eingerollt). Braucht weder node_modules noch einen
        // @findsl/core-Build; Grundlage für das native Node-SEA-Binary.
        ...common,
        entryPoints: ['packages/cli/src/main.ts'],
        outfile:     'packages/cli/dist/findsl.cjs',
        // Standardfonts über die öffentliche PDFKit-API im CLI registrieren (#121).
        inject:      ['./scripts/pdfkit-fonts.cjs'],
        plugins:     [pdfBundle],
        // Kein banner-Shebang: packages/cli/src/main.ts hat bereits eine
        // Shebang-Zeile, die esbuild als Zeile 1 erhält (ein zweiter
        // banner-Shebang würde Zeile 2 ungültig machen).
    },
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    if (watchMode) {
        const contexts = await Promise.all(builds.map((b) => esbuild.context(b)));
        await Promise.all(contexts.map((c) => c.watch()));
        console.log('[esbuild] Watch-Modus aktiv. Strg+C zum Beenden.');
    } else {
        await Promise.all(builds.map((b) => esbuild.build(b)));
        console.log('[esbuild] Build fertig: apps/vscode/out/{extension,language}/main.cjs, packages/lsp/dist/findsl-lsp.cjs (host-neutral), packages/cli/dist/findsl.cjs (AFM eingebettet, self-contained).');
    }
}
