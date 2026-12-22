// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

import { Command } from 'commander';
import { registerCodegen } from './commands/codegen.js';
import { registerDocgen } from './commands/docgen.js';
import { registerPapgen } from './commands/papgen.js';
import { registerParse } from './commands/parse.js';
import { registerTest } from './commands/test.js';
import { CliError } from './shared.js';

function createProgram(version: string): Command {
    const program = new Command()
        .name('findsl')
        .description('FinDSL — Werkzeug für die deutsche steuerliche Finanzverwaltung')
        .version(version);
    registerParse(program);
    registerTest(program);
    registerDocgen(program);
    registerCodegen(program);
    registerPapgen(program);
    return program;
}

/**
 * Führt einen Befehl aus. Der Exit-Code steht danach in `process.exitCode`:
 * ein `process.exit()` könnte Ausgaben in eine Pipe abschneiden.
 */
export async function main(argv: ReadonlyArray<string>, version: string): Promise<void> {
    try {
        await createProgram(version).parseAsync(argv);
    } catch (err) {
        console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = err instanceof CliError ? err.exitCode : 1;
    }
}
