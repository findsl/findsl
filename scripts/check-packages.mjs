#!/usr/bin/env node
// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Installiert die gepackten npm-Pakete in ein leeres Verzeichnis und benutzt
 * sie wie ein Nutzer: CLI, `@findsl/core` als Bibliothek, Start des LSP-Servers.
 *
 * Nur so fallen Fehler auf, die das Lockfile und die Workspace-Links im Repo
 * verdecken. In 1.3.0 lagen beim Nutzer zwei Versionen von `chevrotain`
 * nebeneinander, und jeder Aufruf der CLI brach ab.
 *
 * Voraussetzung: `npm run build && npm run build:editors`. Braucht die
 * npm-Registry für die Fremdpakete.
 */

import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'findsl-pakete-'));
const app = path.join(dir, 'app');

const run = (command, args, cwd = app) => execFileSync(command, args,
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const bin = (pkg, file) => path.join(app, 'node_modules', '@findsl', pkg, file);

/** Startet den Server über stdio und wartet auf die Antwort auf `initialize`. */
function checkLsp() {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [bin('lsp', 'out/main.js'), '--stdio'], { cwd: app });
        let output = '';
        const finish = (error) => {
            clearTimeout(timer);
            child.kill();
            if (error) reject(new Error(`LSP-Server: ${error}\n${output}`));
            else resolve();
        };
        const timer = setTimeout(() => finish('keine Antwort nach 20 s'), 20_000);
        for (const stream of [child.stdout, child.stderr]) {
            stream.on('data', (chunk) => {
                output += chunk;
                if (output.includes('"capabilities"')) finish();
            });
        }
        child.on('error', (error) => finish(error.message));
        child.on('exit', (code) => finish(`beendet mit Code ${code}`));
        const body = JSON.stringify({
            jsonrpc: '2.0', id: 1, method: 'initialize',
            params: { processId: null, rootUri: null, capabilities: {} },
        });
        child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    });
}

try {
    // `web` ist gebündelt, `editor` und `editor-react` brauchen einen Browser
    // (`npm run test:e2e`); diese drei haben kein eigenes Laufzeit-`node_modules`.
    for (const name of ['core', 'cli', 'lsp']) {
        run('npm', ['pack', '--silent', '-w', `@findsl/${name}`, '--pack-destination', dir], root);
    }
    const tarballs = readdirSync(dir).filter((f) => f.endsWith('.tgz')).map((f) => path.join(dir, f));

    mkdirSync(app);
    writeFileSync(path.join(app, 'package.json'), '{ "private": true, "type": "module" }\n');
    run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error', ...tarballs]);

    cpSync(path.join(root, 'examples', 'kst'), path.join(app, 'kst'), { recursive: true });
    run(process.execPath, [bin('cli', 'out/main.js'), 'test', 'kst']);
    console.log('✓ CLI');

    writeFileSync(path.join(app, 'core.mjs'), `
        import { loadProject } from '@findsl/core';
        const project = await loadProject('kst');
        const checks = await project.check();
        const { files, problems } = await project.generate('ts');
        const errors = project.diagnostics.filter((d) => d.severity === 'error');
        if (errors.length + problems.length > 0 || checks.length === 0 || files.length === 0) {
            throw new Error('@findsl/core liefert ein unerwartetes Ergebnis');
        }
    `);
    run(process.execPath, ['core.mjs']);
    console.log('✓ @findsl/core');

    await checkLsp();
    console.log('✓ LSP-Server');
} catch (error) {
    console.error(`✗ ${error.stdout || ''}${error.message}`);
    process.exitCode = 1;
} finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
