// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/** Gemeinsame Bausteine der Befehle: Meldungen, Exit-Codes, Optionen. */

import * as path from 'node:path';
import { InvalidArgumentError } from 'commander';
import {
    loadSourceProject, type SourceProject,
} from '@findsl/core/project/project.js';
import type { LoadOptions, ProblemCode, ProjectDiagnostic } from '@findsl/core';

/** Erwarteter Abbruch: Meldung für den Nutzer plus Exit-Code. */
export class CliError extends Error {
    constructor(message: string, readonly exitCode = 1) {
        super(message);
    }
}

/** Anzeigename eines Pfads: relativ zum CWD, sonst absolut. */
export function disp(absFile: string): string {
    const rel = path.relative(process.cwd(), absFile);
    return rel && !rel.startsWith('..') ? rel : absFile;
}

export const ROOT_OPTION = [
    '--root <verzeichnis>',
    'Projektverzeichnis: Importe dürfen nur Dateien darin laden (Standard: '
    + 'das Arbeitsverzeichnis, wenn das Ziel darin liegt, sonst das '
    + 'Verzeichnis des Ziels)',
] as const;

/** Meldung, ergänzt um den Hinweis auf `--root`, wenn die Option hilft (#88). */
export function withRootHint({ message, code }: { message: string; code?: ProblemCode }): string {
    return code === 'outside-root'
        ? `${message} Mit --root <verzeichnis> lässt sich ein anderes Projektverzeichnis angeben.`
        : message;
}

/** Commander-Parser für Optionen mit festen Werten (Groß/klein egal). */
export function oneOf<T extends string>(...allowed: ReadonlyArray<T>): (value: string) => T {
    return (value) => {
        const hit = allowed.find((a) => a === value.toLowerCase());
        if (hit === undefined) {
            throw new InvalidArgumentError(`Erlaubt sind: ${allowed.join(', ')}.`);
        }
        return hit;
    };
}

/** Lädt die Ziele und meldet fehlende; ohne eine einzige Datei: Abbruch. */
export async function loadTargets(
    targets: ReadonlyArray<string>, options?: LoadOptions,
): Promise<SourceProject> {
    const project = await loadSourceProject(targets, options);
    for (const m of project.missing) {
        console.error(`✗ Kein Treffer / keine Datei: ${m}`);
    }
    if (project.files.length === 0) throw new CliError('Keine .findsl-Dateien gefunden.');
    return project;
}

export function printDiagnostics(
    diagnostics: ReadonlyArray<ProjectDiagnostic>, print: (line: string) => void = console.error,
): void {
    for (const d of diagnostics) {
        print(`  ${d.line}:${d.col}  ${d.severity.padEnd(7)}  ${d.message}`);
    }
}

/**
 * Prüfung vor `docgen`/`papgen`: Aus einer Datei mit Syntaxfehlern entstünde
 * unbemerkt eine unvollständige Ausgabe — dann endet der Befehl, bevor etwas
 * geschrieben wird. Andere Fehler verfälschen die Ausgabe nicht und werden
 * nur gemeldet.
 */
export async function rejectSyntaxErrors(project: SourceProject): Promise<void> {
    let broken = 0;
    for (const file of project.files) {
        const errors = project.diagnosticsOf(file).filter((d) => d.severity === 'error');
        if (errors.length === 0) continue;
        if (!(await project.source(file)).hasSyntaxErrors) {
            console.error(`⚠ ${disp(file)}: ${errors.length} Fehler, Details mit "findsl parse".`);
            continue;
        }
        broken++;
        console.error(`✗ ${disp(file)}: Syntaxfehler`);
        printDiagnostics(errors);
    }
    if (broken > 0) throw new CliError('Wegen Syntaxfehlern wurde nichts erzeugt.');
}
