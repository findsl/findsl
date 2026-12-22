// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/** Lizenzdateien für Pakete und Archive (`scripts/license-files.mjs`, #94). */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error — reines JS-Skript ohne Typdeklaration
import { formatNotices, packageDir, readPackage } from '../../../../scripts/license-files.mjs';

const root = path.resolve(import.meta.dirname, '../../../..');
const dirs: string[] = [];

function pkg(json: object, files: Record<string, string> = {}): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findsl-lic-'));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(json));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return dir;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('license-files', () => {
    it('findet das Paket zu einer Bundle-Eingabe', () => {
        expect(packageDir('/r/node_modules/langium/lib/x.js')).toBe('/r/node_modules/langium');
        expect(packageDir('/r/node_modules/@a/b/x.js')).toBe('/r/node_modules/@a/b');
        expect(packageDir('/r/node_modules/a/node_modules/b/x.js')).toBe('/r/node_modules/a/node_modules/b');
        expect(packageDir('C:\\r\\node_modules\\a\\x.js')).toBe('C:/r/node_modules/a');
        expect(packageDir('/r/packages/core/src/x.ts')).toBeUndefined();
    });

    it('liest Lizenz und Hinweise auf weitere Fremdsoftware', () => {
        const dir = pkg({ name: 'a', version: '1.0.0', license: 'ISC' }, {
            'LICENSE.md': 'Text A', THIRD_PARTY_NOTICES: 'Text B', 'README.md': 'nein',
        });
        expect(readPackage(dir)).toEqual({ name: 'a', version: '1.0.0', license: 'ISC', texts: ['Text A', 'Text B'] });
    });

    it('setzt den MIT-Text ein, wenn nur die Datei fehlt', () => {
        const [text] = readPackage(pkg({ name: 'a', license: 'MIT', author: 'Eva Muster <e@example.org>' })).texts;
        expect(text).toContain('Copyright (c) Eva Muster\n');
        expect(text).toContain('Permission is hereby granted');
    });

    it('bricht ab, wenn ein Lizenztext fehlt', () => {
        const p = readPackage(pkg({ name: 'ohne-text', version: '2.0.0', license: 'BSD-3-Clause' }));
        expect(() => formatNotices([p])).toThrow('ohne-text@2.0.0');
    });

    it('jedes npm-Paket legt die Lizenzdateien beim Packen bei', () => {
        for (const name of fs.readdirSync(path.join(root, 'packages'))) {
            const file = path.join(root, 'packages', name, 'package.json');
            const { files, scripts } = JSON.parse(fs.readFileSync(file, 'utf8'));
            expect(files, name).toEqual(expect.arrayContaining(['LICENSE-COMMERCIAL.md', 'NOTICE']));
            expect(scripts.prepack, name).toContain('license-files.mjs');
        }
    });
});
