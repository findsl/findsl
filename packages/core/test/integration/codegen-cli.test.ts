// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * CLI-Integrationstest für `findsl codegen` (#82): Dateien, für die `parse`
 * Fehler meldet, werden abgelehnt — Diagnose mit Position, Exit-Code 1,
 * keine Ausgabedatei. Startet das gebaute CLI als Subprozess.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const CLI = join(resolve(__dirname, '../../../..'), 'packages', 'cli', 'out', 'main.js');

describe.skipIf(!existsSync(CLI))('CLI: findsl codegen lehnt fehlerhafte Dateien ab (#82)', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'findsl-codegen-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

    function codegen(files: Record<string, string>, lang: string) {
        for (const [name, content] of Object.entries(files)) {
            const file = join(dir, 'in', name);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, content);
        }
        const out = join(dir, 'out');
        const r = spawnSync('node', [CLI, 'codegen', join(dir, 'in'), '-l', lang, '-o', out],
            { encoding: 'utf-8' });
        const written = existsSync(out)
            ? readdirSync(out, { recursive: true }).map(String) : [];
        return { status: r.status, stderr: r.stderr, written };
    }

    const FEHLER = {
        Syntaxfehler: 'fn Kaputt(x: Ganzzahl): Ganzzahl = x *\n',
        Typfehler: 'konst C: Euro = "text"\n',
        'unbekannter Name': 'fn F(x: Ganzzahl): Ganzzahl = unbekannt(x)\n',
    };
    const FAELLE = Object.entries(FEHLER).flatMap(([art, quelle]) =>
        ['java', 'ts', 'js'].map((lang) => ({ art, quelle, lang })));

    it.each(FAELLE)('$art → Exit 1 ohne Ausgabedatei ($lang)', ({ quelle, lang }) => {
        const r = codegen({ 'kaputt.findsl': quelle, 'gut.findsl': 'konst A: Ganzzahl = 1\n' }, lang);
        expect(r.status).toBe(1);
        expect(r.stderr).toMatch(/kaputt\.findsl: \d+ Fehler/);
        expect(r.stderr).toMatch(/^ {2}\d+:\d+ {2}error/m);
        expect(r.written.filter((f) => /kaputt/i.test(f))).toEqual([]);
        expect(r.written.some((f) => /gut/i.test(f))).toBe(true);
    });

    it('falsche Verwendung eines importierten Symbols wird erkannt', () => {
        const r = codegen({
            'a.findsl': 'fn Doppelt(x: Ganzzahl): Ganzzahl = x * 2\n',
            'b.findsl': 'verwende { Doppelt } aus "./a"\n\nkonst B: Ganzzahl = Doppelt("text")\n',
        }, 'ts');
        expect(r.status).toBe(1);
        expect(r.stderr).toContain('b.findsl: 1 Fehler');
    });

    it('Import mit ../ innerhalb des Basisverzeichnisses bleibt erlaubt', () => {
        const r = codegen({
            'typen/a.findsl': 'fn Doppelt(x: Ganzzahl): Ganzzahl = x * 2\n',
            'steuer/b.findsl': 'verwende { Doppelt } aus "../typen/a"\n\nkonst B: Ganzzahl = Doppelt(2)\n',
        }, 'ts');
        expect(r.stderr).toBe('');
        expect(r.status).toBe(0);
    });
});
