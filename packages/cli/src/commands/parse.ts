// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

import type { Command } from 'commander';
import { disp, loadTargets, printDiagnostics, ROOT_OPTION, withRootHint } from '../shared.js';

interface Options { readonly verbose?: boolean; readonly root?: string }

export function registerParse(program: Command): void {
    program
        .command('parse')
        .description('Parst .findsl-Dateien (mehrere/Verzeichnis/Glob) und '
            + 'gibt Syntax-Diagnostics aus.')
        .argument('<ziele...>',
            'beliebig viele Ziele: einzelne Dateien, Verzeichnisse (rekursiv '
            + 'nach *.findsl durchsucht) oder Glob-Muster wie '
            + '"examples/**/*.findsl" — Muster in Anführungszeichen setzen, '
            + 'sonst expandiert die Shell sie selbst')
        .option('-v, --verbose', 'Zusätzliche Ausgabe mit AST-Übersicht')
        .option(...ROOT_OPTION)
        .addHelpText('after', `
Beispiele:
  $ findsl parse examples/kst/kst.findsl       eine Datei
  $ findsl parse examples/kst                  Verzeichnis (rekursiv)
  $ findsl parse 'examples/**/*.findsl'        Glob-Muster (quoten!)
  $ findsl parse examples/kst examples/gewst   mehrere Ziele`)
        .action(async (ziele: string[], options: Options) => {
            process.exitCode = await run(ziele, options);
        });
}

async function run(ziele: string[], options: Options): Promise<number> {
    const project = await loadTargets(ziele, { root: options.root });
    let errorFiles = 0;
    for (const file of project.files) {
        const all = project.diagnosticsOf(file);
        if (all.length === 0) {
            console.log(`✓ ${disp(file)} erfolgreich geparst, keine Diagnosen.`);
            if (options.verbose) {
                console.log(`  AST-Knoten: ${countNodes((await project.source(file)).program)}`);
            }
            continue;
        }

        const count = (...severities: string[]): number =>
            all.filter((d) => severities.includes(d.severity)).length;
        const errors = count('error');
        const warnings = count('warning');
        const infos = count('info', 'hint');
        const summary = [
            errors   ? `${errors} Fehler` : null,
            warnings ? `${warnings} Warnung${warnings === 1 ? '' : 'en'}` : null,
            infos    ? `${infos} Hinweis${infos === 1 ? '' : 'e'}` : null,
        ].filter(Boolean).join(', ');

        const print = errors > 0 ? console.error : console.warn;
        print(`${errors > 0 ? '✗' : '⚠'} ${disp(file)}: ${summary}`);
        printDiagnostics(all.map((d) => ({ ...d, message: withRootHint(d) })), print);
        if (errors > 0) errorFiles++;
    }

    if (project.files.length > 1) {
        console.log(`— ${project.files.length} Dateien geprüft, ${errorFiles} mit Fehlern —`);
    }
    return errorFiles > 0 || project.missing.length > 0 ? 1 : 0;
}

/**
 * Zählt AST-Knoten rekursiv. Überspringt Langium-interne Properties
 * (Präfix `$` wie `$container`, `$cstNode`, `$type`), die Rückwärts-
 * zeiger und Metadaten enthalten — sonst läuft der Walker in Zyklen.
 */
function countNodes(node: unknown): number {
    if (node === null || typeof node !== 'object') return 0;
    let count = 1;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key.startsWith('$')) continue;          // Langium-Metadaten überspringen
        if (Array.isArray(value)) {
            for (const item of value) count += countNodes(item);
        } else if (value !== null && typeof value === 'object') {
            count += countNodes(value);
        }
    }
    return count;
}
