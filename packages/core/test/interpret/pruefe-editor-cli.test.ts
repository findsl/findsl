// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Testlauf im Editor (`runSinglePruefe`) und in der CLI (`loadModuleGraph` +
 * `runPruefe`) melden für dieselben Dateien dasselbe (#90). Dazu das
 * Zeitlimit des Interpreters (#89).
 */

import { describe, expect, it } from 'vitest';
import { EmptyFileSystem, URI } from 'langium';
import { withTimeLimit } from '../../src/interpret/interpreter.js';
import { loadModuleGraph } from '../../src/interpret/module-loader.js';
import { errorReport, runPruefe, runSinglePruefe, type PruefeReport } from '../../src/interpret/pruefe.js';
import { createFindslServices } from '../../src/language/findsl-module.js';
import type { Program } from '../../src/language/generated/ast.js';

const TEST = 'verwende { A } aus "./a"\nprüfe "x" { testfall "a" { A == 6 } }\n';

async function both(files: Record<string, string>): Promise<{ editor: PruefeReport; cli: PruefeReport }> {
    const { shared } = createFindslServices(EmptyFileSystem);
    const programs = new Map<string, Program>();
    for (const [name, text] of Object.entries(files)) {
        const uri = URI.file(`/projekt/${name}.findsl`);
        const doc = shared.workspace.LangiumDocumentFactory.fromString<Program>(text, uri);
        await shared.workspace.DocumentBuilder.build([doc], { validation: false });
        programs.set(uri.fsPath, doc.parseResult.value);
    }
    const entryPath = URI.file('/projekt/t.test.findsl').fsPath;
    const editor = runSinglePruefe([...programs.values()], programs.get(entryPath)!, 0);
    const cli = await loadModuleGraph(entryPath, async (p) => {
        const hit = programs.get(p);
        if (!hit) throw new Error('nicht im Arbeitsbereich gefunden');
        return hit;
    }).then(runPruefe, (err: unknown) =>
        errorReport('<modul-graph-initialisierung>', (err as Error).message));
    return { editor, cli };
}

describe('Editor und CLI melden dasselbe (#90)', () => {
    it.each([
        ['Fehler im importierten Modul', { a: 'konst A: Ganzzahl = 1 / 0\n', 't.test': TEST }, /./],
        ['Zyklus zwischen Konstanten',
            { a: 'konst A: Ganzzahl = B\nkonst B: Ganzzahl = A\n', 't.test': TEST }, /A → B → A/],
        ['fehlendes Modul', { 't.test': TEST }, /Import "\.\/a" kann nicht geladen werden/],
        ['zyklischer Import', {
            a: 'verwende { B } aus "./b"\nkonst A: Ganzzahl = B\n',
            b: 'verwende { A } aus "./a"\nkonst B: Ganzzahl = A\n',
            't.test': TEST,
        }, /Zyklischer Import/],
    ])('%s', async (_name, files, message) => {
        const { editor, cli } = await both(files);
        expect(editor.results[0]).toMatchObject({
            status: 'error', testfallLabel: '<modul-graph-initialisierung>',
        });
        expect(editor.results[0].detail).toMatch(message);
        expect(editor).toEqual(cli);
    });

    it('Beispiel aus #90 besteht auf beiden Wegen', async () => {
        const { editor, cli } = await both({
            a: 'konst A: Ganzzahl = B * 2\nkonst B: Ganzzahl = 3\n', 't.test': TEST,
        });
        expect(editor).toMatchObject({ total: 1, passed: 1 });
        expect(editor).toEqual(cli);
    });

    it('Syntaxfehler im importierten Modul wird genannt', async () => {
        const { editor } = await both({ a: 'konst A: Ganzzahl = \n', 't.test': TEST });
        expect(editor.results[0].detail).toMatch(/a\.findsl enthält Syntaxfehler/);
    });
});

describe('Zeitlimit des Interpreters (#89)', () => {
    it('beendet eine lange Auswertung und wirkt danach nicht weiter', async () => {
        const { shared } = createFindslServices(EmptyFileSystem);
        const doc = shared.workspace.LangiumDocumentFactory.fromString<Program>(`
fn Fib(n: Ganzzahl): Ganzzahl = wähle {
    falls n < 2 -> n
    sonst -> Fib(n - 1) + Fib(n - 2)
}
prüfe "x" {
    testfall "lang" { Fib(40) == 1 }
    testfall "kurz" { Fib(10) == 55 }
}
`, URI.file('/fib.findsl'));
        await shared.workspace.DocumentBuilder.build([doc], { validation: false });
        const program = doc.parseResult.value;
        const start = Date.now();
        const report = withTimeLimit(200, () => runPruefe(program));
        expect(Date.now() - start).toBeLessThan(3_000);
        expect(report.results[0]).toMatchObject({ status: 'error' });
        expect(report.results[0].detail).toContain('Zeitüberschreitung');
        expect(runSinglePruefe([program], program, 0, 1)).toMatchObject({ total: 1, passed: 1 });
    });
});
