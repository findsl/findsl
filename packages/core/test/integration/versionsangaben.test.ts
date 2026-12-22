// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Versionsangaben, die Renovate nur an einer Stelle ändert, müssen an den
 * anderen nachgezogen werden: Node.js (#96), der Monaco-Stack (#102) und chevrotain.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const json = (file: string) => JSON.parse(read(file));

describe('Node.js-Versionen (#96)', () => {
    const engines: string = json('package.json').engines.node;
    const minimum = /^\^(\d+\.\d+\.\d+)/.exec(engines)?.[1];

    it('cli, core und lsp nennen dieselbe Version wie Langium', () => {
        // Langium ist die strengste Laufzeit-Abhängigkeit.
        expect(engines).toBe(json('node_modules/langium/package.json').engines.node);
        for (const name of ['cli', 'core', 'lsp']) {
            expect(json(`packages/${name}/package.json`).engines.node, name).toBe(engines);
        }
    });

    it('CI prüft die Mindestversion, sonst gilt .node-version', () => {
        const fixed = ['ci', 'release', 'renovate-config-validator']
            .flatMap((name) => [...read(`.github/workflows/${name}.yml`).matchAll(/node-version: *(.+)/g)])
            .map((m) => m[1]);
        expect(fixed).toEqual([minimum]);
    });

    it('Doku und Fehlerformular nennen die Mindestversion', () => {
        for (const file of ['docs/install.md', '.github/ISSUE_TEMPLATE/bug_report.yml']) {
            expect(read(file), file).toContain(minimum);
        }
        const major = read('.node-version').trim();
        for (const file of ['README.md', 'docs/06-build-test-workflow.md']) {
            expect(read(file), file).toContain(`Node.js ${major}`);
        }
    });
});

describe('Gemeinsame Abhängigkeiten mit Langium', () => {
    it('core verlangt denselben chevrotain-Bereich', () => {
        // Sonst liegen beim Nutzer zwei Versionen nebeneinander, und Langium
        // erkennt die Objekte der anderen nicht (1.3.0: Endlosrekursion).
        expect(json('packages/core/package.json').dependencies.chevrotain)
            .toBe(json('node_modules/langium/package.json').dependencies.chevrotain);
    });
});

describe('README der Editor-Pakete (#102)', () => {
    it.each(['editor', 'editor-react'])('%s nennt die Monaco-Versionen aus package.json', (name) => {
        const readme = read(`packages/${name}/README.md`);
        const peers = Object.fromEntries(
            Object.entries(json('packages/editor/package.json').peerDependencies)
                .filter(([dep]) => dep !== '@findsl/web'));
        const named = Object.fromEntries(Object.keys(peers).map((dep) =>
            [dep, new RegExp(`^\\s+"?${dep}@([^\\s"]+)`, 'm').exec(readme)?.[1]]));
        expect(named).toEqual(peers);
    });

    it('editor nennt die gemeinsame @codingame-Version auch im Text', () => {
        const { peerDependencies } = json('packages/editor/package.json');
        expect(read('packages/editor/README.md'))
            .toContain(`(alle \`${peerDependencies['@codingame/monaco-vscode-api']}\`)`);
    });
});
