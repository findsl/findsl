// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/** Die Beispiele im README von `@findsl/core` laufen gegen das gebaute Paket (#98). */

import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repoRoot = resolve(__dirname, '../../../..');
const readme = readFileSync(join(repoRoot, 'packages/core/README.md'), 'utf-8');
const examples = [...readme.matchAll(/^### (.+)$[^]*?^```js\n([^]*?)^```$/gm)]
    .map(([, title, code]) => ({ title, code }));

describe.skipIf(!existsSync(join(repoRoot, 'packages/core/out/index.js')))('README-Beispiele', () => {
    // Im Repo, damit Node `@findsl/core` über node_modules findet.
    const dir = mkdtempSync(join(repoRoot, 'packages/core/out/readme-'));
    afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

    it('es gibt drei', () => { expect(examples).toHaveLength(3); });

    it.each(examples)('$title', ({ title, code }) => {
        const file = join(dir, `${title.replace(/\W/g, '')}.mjs`);
        writeFileSync(file, code);
        const r = spawnSync(process.execPath, [file], { cwd: repoRoot, encoding: 'utf-8' });
        expect(r.stderr).toBe('');
        expect(r.status).toBe(0);
        expect(r.stdout).not.toBe('');
    });
});
