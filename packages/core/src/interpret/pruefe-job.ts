// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Auftrag für einen `prüfe`-Lauf außerhalb des Sprachservers (#89).
 *
 * Der Interpreter rechnet synchron. Im Sprachserver würde ein langer Lauf
 * jede andere Anfrage blockieren und ließe sich nicht abbrechen. Der
 * Node-Server registriert deshalb einen Runner, der den Auftrag in einem
 * eigenen Prozess ausführt. Ohne Runner (Browser, Tests) läuft er im selben
 * Prozess, begrenzt durch das Zeitlimit.
 *
 * Dieses Modul ist frei von Node-APIs: es gelangt in das Browser-Bundle.
 */

import type { CancellationToken } from 'vscode-languageserver';
import type { PruefeReport } from './pruefe.js';

/** JSON-fähig — geht als Text an den Kindprozess. */
export interface PruefeJob {
    /** Entry und alle transitiv importierten Dateien, Entry zuletzt. */
    readonly documents: ReadonlyArray<{ readonly uri: string; readonly text: string }>;
    readonly pruefeIndex: number;
    readonly testfallIndex?: number;
    readonly timeoutMs: number;
}

export type PruefeRunner = (job: PruefeJob, token: CancellationToken) => Promise<PruefeReport>;

export const PRUEFE_TIMEOUT_DEFAULT_MS = 60_000;

let runner: PruefeRunner | undefined;

export function setPruefeRunner(r: PruefeRunner | undefined): void {
    runner = r;
}

export function getPruefeRunner(): PruefeRunner | undefined {
    return runner;
}
