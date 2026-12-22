// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * CLI: Projektverzeichnis (`--root`, #88/#105), Exit-Codes und feste
 * Optionswerte (#92). Startet das gebaute CLI als Subprozess.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const CLI = join(resolve(__dirname, '../../../..'), 'packages', 'cli', 'out', 'main.js');

const QUELLE = 'fn Doppelt(x: Ganzzahl): Ganzzahl = x * 2\n';
const TEST = `verwende { Doppelt } aus "../src/x"

prüfe "x" {
    testfall "zwei" { Doppelt(2) == 4 }
}
`;

describe.skipIf(!existsSync(CLI))('CLI: Ziele, Projektverzeichnis und Exit-Codes', () => {
    let dir: string;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'findsl-cli-'));
        write('a/src/x.findsl', QUELLE);
        write('a/tests/x.test.findsl', TEST);
    });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    function write(name: string, content: string): void {
        const file = join(dir, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    }
    function findsl(cwd: string, ...args: string[]) {
        const r = spawnSync(process.execPath, [CLI, ...args], { cwd: join(dir, cwd), encoding: 'utf-8' });
        return { status: r.status, output: r.stdout + r.stderr };
    }

    describe.each(['parse', 'test'])('%s: Import aus einem Nachbarordner (#88)', (befehl) => {
        it.each([
            ['Verzeichnis im Arbeitsverzeichnis', '.', ['a']],
            ['Datei im Arbeitsverzeichnis', '.', ['a/tests/x.test.findsl']],
            ['Verzeichnis außerhalb des Arbeitsverzeichnisses', 'leer', ['../a']],
            ['Glob außerhalb des Arbeitsverzeichnisses', 'leer', ['../a/**/*.findsl']],
            ['Datei und Verzeichnis, die sie enthält', 'leer', ['../a/tests/x.test.findsl', '../a']],
            ['Datei mit --root', 'leer', ['../a/tests/x.test.findsl', '--root', '../a']],
        ])('%s', (_name, cwd, args) => {
            mkdirSync(join(dir, 'leer'));
            const r = findsl(cwd, befehl, ...args);
            expect(r.output).not.toContain('außerhalb');
            expect(r.status).toBe(0);
        });

        it('außerhalb des Projektverzeichnisses: abgelehnt, mit Hinweis auf --root', () => {
            const r = findsl('a/tests', befehl, 'x.test.findsl');
            expect(r.status).toBe(1);
            expect(r.output).toContain('liegt außerhalb des erlaubten Projektverzeichnisses');
            expect(r.output).toContain('--root <verzeichnis>');
        });

        it('--root: Ziel liegt außerhalb oder Verzeichnis fehlt', () => {
            const outside = findsl('.', befehl, 'a/tests', '--root', 'a/src');
            expect(outside.status).toBe(1);
            expect(outside.output).toContain('Außerhalb des Projektverzeichnisses a/src');
            const missing = findsl('.', befehl, 'a', '--root', 'nixda');
            expect(missing.status).toBe(1);
            expect(missing.output).toContain('nixda');
        });
    });

    it.each([
        ['parse', []], ['test', []],
        ['docgen', ['-f', 'md', '-o', 'out/d']], ['papgen', ['-o', 'out/p']],
    ])('%s: fehlendes Ziel neben vorhandenem → Exit 1 (#92)', (befehl, optionen) => {
        const r = findsl('.', befehl, 'nixda', 'a', ...optionen);
        expect(r.status).toBe(1);
        expect(r.output).toContain('nixda');
        expect(findsl('.', befehl, 'a', ...optionen).status).toBe(0);
    });

    it.each([
        ['docgen', '--format', 'pdf'],
        ['papgen', '--format', 'mermaid'],
        ['papgen', '--detail', 'struktur'],
        ['papgen', '--params', 'inline'],
        ['papgen', '--theme', 'forest'],
    ])('%s %s: ungültiger Wert nennt die erlaubten (#92)', (befehl, option, erlaubt) => {
        const r = findsl('.', befehl, 'a', option, 'quatsch');
        expect(r.status).toBe(1);
        expect(r.output).toContain('Erlaubt sind:');
        expect(r.output).toContain(erlaubt);
        expect(readdirSync(dir)).toEqual(['a']);
    });

    it.each(['docgen', 'papgen'])('%s: Syntaxfehler bricht ohne Ausgabe ab (#92)', (befehl) => {
        write('a/kaputt.findsl', 'fn Kaputt(x: Ganzzahl): Ganzzahl = x *\n');
        const r = findsl('.', befehl, 'a', '-o', 'out/d');
        expect(r.status).toBe(1);
        expect(r.output).toMatch(/kaputt\.findsl: Syntaxfehler/);
        expect(r.output).toMatch(/^ {2}\d+:\d+ {2}error/m);
        expect(existsSync(join(dir, 'out'))).toBe(false);
    });

    it.each(['docgen', 'papgen'])('%s: Typfehler wird gemeldet, Ausgabe entsteht (#92)', (befehl) => {
        write('a/typ.findsl', 'konst C: Euro = "text"\n');
        const r = findsl('.', befehl, 'a', '-o', 'out/d', '-f', befehl === 'docgen' ? 'md' : 'mermaid');
        expect(r.status).toBe(0);
        expect(r.output).toMatch(/⚠ .*typ\.findsl: 1 Fehler/);
        expect(existsSync(join(dir, 'out', 'd.md'))).toBe(true);
    });
});
