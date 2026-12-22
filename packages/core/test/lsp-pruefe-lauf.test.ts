// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Der Sprachserver bleibt während eines langen Testlaufs ansprechbar, und
 * Abbruch oder Zeitlimit beenden die Berechnung (#89). Läuft end-to-end über
 * stdio gegen das Bundle und, falls gebaut, gegen das native Binary.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    CancellationTokenSource, createMessageConnection, StreamMessageReader, StreamMessageWriter,
    type MessageConnection,
} from 'vscode-languageserver/node';
import type { PruefeReport } from '../src/interpret/pruefe.js';

const repoRoot = resolve(__dirname, '../../..');
const dist = join(repoRoot, 'packages', 'lsp', 'dist');
const bundle = join(dist, 'findsl-lsp.cjs');
const binary = join(dist, process.platform === 'win32' ? 'findsl-lsp.exe' : 'findsl-lsp');

// Echte Pfade: unter Windows gehört ein Laufwerk dazu, sonst schlägt der Import fehl.
const uriOf = (name: string) => pathToFileURL(join(tmpdir(), 'findsl-lauf', name)).href;
const URI_FIB = uriOf('fib.findsl');
const URI_TEST = uriOf('fib.test.findsl');
const FIB = `fn Fib(n: Ganzzahl): Ganzzahl = wähle {
    falls n < 2 -> n
    sonst -> Fib(n - 1) + Fib(n - 2)
}
`;
const TEST = `verwende { Fib } aus "./fib"
prüfe "x" {
    testfall "lang" { Fib(45) == 1134903170 }
    testfall "kurz" { Fib(10) == 55 }
}
`;

beforeAll(() => {
    execFileSync('node', ['esbuild.mjs'], { cwd: repoRoot, stdio: 'pipe' });
}, 60_000);

describe.each([
    ['Bundle', process.execPath, [bundle, '--stdio']],
    ['natives Binary', binary, ['--stdio']],
])('Testlauf im Sprachserver: %s', (name, command, args) => {
    let server: ChildProcessWithoutNullStreams | undefined;
    let connection: MessageConnection | undefined;
    afterEach(() => { connection?.dispose(); server?.kill(); });

    async function start(): Promise<MessageConnection> {
        server = spawn(command, args);
        const c = createMessageConnection(
            new StreamMessageReader(server.stdout), new StreamMessageWriter(server.stdin));
        connection = c;
        c.onRequest(() => null);
        c.listen();
        await c.sendRequest('initialize', { processId: null, rootUri: null, capabilities: {} });
        await c.sendNotification('initialized', {});
        for (const [uri, text] of [[URI_FIB, FIB], [URI_TEST, TEST]]) {
            await c.sendNotification('textDocument/didOpen',
                { textDocument: { uri, languageId: 'findsl', version: 1, text } });
        }
        await hover(c);
        return c;
    }
    const hover = (c: MessageConnection) => c.sendRequest('textDocument/hover',
        { textDocument: { uri: URI_FIB }, position: { line: 0, character: 4 } });
    const run = (c: MessageConnection, testfall: number, timeoutMs: number, source = new CancellationTokenSource()) =>
        c.sendRequest<PruefeReport>('workspace/executeCommand',
            { command: 'findsl.pruefe.run', arguments: [URI_TEST, 0, testfall, timeoutMs] }, source.token);

    /** Kindprozesse des Servers (nur Linux; sonst keine Aussage). */
    function childCount(): number | undefined {
        if (process.platform !== 'linux') return undefined;
        return readdirSync('/proc').filter((pid) => {
            try {
                return /^\d+$/.test(pid)
                    && readFileSync(`/proc/${pid}/stat`, 'utf-8').split(') ').pop()!.split(' ')[1] === String(server!.pid);
            } catch {
                return false;
            }
        }).length;
    }
    const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });

    it.skipIf(name !== 'Bundle' && !existsSync(binary))(
        'Hover antwortet, Abbruch beendet die Berechnung, neuer Lauf ist möglich', async () => {
            const c = await start();
            const source = new CancellationTokenSource();
            const long = run(c, 0, 60_000, source);
            const outcome = long.then(() => 'fertig', () => 'abgebrochen');
            await wait(1_000);

            const before = performance.now();
            await hover(c);
            expect(performance.now() - before).toBeLessThan(200);
            if (childCount() !== undefined) expect(childCount()).toBe(1);

            source.cancel();
            expect(await outcome).toBe('abgebrochen');
            if (childCount() !== undefined) expect(childCount()).toBe(0);

            expect(await run(c, 1, 60_000)).toMatchObject({ total: 1, passed: 1 });
        }, 40_000);

    it.skipIf(name !== 'Bundle' && !existsSync(binary))(
        'Zeitlimit beendet die Berechnung mit einer Meldung', async () => {
            const c = await start();
            const report = await run(c, 0, 300);
            expect(report).toMatchObject({ total: 1, errored: 1 });
            expect(report.results[0].detail).toContain('Zeitüberschreitung');
        }, 40_000);
});
