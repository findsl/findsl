// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Installiert das `.vsix` in ein frisches VS Code und prüft Diagnosen und
 * einen Testlauf (#100). Unter Linux ohne Bildschirm mit `xvfb-run` starten.
 *
 * `FINDSL_VSIX`: vorhandenes Paket statt neu zu bauen.
 * `VSCODE_PATH`: vorhandenes VS Code statt es herunterzuladen.
 */

import { afterAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';

const app = resolve(__dirname, '../..');
// Kurz halten: VS Code legt darin einen Socket an (höchstens 103 Zeichen).
const dir = mkdtempSync(join(tmpdir(), 'fvs-'));
afterAll(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

function packageVsix(): string {
    const vsix = join(dir, 'findsl.vsix');
    execFileSync('npx', ['--yes', '@vscode/vsce', 'package', '--no-dependencies', '--out', vsix],
        { cwd: app, stdio: 'pipe', shell: process.platform === 'win32' });
    return vsix;
}

it('VS Code mit installiertem .vsix: Diagnosen und Testlauf', async () => {
    const vsix = process.env.FINDSL_VSIX ? resolve(process.env.FINDSL_VSIX) : packageVsix();
    const vscodeExecutablePath = process.env.VSCODE_PATH ?? await downloadAndUnzipVSCode();

    const workspace = join(dir, 'ws');
    mkdirSync(workspace);
    writeFileSync(join(workspace, 'fehler.findsl'), 'konst A: Euro = "text"\n');
    writeFileSync(join(workspace, 'rechnen.findsl'), 'fn Doppelt(x: Ganzzahl): Ganzzahl = x * 2\n');
    writeFileSync(join(workspace, 'rechnen.test.findsl'), `verwende { Doppelt } aus "./rechnen"

prüfe "Doppelt" {
    testfall "richtig" { Doppelt(2) == 4 }
    testfall "falsch" { Doppelt(2) == 5 }
}
`);

    const profile = [`--user-data-dir=${join(dir, 'u')}`, `--extensions-dir=${join(dir, 'x')}`];
    // Root (Container) startet VS Code nur ohne Sandbox.
    const sandbox = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
    const [cli] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
    execFileSync(cli, ['--install-extension', vsix, ...profile, ...sandbox],
        { stdio: 'pipe', shell: process.platform === 'win32' });

    const host = join(__dirname, 'host');
    const exitCode = await runTests({
        vscodeExecutablePath,
        extensionDevelopmentPath: host,
        extensionTestsPath: join(host, 'suite.cjs'),
        launchArgs: [workspace, ...profile, ...sandbox, '--disable-workspace-trust', '--disable-gpu'],
    });
    expect(exitCode).toBe(0);
});
