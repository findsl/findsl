#!/usr/bin/env node
/**
 * CI-Prüfung gegen zyklische Importe (Issue #99).
 *
 * Baut je Paket den Graphen der relativen Importe aus `src/` und bricht mit
 * dem gefundenen Weg ab, sobald sich Dateien gegenseitig erreichen. `import
 * type` zählt mit: auch ein reiner Typ-Zyklus koppelt Dateien aneinander.
 * Zusätzlich gelten die Schichten aus LAYERS.
 *
 * Verwendung: node scripts/check-cycles.mjs [src-Verzeichnis …]
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Verzeichnis → Verzeichnisse, aus denen es nicht importieren darf. */
const LAYERS = {
    'packages/core/src/language': ['packages/core/src/docgen', 'packages/core/src/papgen',
        'packages/core/src/server', 'packages/core/src/project'],
};

const roots = process.argv.length > 2
    ? process.argv.slice(2).map((d) => path.resolve(d))
    : ['packages', 'apps'].flatMap((group) => fs.readdirSync(path.join(repoRoot, group))
        .map((name) => path.join(repoRoot, group, name, 'src'))
        .filter((dir) => fs.existsSync(dir)));

const rel = (file) => path.relative(repoRoot, file).split(path.sep).join('/');

function sourceFiles(dir) {
    return fs.readdirSync(dir, { recursive: true })
        .map((name) => path.join(dir, name))
        .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'));
}

function importsOf(file, known) {
    const { importedFiles } = ts.preProcessFile(fs.readFileSync(file, 'utf8'), true, true);
    return importedFiles
        .filter(({ fileName }) => fileName.startsWith('.'))
        .map(({ fileName }) => path.resolve(path.dirname(file), fileName).replace(/\.jsx?$/, ''))
        .flatMap((base) => [`${base}.ts`, `${base}.tsx`, base].filter((f) => known.has(f)));
}

let problems = 0;
for (const root of roots) {
    const files = sourceFiles(root).sort();
    const known = new Set(files);
    const graph = new Map(files.map((f) => [f, importsOf(f, known)]));

    const done = new Set();
    const stack = [];
    const visit = (file) => {
        const start = stack.indexOf(file);
        if (start >= 0) {
            problems++;
            console.error(`✗ Zyklus: ${[...stack.slice(start), file].map(rel).join('\n    → ')}`);
            return;
        }
        if (done.has(file)) return;
        stack.push(file);
        for (const dep of graph.get(file)) visit(dep);
        stack.pop();
        done.add(file);
    };
    files.forEach(visit);

    for (const [file, deps] of graph) {
        const banned = LAYERS[rel(path.dirname(file))] ?? [];
        for (const dep of deps.filter((d) => banned.includes(rel(path.dirname(d))))) {
            problems++;
            console.error(`✗ Schicht: ${rel(file)} darf ${rel(dep)} nicht importieren.`);
        }
    }
}

if (problems > 0) process.exit(1);
console.log(`✓ Keine zyklischen Importe in ${roots.length} Verzeichnissen.`);
