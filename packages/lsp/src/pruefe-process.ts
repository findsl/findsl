// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Führt `prüfe`-Läufe in einem Kindprozess aus (#89).
 *
 * Der Server startet sich selbst mit `PRUEFE_FLAG` — so genügt weiterhin eine
 * einzige Datei, egal ob als Bundle, als tsc-Ausgabe oder als natives
 * SEA-Binary. Auftrag und Report laufen als JSON über stdin/stdout. Ein
 * Prozess lässt sich, anders als eine synchrone Auswertung, jederzeit beenden.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { text } from 'node:stream/consumers';
import { OperationCancelled } from 'langium';
import { timeLimitMessage } from '@findsl/core/interpret/interpreter.js';
import { errorReport, type PruefeReport } from '@findsl/core/interpret/pruefe.js';
import type { PruefeJob, PruefeRunner } from '@findsl/core/interpret/pruefe-job.js';
import { executePruefeJob } from '@findsl/core/language/pruefe-job-worker.js';

export const PRUEFE_FLAG = '--findsl-pruefe-lauf';

/** Reserve für Prozessstart und Parsen, bevor der Elternprozess eingreift. */
const START_RESERVE_MS = 5_000;

const running = new Set<ChildProcess>();
process.on('exit', () => { for (const child of running) child.kill('SIGKILL'); });

export const runInChildProcess: PruefeRunner = (job, token) => new Promise((resolve, rejectWith) => {
    // Langium erkennt einen Abbruch am Symbol, nicht an einer Error-Klasse.
    const reject = rejectWith as (reason: unknown) => void;
    if (token.isCancellationRequested) {
        reject(OperationCancelled);
        return;
    }
    const child = spawn(process.execPath, selfArguments(), {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        // VS Code startet den Server mit seinem Electron-Programm.
        env: process.versions.electron
            ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env,
    });
    running.add(child);

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    child.stdin.on('error', () => { /* Kind schon beendet — `close` meldet es. */ });

    let stop: (() => void) | undefined;
    const abort = (then: () => void): void => {
        stop ??= then;
        child.kill('SIGKILL');
    };
    // Regulär beendet sich das Kind am Limit selbst (und verwaist so nie).
    const timer = setTimeout(
        () => abort(() => resolve(errorReport('<zeitlimit>', timeLimitMessage(job.timeoutMs)))),
        job.timeoutMs + START_RESERVE_MS);
    const cancellation = token.onCancellationRequested(
        () => abort(() => reject(OperationCancelled)));

    const finish = (then: () => void): void => {
        clearTimeout(timer);
        cancellation.dispose();
        running.delete(child);
        then();
    };
    child.on('error', (err) => finish(() => reject(err)));
    child.on('close', (code) => finish(stop ?? (() => {
        try {
            resolve(JSON.parse(stdout) as PruefeReport);
        } catch {
            reject(new Error(`prüfe-Lauf endete ohne Ergebnis (Code ${code}). ${stderr}`.trim()));
        }
    })));
    child.stdin.end(JSON.stringify(job));
});

/** Einstieg im Kindprozess: Auftrag lesen, ausführen, Report schreiben. */
export async function runAsChild(): Promise<void> {
    // stdout gehört dem Report; Meldungen der Bibliotheken gehen auf stderr.
    console.log = console.error;
    const job = JSON.parse(await text(process.stdin)) as PruefeJob;
    process.stdout.write(JSON.stringify(await executePruefeJob(job)));
}

function selfArguments(): string[] {
    // `getBuiltinModule` statt Import: `node:sea` fehlt in älteren Laufzeiten.
    const isSea = process.getBuiltinModule?.('node:sea')?.isSea() ?? false;
    if (isSea) return [PRUEFE_FLAG];
    // Den Debug-Port des Servers kann das Kind nicht noch einmal öffnen.
    const execArgv = process.execArgv.filter((a) => !a.startsWith('--inspect'));
    return [...execArgv, process.argv[1], PRUEFE_FLAG];
}
