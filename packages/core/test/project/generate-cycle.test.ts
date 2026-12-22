// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/** Zyklische Komposition: `loadProject` lehnt sie vorher ab, `generateCode` prüft selbst (#97). */

import { expect, it } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateCode } from '../../src/codegen/index.js';
import { parseSource } from '../helpers/parse.js';

it('Zyklus zwischen Packages: Problem statt Factory', async () => {
    const baseDir = resolve('/projekt');
    const load = async (name: string, source: string) => {
        const filePath = resolve(baseDir, name);
        return { filePath, program: await parseSource(source, { uri: pathToFileURL(filePath).href }) };
    };
    const { files, problems } = generateCode([
        await load('a/x.findsl', 'verwende { G } aus "../b/y"\nfn F(n: Ganzzahl): Ganzzahl = G(n)\n'),
        await load('b/y.findsl', 'verwende { F } aus "../a/x"\nfn G(n: Ganzzahl): Ganzzahl = F(n)\n'),
    ], { language: 'java', baseDir });
    expect(problems).toHaveLength(1);
    expect(problems[0].file).toBeUndefined();
    expect(problems[0].message).toContain('Zyklische Modul-Komposition');
    expect(files.some((f) => f.path.endsWith('Factory.java'))).toBe(false);
    expect(files.some((f) => f.path === 'a/X.java')).toBe(true);
});
