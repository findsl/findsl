// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

import type { Command } from 'commander';
import type { FileCheck, PruefeReport } from '@findsl/core';
import { teamCityReport } from '@findsl/core/interpret/teamcity-reporter.js';
import { CliError, disp, loadTargets, printDiagnostics, ROOT_OPTION, withRootHint } from '../shared.js';

interface Options { readonly verbose?: boolean; readonly reporter: string; readonly root?: string }

export function registerTest(program: Command): void {
    program
        .command('test')
        .description('Wertet prüfe-Blöcke aus (mehrere/Verzeichnis/Glob) und '
            + 'meldet Pass/Fail/Error. Dateien ohne prüfe-Blöcke werden '
            + 'übersprungen.')
        .argument('<ziele...>',
            'beliebig viele Ziele: einzelne .test.findsl-Dateien, Verzeichnisse '
            + '(rekursiv) oder Glob-Muster wie "examples/**/*.test.findsl" — '
            + 'Muster in Anführungszeichen setzen, sonst expandiert die Shell '
            + 'sie selbst')
        .option('-v, --verbose', 'Auch bestandene Testfälle auflisten')
        .option('--reporter <fmt>',
            'Ausgabeformat: human (lesbar) | teamcity (TeamCity Service Messages '
            + 'für IntelliJs Test-Runner-Fenster)', 'human')
        .option(...ROOT_OPTION)
        .addHelpText('after', `
Beispiele:
  $ findsl test examples/kst/kst.test.findsl   eine Test-Datei
  $ findsl test examples                       alle Tests rekursiv
  $ findsl test 'examples/**/*.test.findsl'    Glob-Muster (quoten!)
  $ findsl test examples/kst --reporter=teamcity   für IntelliJ`)
        .action(async (ziele: string[], options: Options) => {
            process.exitCode = await run(ziele, options);
        });
}

async function run(ziele: string[], options: Options): Promise<number> {
    const teamcity = options.reporter === 'teamcity';
    if (options.reporter !== 'human' && !teamcity) {
        throw new CliError(
            `Unbekannter --reporter „${options.reporter}" — erlaubt: human | teamcity.`, 2);
    }
    const project = await loadTargets(ziele, { root: options.root });
    const printReport = (file: string, report: PruefeReport): void => {
        if (teamcity) printTeamCity(file, report);
        else printHuman(file, report, options.verbose ?? false);
    };

    const sum = { total: 0, passed: 0, failed: 0, errored: 0 };
    let failedFiles = 0;
    for (const { file, report, loadError } of await project.check()) {
        if (loadError) {
            printLoadError(file, loadError);
            if (teamcity) printTeamCity(file, loadErrorReport(file, loadError));
            failedFiles++;
        } else if (report && report.total > 0) {
            printReport(file, report);
            for (const key of ['total', 'passed', 'failed', 'errored'] as const) {
                sum[key] += report[key];
            }
            if (!isGreen(report)) failedFiles++;
        } else if (!teamcity && (project.files.length === 1 || options.verbose)) {
            // Bei Verzeichnis- und Glob-Zielen sind Dateien ohne Tests normal.
            console.log(`— ${disp(file)}: keine prüfe-Blöcke —`);
        }
    }

    if (!teamcity && project.files.length > 1 && sum.total > 0) {
        console.log(`${failedFiles === 0 ? '✓' : '✗'} Gesamt: ${summaryOf(sum)}`);
    }
    return failedFiles === 0 && project.missing.length === 0 ? 0 : 1;
}

type Counts = Pick<PruefeReport, 'total' | 'passed' | 'failed' | 'errored'>;
type LoadError = NonNullable<FileCheck['loadError']>;

const isGreen = (c: Counts): boolean => c.failed === 0 && c.errored === 0;

function summaryOf(c: Counts): string {
    return `${c.passed}/${c.total} bestanden`
        + (c.failed  ? `, ${c.failed} fehlgeschlagen` : '')
        + (c.errored ? `, ${c.errored} Fehler`        : '');
}

function printHuman(file: string, report: PruefeReport, verbose: boolean): void {
    for (const r of report.results) {
        if (r.status === 'pass' && !verbose) continue;
        const icon = r.status === 'pass' ? '✓' : (r.status === 'fail' ? '✗' : '!');
        const where = r.pruefeName ? `[${r.pruefeName}] ${r.testfallLabel}` : r.testfallLabel;
        console.log(`  ${icon} ${where} — ${r.detail}`);
    }
    if (report.ausgaben.length > 0) {
        console.log('  — ausgabe —');
        for (const line of report.ausgaben) console.log(`  ${line}`);
    }
    console.log(`${isGreen(report) ? '✓' : '✗'} ${disp(file)}: ${summaryOf(report)}`);
}

function printTeamCity(file: string, report: PruefeReport): void {
    for (const line of teamCityReport(report, { suiteName: disp(file), filePath: file })) {
        console.log(line);
    }
}

function printLoadError(file: string, error: LoadError): void {
    const { diagnostics } = error;
    if (diagnostics.length > 0) {
        console.error(`✗ ${disp(diagnostics[0].file)}: Parsing/Validierung schlug fehl `
            + `(${diagnostics.length} Fehler) — prüfe abgebrochen.`);
        printDiagnostics(diagnostics);
    }
    // Steckt der Fehler in einem Import, auch die betroffene Testdatei nennen.
    if (diagnostics[0]?.file !== file) console.error(`✗ ${disp(file)}: ${withRootHint(error)}`);
}

/** Zeigt eine nicht ladbare Datei im Test-Baum der IDE als Fehler. */
function loadErrorReport(file: string, error: LoadError): PruefeReport {
    const detail = error.diagnostics[0]?.file === file
        ? 'Parsing/Validierung fehlgeschlagen (siehe Konsole)' : withRootHint(error);
    return {
        total: 1, passed: 0, failed: 0, errored: 1, ausgaben: [],
        results: [{ pruefeName: '', testfallLabel: 'Laden/Parsing', status: 'error', detail }],
    };
}
