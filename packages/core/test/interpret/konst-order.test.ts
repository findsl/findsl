// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/** Reihenfolge und Zyklen von Konstanten (#91): Typprüfung, Interpreter, Codegen. */

import { describe, expect, it } from 'vitest';
import { lowerProgram } from '../../src/codegen/lower/lower.js';
import { runPruefe } from '../../src/interpret/pruefe.js';
import { typeCheckProgram } from '../../src/language/findsl-types.js';
import { orderKonstanten } from '../../src/language/konst-order.js';
import { parseSource } from '../helpers/parse.js';

const order = async (source: string): Promise<string[]> =>
    orderKonstanten(await parseSource(source)).order.map((k) => k.name);

async function typeErrors(source: string): Promise<string[]> {
    const messages: string[] = [];
    typeCheckProgram(await parseSource(source), (_node, message) => messages.push(message));
    return messages;
}

describe('Reihenfolge der Konstanten (#91)', () => {
    it('Vorwärtsverweis: Typprüfung und Auswertung akzeptieren ihn', async () => {
        const source = `konst A: Ganzzahl = B * 2
konst B: Ganzzahl = 3
prüfe "x" { testfall "a" { A == 6 } }
`;
        expect(await typeErrors(source)).toEqual([]);
        expect(runPruefe(await parseSource(source))).toMatchObject({ total: 1, passed: 1 });
    });

    it('Typfehler über einen Vorwärtsverweis wird erkannt', async () => {
        expect(await typeErrors('konst A: Ganzzahl = B\nkonst B: Text = "t"\n')).toHaveLength(1);
    });

    it('gültige Quelltextreihenfolge bleibt unverändert', async () => {
        expect(await order(
            'konst C: Ganzzahl = 1\nkonst A: Ganzzahl = 2\nkonst B: Ganzzahl = A + C\n',
        )).toEqual(['C', 'A', 'B']);
    });

    it('Abhängigkeit über Funktion, Feld-Default und Text-Einsetzung', async () => {
        expect(await order('konst A: Ganzzahl = F(1)\nfn F(x: Ganzzahl): Ganzzahl = x + B\nkonst B: Ganzzahl = 1\n'))
            .toEqual(['B', 'A']);
        expect(await order('konst A: D = D()\ndatensatz D(x: Ganzzahl = B)\nkonst B: Ganzzahl = 1\n'))
            .toEqual(['B', 'A']);
        expect(await order('konst A: Text = "Wert ${B}"\nkonst B: Ganzzahl = 1\n'))
            .toEqual(['B', 'A']);
    });

    it('gleichnamiger Parameter ist kein Verweis', async () => {
        const source = 'konst A: Ganzzahl = F(1)\nfn F(A: Ganzzahl): Ganzzahl = A + 1\n';
        expect(orderKonstanten(await parseSource(source)).cycles).toEqual([]);
    });

    it('Codegen ordnet die Konstanten, andere Deklarationen bleiben stehen', async () => {
        const program = await parseSource(
            'konst A: Ganzzahl = B\nfn F(x: Ganzzahl): Ganzzahl = x\nkonst B: Ganzzahl = 3\n');
        const ir = lowerProgram(program, { javaPackage: undefined, className: 'M', imports: [] });
        expect(ir.decls.map((d) => d.name)).toEqual(['B', 'F', 'A']);
    });
});

describe('Zyklische Konstanten (#91)', () => {
    it.each([
        ['direkt', 'konst A: Ganzzahl = A + 1\n', 'A → A'],
        ['zwei Konstanten', 'konst A: Ganzzahl = B\nkonst B: Ganzzahl = A\n', 'A → B → A'],
        ['über eine Funktion',
            'konst A: Ganzzahl = F(1)\nfn F(x: Ganzzahl): Ganzzahl = x + A\n', 'A → F → A'],
    ])('%s: genau eine Meldung, Auswertung bricht ab', async (_name, source, path) => {
        const cyclic = (await typeErrors(source)).filter((m) => m.includes('Zyklische'));
        expect(cyclic).toHaveLength(1);
        expect(cyclic[0]).toContain(path);
        const report = runPruefe(await parseSource(source));
        expect(report.results[0]).toMatchObject({ status: 'error' });
        expect(report.results[0].detail).toContain(path);
    });

    it('rekursive Funktion ohne Konstante ist kein Zyklus', async () => {
        const source = 'konst A: Ganzzahl = F(3)\nfn F(n: Ganzzahl): Ganzzahl = wähle {\n'
            + '    falls n < 1 -> 0\n    sonst -> F(n - 1)\n}\n';
        expect(await typeErrors(source)).toEqual([]);
        expect(orderKonstanten(await parseSource(source)).order).toHaveLength(1);
    });
});
