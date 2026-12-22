// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * CLI-Befehle im selben Prozess (#100): Ausgaben, Fehlerfälle und Exit-Codes.
 * Den Start als Programm prüfen die Tests in `packages/core/test/integration`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '../src/program.js';

const SOURCE = `/// Verdoppelt.
fn Doppelt(x: Ganzzahl): Ganzzahl = x * 2
`;
const test = (expected: number): string => `verwende { Doppelt } aus "../src/x"

prüfe "x" {
    testfall "zwei" { Doppelt(2) == ${expected} }
}
`;

describe('CLI-Befehle', () => {
    const cwd = process.cwd();
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'findsl-cli-'));
        write('src/x.findsl', SOURCE);
        write('tests/x.test.findsl', test(4));
        process.chdir(dir);
    });
    afterEach(() => {
        process.chdir(cwd);
        rmSync(dir, { recursive: true, force: true });
    });

    function write(name: string, content: string): void {
        const file = join(dir, name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    }

    async function findsl(...args: string[]): Promise<{ status: number; output: string }> {
        const lines: string[] = [];
        const spies = (['log', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m)
            .mockImplementation((...a: unknown[]) => { lines.push(a.join(' ')); }));
        const before = process.exitCode;
        process.exitCode = undefined;
        try {
            await main(['node', 'findsl', ...args], '0.0.0');
            return { status: Number(process.exitCode ?? 0), output: lines.join('\n') };
        } finally {
            process.exitCode = before;
            spies.forEach((s) => { s.mockRestore(); });
        }
    }

    describe('parse', () => {
        it('fehlerfreie Datei, ausführlich', async () => {
            const r = await findsl('parse', '-v', 'src/x.findsl');
            expect(r).toMatchObject({ status: 0 });
            expect(r.output).toContain('src/x.findsl erfolgreich geparst');
            expect(r.output).toContain('AST-Knoten');
        });

        it('fehlerhafte Datei: Position, Zusammenfassung und Exit-Code 1', async () => {
            write('src/kaputt.findsl', 'fn (');
            const r = await findsl('parse', 'src');
            expect(r.status).toBe(1);
            expect(r.output).toMatch(/kaputt\.findsl: \d+ Fehler\n\s+1:4\s+error/);
            expect(r.output).toContain('2 Dateien geprüft, 1 mit Fehlern');
        });
    });

    describe('test', () => {
        it('bestanden, mit Einzelergebnissen', async () => {
            const r = await findsl('test', '-v', '.');
            expect(r.status).toBe(0);
            expect(r.output).toContain('zwei');
            expect(r.output).toContain('✓ tests/x.test.findsl');
        });

        it('fehlgeschlagen: Exit-Code 1', async () => {
            write('tests/x.test.findsl', test(5));
            const r = await findsl('test', '.');
            expect(r.status).toBe(1);
            expect(r.output).toContain('✗ tests/x.test.findsl');
        });

        it('Datei ohne prüfe-Block', async () => {
            const r = await findsl('test', 'src/x.findsl');
            expect(r).toMatchObject({ status: 0 });
            expect(r.output).toContain('keine prüfe-Blöcke');
        });

        it('fehlender Import: Exit-Code 1 mit Dateiname', async () => {
            rmSync(join(dir, 'src'), { recursive: true });
            const r = await findsl('test', 'tests');
            expect(r.status).toBe(1);
            expect(r.output).toContain('x.test.findsl');
        });

        it('--reporter teamcity', async () => {
            const r = await findsl('test', '--reporter', 'teamcity', '.');
            expect(r.status).toBe(0);
            expect(r.output).toContain("##teamcity[testStarted name='zwei'");
        });
    });

    describe('codegen', () => {
        it.each([['java', '.java'], ['ts', '.ts'], ['js', '.js']])('%s', async (lang, ext) => {
            const r = await findsl('codegen', '.', '-l', lang, '-o', 'out', '-t', 'out-test');
            expect(r.status).toBe(0);
            const files = [...readdirSync('out', { recursive: true }), ...readdirSync('out-test', { recursive: true })]
                .map(String);
            expect(files.some((f) => f.endsWith(ext))).toBe(true);
            expect(files.some((f) => /test/i.test(f))).toBe(true);
        });

        it('Syntaxfehler: nennt die Datei, Exit-Code 1', async () => {
            write('src/kaputt.findsl', 'fn (');
            const r = await findsl('codegen', '.', '-o', 'out');
            expect(r.status).toBe(1);
            expect(r.output).toContain('kaputt.findsl');
        });

        it('leeres Verzeichnis: nichts erzeugt', async () => {
            mkdirSync('leer');
            const r = await findsl('codegen', 'leer', '-o', 'out');
            expect(r.status).toBe(1);
            expect(existsSync('out')).toBe(false);
        });
    });

    describe('docgen und papgen', () => {
        it.each([['md', '.md'], ['html', '.html']])('docgen -f %s', async (format, ext) => {
            const r = await findsl('docgen', 'src', '-f', format, '-o', 'doku/d');
            expect(r.status).toBe(0);
            expect(readFileSync(`doku/d${ext}`, 'utf-8')).toContain('Doppelt');
        });

        it('docgen: Titel aus der Kopfdatei', async () => {
            write('kopf.md', '---\ntitel: Mein Handbuch\n---\n');
            const r = await findsl('docgen', 'src', '-f', 'md', '-k', 'kopf.md');
            expect(r.status).toBe(0);
            expect(readFileSync('doc.md', 'utf-8')).toContain('# Mein Handbuch');
        });

        it('papgen -f mermaid', async () => {
            const r = await findsl('papgen', 'src', '-f', 'mermaid', '-o', 'pap');
            expect(r.status).toBe(0);
            const [file] = readdirSync('.').filter((f) => f.startsWith('pap'));
            expect(readFileSync(file, 'utf-8')).toContain('flowchart');
        });
    });

    it.each(['parse', 'test', 'docgen', 'codegen', 'papgen'])('%s: Ziel fehlt', async (command) => {
        const r = await findsl(command, 'gibtesnicht');
        expect(r.status).toBe(1);
        expect(r.output).toContain('gibtesnicht');
    });
});
