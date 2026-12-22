// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Legt die Lizenzdateien in ein Paket- oder Archivverzeichnis (#94):
 *
 *   - `LICENSE`, `LICENSE-COMMERCIAL.md`, `NOTICE` von der Repo-Wurzel
 *   - mit `--third-party`: `THIRD-PARTY-NOTICES.txt` mit den Lizenztexten aller
 *     Fremdpakete, die esbuild in die Bundles einbettet
 *   - mit `--node`: zusätzlich die Lizenz von Node.js (native Binaries)
 *
 * Aufruf: node scripts/license-files.mjs <ziel> [--third-party] [--node]
 *
 * Die npm-Pakete rufen das Skript in `prepack` auf, `release.yml` für Archive,
 * `.vsix` und Plugin. Fehlt eine Datei oder ein Lizenztext, bricht es ab.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWN_FILES = ['LICENSE', 'LICENSE-COMMERCIAL.md', 'NOTICE'];
const THIRD_PARTY_FILE = 'THIRD-PARTY-NOTICES.txt';
const LICENSE_FILE = /^(licen[cs]e|copying|notice|third[-_]?party[-_]?notice).*$/i;

/** Paketverzeichnis einer esbuild-Eingabe, z. B. `/repo/node_modules/@a/b`. */
export function packageDir(input) {
    const parts = input.split(/[\\/]/);
    const at = parts.lastIndexOf('node_modules');
    if (at < 0) return undefined;
    return parts.slice(0, at + (parts[at + 1].startsWith('@') ? 3 : 2)).join('/');
}

/** MIT-Text für Pakete, die zwar MIT angeben, aber keine Lizenzdatei ausliefern. */
function mitText(author) {
    return `MIT License

Copyright (c) ${author}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
}

/** Liest Name, Version und Lizenztexte eines Pakets. */
export function readPackage(dir) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const texts = fs.readdirSync(dir)
        .filter((f) => LICENSE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile())
        .sort()
        .map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim());
    const author = (pkg.author?.name ?? pkg.author)?.replace(/\s*<.*$/, '');
    if (texts.length === 0 && pkg.license === 'MIT' && author) texts.push(mitText(author));
    return { name: pkg.name, version: pkg.version, license: pkg.license, texts };
}

/** Verzeichnisse aller Pakete, deren Code in den Bundles landet. */
async function bundledPackageDirs() {
    const esbuild = await import('esbuild');
    const { builds } = await import('../esbuild.mjs');
    const { webBuildOptions } = await import('../packages/web/esbuild.shared.mjs');
    const dirs = new Set([
        // CSS und Schriften liegen als Text in `docgen/katex-assets.ts`.
        path.join(root, 'node_modules', 'katex'),
    ]);
    const all = [
        ...builds.map((b) => ({ ...b, absWorkingDir: root })),
        webBuildOptions(path.join(root, 'packages', 'web')),
        // Liegt als Text in `papgen/mermaid-asset.generated.ts`.
        {
            absWorkingDir: root, entryPoints: [fileURLToPath(import.meta.resolve('mermaid'))],
            bundle: true, format: 'iife', platform: 'browser', outdir: 'out',
        },
    ];
    for (const options of all) {
        const { metafile } = await esbuild.build({
            ...options, write: false, metafile: true, sourcemap: false, logLevel: 'error',
        });
        for (const output of Object.values(metafile.outputs)) {
            for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
                const dir = bytesInOutput > 0
                    && packageDir(path.resolve(options.absWorkingDir, input));
                if (dir) dirs.add(path.normalize(dir));
            }
        }
    }
    return [...dirs];
}

/** Lizenz des laufenden Node.js; Node SEA kopiert genau dieses Binary. */
function nodeLicense() {
    const bin = path.dirname(fs.realpathSync(process.execPath));
    const file = [bin, path.dirname(bin)].map((d) => path.join(d, 'LICENSE')).find(fs.existsSync);
    if (!file) throw new Error(`LICENSE von Node.js nicht gefunden (neben ${bin}).`);
    return { name: 'Node.js', version: process.version, license: 'MIT', texts: [fs.readFileSync(file, 'utf8').trim()] };
}

/** Setzt die Hinweisdatei zusammen; wirft, wenn ein Lizenztext fehlt. */
export function formatNotices(packages) {
    const missing = packages.filter((p) => p.texts.length === 0);
    if (missing.length > 0) {
        throw new Error(`Kein Lizenztext gefunden für: ${missing.map((p) => `${p.name}@${p.version}`).join(', ')}`);
    }
    const line = '='.repeat(79);
    return [
        'FinDSL enthält Software der folgenden Projekte. Für sie gelten die unten',
        'abgedruckten Lizenzen, nicht die Lizenz von FinDSL.',
        '',
        ...packages.map((p) => `  ${p.name} ${p.version} (${p.license})`),
        '',
        ...packages.flatMap((p) => [line, `${p.name} ${p.version} (${p.license})`, line, '', ...p.texts.flatMap((t) => [t, ''])]),
    ].join('\n');
}

async function main(args) {
    const target = args.find((a) => !a.startsWith('--'));
    if (!target) {
        console.error('Aufruf: node scripts/license-files.mjs <ziel> [--third-party] [--node]');
        process.exit(1);
    }
    fs.mkdirSync(target, { recursive: true });
    for (const file of OWN_FILES) {
        const to = path.join(target, file);
        if (path.resolve(to) !== path.join(root, file)) fs.copyFileSync(path.join(root, file), to);
    }
    if (!args.includes('--third-party')) return;
    const unique = new Map((await bundledPackageDirs()).map(readPackage).map((p) => [`${p.name}@${p.version}`, p]));
    const packages = [...unique.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
    if (args.includes('--node')) packages.unshift(nodeLicense());
    fs.writeFileSync(path.join(target, THIRD_PARTY_FILE), formatNotices(packages));
    // stderr: `npm pack --json` gibt sein Ergebnis auf stdout aus.
    console.error(`[license-files] ${packages.length} Fremdpakete → ${path.join(target, THIRD_PARTY_FILE)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
