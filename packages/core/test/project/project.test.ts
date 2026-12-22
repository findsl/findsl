// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/** Öffentliche API von `@findsl/core` (#98) und Projekt-Codegen (#97), ohne Unterprozess. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { loadProject, ProjectError, type Project, type TargetLanguage } from '../../src/index.js';

const FN = 'fn Doppelt(x: Ganzzahl): Ganzzahl = x * 2\n';
const importing = (name: string, source: string): string =>
    `verwende { ${name} } aus "${source}"\n`;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'findsl-projekt-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function write(files: Record<string, string>): void {
    for (const [name, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), content);
    }
}

/** Ohne Hinweise wie „keine @Quelle-Annotation". */
const errorsOf = (project: Project) => project.diagnostics.filter((d) => d.severity === 'error');

describe('loadProject', () => {
    it('liefert Dateien, fehlende Ziele und Diagnosen mit Position', async () => {
        write({ 'a.findsl': FN, 'b.findsl': '\nkonst C: Euro = "text"\n' });
        const project = await loadProject([dir, join(dir, 'fehlt')]);
        expect(project.files.map((f) => basename(f))).toEqual(['a.findsl', 'b.findsl']);
        expect(project.missing).toEqual([join(dir, 'fehlt')]);
        expect(errorsOf(project)).toHaveLength(1);
        expect(errorsOf(project)[0]).toMatchObject({
            file: join(dir, 'b.findsl'), line: 2, severity: 'error',
        });
    });

    it('meldet falsche Verwendung importierter Namen', async () => {
        write({
            'a.findsl': FN,
            'b.findsl': importing('Doppelt', './a') + 'konst B: Ganzzahl = Doppelt("text")\n',
        });
        const project = await loadProject(dir);
        expect(errorsOf(project).map((d) => basename(d.file))).toEqual(['b.findsl']);
    });

    it('root: ungültig, Datei außerhalb, Import außerhalb', async () => {
        write({
            'src/a.findsl': FN,
            'test/b.findsl': importing('Doppelt', '../src/a') + 'konst B: Ganzzahl = Doppelt(1)\n',
        });
        const inDir = (name: string): string => join(dir, name);
        await expect(loadProject(dir, { root: inDir('fehlt') })).rejects.toThrow(ProjectError);
        await expect(loadProject(inDir('test'), { root: inDir('src') })).rejects.toThrow(ProjectError);
        expect(errorsOf(await loadProject(inDir('test')))[0].code).toBe('outside-root');
        expect(errorsOf(await loadProject(inDir('test'), { root: dir }))).toEqual([]);
    });
});

describe('check', () => {
    it('Testergebnis je Datei; Fehler in einem Import nennen dessen Diagnosen', async () => {
        write({
            'gut.findsl': FN,
            'gut.test.findsl': importing('Doppelt', './gut')
                + 'prüfe "x" { testfall "zwei" { Doppelt(2) == 4 } }\n',
            'kaputt.findsl': 'konst A: Euro = "text"\n',
            'kaputt.test.findsl': importing('A', './kaputt')
                + 'prüfe "x" { testfall "a" { A == 1 } }\n',
        });
        const checks = new Map((await (await loadProject(dir)).check())
            .map((c) => [basename(c.file), c]));
        expect(checks.get('gut.test.findsl')?.report).toMatchObject({ total: 1, passed: 1 });
        const error = checks.get('kaputt.test.findsl')?.loadError;
        expect(error?.message).toContain('kann nicht geladen werden');
        expect(basename(error!.diagnostics[0].file)).toBe('kaputt.findsl');
    });

    it('timeoutMs beendet eine lange Auswertung', async () => {
        write({ 'fib.test.findsl': `fn Fib(n: Ganzzahl): Ganzzahl = wähle {
    falls n < 2 -> n
    sonst -> Fib(n - 1) + Fib(n - 2)
}
prüfe "x" { testfall "lang" { Fib(40) == 1 } }
` });
        const [{ report }] = await (await loadProject(dir)).check({ timeoutMs: 200 });
        expect(report?.results[0].detail).toContain('Zeitüberschreitung');
    });
});

describe('generate', () => {
    const generate = async (language: TargetLanguage = 'java', options = {}) => {
        const { files, problems } = await (await loadProject(dir, { root: dir })).generate(language, options);
        return {
            paths: files.filter((f) => f.kind !== 'runtime').map((f) => `${f.kind}:${f.path}`),
            files,
            problems,
        };
    };

    it('Verzeichnisse werden Packages, Tests und Runtime sind getrennt', async () => {
        write({
            'steuer/a.findsl': FN,
            'steuer/a.test.findsl': importing('Doppelt', './a')
                + 'prüfe "x" { testfall "zwei" { Doppelt(2) == 4 } }\n',
        });
        const { paths, files, problems } = await generate();
        expect(problems).toEqual([]);
        expect(paths).toEqual([
            'module:steuer/A.java', 'module:steuer/AImpl.java',
            'module:steuer/SteuerFactory.java', 'test:steuer/ATest.java',
        ]);
        expect(files.some((f) => f.kind === 'runtime')).toBe(true);
    });

    it('fehlerhafte Datei wird übersprungen, ihr Nutzer ebenso', async () => {
        write({
            'a.findsl': 'konst A: Euro = "text"\n',
            'b.findsl': importing('A', './a') + 'konst B: Euro = A\n',
            'c.findsl': FN,
        });
        const { paths, problems } = await generate('ts');
        expect(paths).toEqual(['module:C.ts']);
        expect(problems.map((p) => basename(p.file!))).toEqual(['a.findsl', 'b.findsl']);
        expect(problems[1].message).toContain('Import-Ziel a.findsl');
    });

    it('zwei Quellen mit gleichem Zielnamen: nur die erste entsteht', async () => {
        write({
            'a-b.findsl': FN, 'a_b.findsl': FN,
            'a-b.test.findsl': 'prüfe "x" { testfall "a" { 1 == 1 } }\n',
            'a_b.test.findsl': 'prüfe "x" { testfall "a" { 1 == 1 } }\n',
        });
        const { paths, problems } = await generate('ts');
        expect(paths).toHaveLength(2);
        expect(problems.map((p) => p.message)).toEqual([
            expect.stringMatching(/^Namens-Kollision ".*" \(bereits aus a-b\.findsl\)/),
            expect.stringMatching(/^Testklassen-Kollision ".*" \(bereits aus a-b\.test\.findsl\)/),
        ]);
    });

    it('Testdatei als Import-Ziel wird abgelehnt', async () => {
        write({
            'a.test.findsl': FN,
            'b.findsl': importing('Doppelt', './a.test') + 'konst B: Ganzzahl = Doppelt(1)\n',
        });
        const { problems } = await generate('ts');
        expect(problems[0].message).toContain('Testdatei');
    });

    it('zyklischer Import erzeugt für die beteiligten Dateien keinen Code', async () => {
        write({
            'a.findsl': importing('B', './b') + 'konst A: Ganzzahl = 1\n',
            'b.findsl': importing('A', './a') + 'konst B: Ganzzahl = 1\n',
        });
        const project = await loadProject(dir);
        expect(errorsOf(project).map((d) => d.message))
            .toEqual([expect.stringContaining('Zyklischer Import'), expect.stringContaining('Zyklischer Import')]);
        const { files, problems } = await project.generate('java');
        expect(files).toEqual([]);
        expect(problems).toHaveLength(2);
    });

    it('getrenntes Testverzeichnis: relative Importe zeigen auf die Module', async () => {
        write({
            'p/a.findsl': FN,
            'p/a.test.findsl': importing('Doppelt', './a')
                + 'prüfe "x" { testfall "zwei" { Doppelt(2) == 4 } }\n',
        });
        const testCode = async (options: object): Promise<string> =>
            (await generate('ts', options)).files.find((f) => f.kind === 'test')!.content;
        expect(await testCode({})).toMatch(/from '\.\/A\.js'/);
        expect(await testCode({ outDir: resolve('/o/src'), testOutDir: resolve('/o/test') }))
            .toMatch(/from "\.\.\/\.\.\/src\/p\/A\.js"/);
    });

    it('js: Runtime mit package.json', async () => {
        write({ 'a.findsl': FN });
        const { files } = await generate('js');
        const pkg = files.find((f) => f.path === 'package.json');
        expect(JSON.parse(pkg!.content)).toMatchObject({ type: 'module' });
        expect(files.every((f) => !f.path.endsWith('.ts'))).toBe(true);
    });
});
