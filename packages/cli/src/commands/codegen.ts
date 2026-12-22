// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Command } from 'commander';
import type { GeneratedFile, TargetLanguage } from '@findsl/core';
import { istUnterstuetzteSprache, UNTERSTUETZTE_SPRACHEN } from '@findsl/core/codegen/sprachen.js';
import { CliError, disp, loadTargets, printDiagnostics } from '../shared.js';

interface Options { readonly lang: string; readonly out: string; readonly testOut?: string }

export function registerCodegen(program: Command): void {
    program
        .command('codegen')
        .description('Erzeugt Zielsprachencode aus .findsl (Issue #7). '
            + 'Erwartet EIN Basisverzeichnis, ermittelt rekursiv alle '
            + '*.findsl; das Java-Package ist der relative Verzeichnispfad '
            + '(Verzeichnisse = Package-Struktur). Orakel: der Interpreter '
            + '(bit-genau).')
        .argument('<basisverzeichnis>',
            'Wurzelverzeichnis; rekursiv nach *.findsl durchsucht. Eine '
            + 'Datei direkt darin → unbenanntes (Default-)Package; '
            + 'Unterverzeichnisse → Package-Segmente. Kein -p/--package.')
        .option('-l, --lang <sprache>', 'Zielsprache (java|ts|js)', 'java')
        .option('-o, --out <verzeichnis>', 'Ausgabeverzeichnis (Hauptklassen)', 'out/java')
        .option('-t, --test-out <verzeichnis>',
            'Ausgabeverzeichnis für JUnit- oder Vitest-Tests aus *.test.findsl '
            + '(Standard: --out — wie src/test/java vs. src/main/java)')
        .addHelpText('after', `
Beispiele:
  $ findsl codegen examples/kst -l java -o /tmp/findsl-java
  $ findsl codegen examples -o src/main/java -t src/test/java
  $ findsl codegen examples --lang java`)
        .action(async (ziele: string, options: Options) => {
            process.exitCode = await run(ziele, options);
        });
}

async function run(basisverzeichnis: string, options: Options): Promise<number> {
    const lang = options.lang.toLowerCase();
    if (!istUnterstuetzteSprache(lang)) {
        throw new CliError(`Zielsprache "${options.lang}" nicht unterstützt `
            + `(verfügbar: ${UNTERSTUETZTE_SPRACHEN.join(', ')}).`);
    }
    const baseDir = path.resolve(basisverzeichnis);
    const stat = await fs.stat(baseDir).catch(() => undefined);
    if (!stat) throw new CliError(`Basisverzeichnis nicht gefunden: ${disp(baseDir)}`);
    if (!stat.isDirectory()) {
        throw new CliError(`${disp(baseDir)} ist eine Datei — `
            + 'codegen erwartet ein Basisverzeichnis (rekursiv).');
    }

    const outDir = path.resolve(options.out);
    // Wie src/main/java und src/test/java; ohne --test-out dasselbe Verzeichnis.
    const testOutDir = options.testOut ? path.resolve(options.testOut) : outDir;
    const project = await loadTargets([baseDir], { root: baseDir });
    const { files, problems } = await project.generate(lang, { baseDir, outDir, testOutDir });

    for (const { file, message } of problems) {
        console.error(file ? `✗ ${disp(file)}: ${message}` : `✗ ${message}`);
        if (file) printDiagnostics(project.diagnosticsOf(file).filter((d) => d.severity === 'error'));
    }
    for (const f of files) {
        const target = path.join(f.kind === 'test' ? testOutDir : outDir, ...f.path.split('/'));
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, f.content, 'utf-8');
    }
    printSummary(files, lang, outDir, testOutDir);
    if (files.length === 0 && problems.length === 0) {
        console.error('✗ Nichts erzeugt (keine passenden .findsl-Dateien).');
    }
    return problems.length > 0 ? 1 : 0;
}

function printSummary(
    files: ReadonlyArray<GeneratedFile>, lang: TargetLanguage, outDir: string, testOutDir: string,
): void {
    const count = (kind: GeneratedFile['kind']): number =>
        files.filter((f) => f.kind === kind).length;
    const java = lang === 'java';
    if (count('module') > 0) {
        console.log(`✓ ${count('module')} Modul(e) → ${lang} `
            + `(${disp(outDir)}/) — bit-genau (Interpreter-Orakel).`);
    }
    if (count('runtime') > 0) {
        const dir = path.join(outDir, ...(java ? ['org', 'findsl', 'runtime'] : ['runtime']));
        console.log(`✓ ${count('runtime')} Runtime-Datei(en) → ${disp(dir)}/ — autonomer `
            + `${lang.toUpperCase()}-Output, `
            + `${java ? 'keine externe Dependency' : 'einzige Dependency: decimal.js'}.`);
    }
    if (count('test') > 0) {
        console.log(`✓ ${count('test')} ${java ? 'JUnit5-Testklasse(n)' : 'Vitest-Spec(s)'} → `
            + `(${disp(testOutDir)}/) — prüfe-Spiegel (runPruefeDecl).`);
    }
}
