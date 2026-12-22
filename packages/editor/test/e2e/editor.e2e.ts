// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Web-Editor in Chromium (#100): Start, Hervorhebung, check, generate,
 * evaluate, dispose. Baut die Testseite wie ein Konsument mit Vite.
 *
 * `CHROMIUM_PATH` nutzt einen vorhandenen Browser; sonst gilt
 * `npx playwright install chromium`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { build, preview, type PreviewServer } from 'vite';
import type { FindslEditorHandle, mountFindslEditor } from '../../src/index.js';

declare global {
    interface Window {
        mountFindslEditor: typeof mountFindslEditor;
        handle: FindslEditorHandle;
        changes: number;
    }
}

const SOURCE = `fn Doppelt(x: Euro): Euro = x * 2

prüfe "Doppelt" {
    testfall "zwei" { Doppelt(2) == 4 }
    testfall "falsch" { Doppelt(2) == 5 }
}
`;

describe('@findsl/editor im Browser', () => {
    const root = resolve(__dirname);
    const outDir = mkdtempSync(join(tmpdir(), 'findsl-editor-e2e-'));
    const errors: string[] = [];
    let server: PreviewServer;
    let browser: Browser;
    let page: Page;

    beforeAll(async () => {
        await build({
            root, logLevel: 'error', configFile: false,
            worker: { format: 'es' },
            build: { outDir, emptyOutDir: true, minify: false, target: 'esnext', chunkSizeWarningLimit: 50_000 },
        });
        // Der LSP-Worker liegt wie beim Konsumenten unter /findsl-web/.
        cpSync(resolve(__dirname, '../../../web/dist'), join(outDir, 'findsl-web'), { recursive: true });
        server = await preview({
            root, logLevel: 'error', configFile: false, build: { outDir }, preview: { port: 0 },
        });
        browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
        page = await browser.newPage();
        page.on('pageerror', (err) => errors.push(err.message));
        await page.goto(server.resolvedUrls!.local[0]);
        await page.waitForFunction(() => 'mountFindslEditor' in window);
        await page.evaluate(async (initialCode) => {
            window.changes = 0;
            window.handle = await window.mountFindslEditor(
                document.getElementById('editor')!,
                { initialCode, theme: 'light', onChange: () => { window.changes++; } });
        }, SOURCE);
    });

    afterAll(async () => {
        await browser?.close();
        await server?.close();
        rmSync(outDir, { recursive: true, force: true });
    });

    it('zeigt den Quelltext und die Startpfeile der Testfälle', async () => {
        expect(await page.evaluate(() => window.handle.getCode())).toBe(SOURCE);
        await page.waitForSelector('.view-line');
        expect(await page.locator('.findsl-editor__playglyph').count()).toBe(2);
    });

    it('check: führt die Testfälle aus', async () => {
        const result = await page.evaluate(() => window.handle.check());
        expect(result).toMatchObject({ passed: 1, total: 2 });
        expect(result.cases.map((c) => c.status)).toEqual(['pass', 'fail']);
    });

    it.each(['java', 'ts', 'js', 'markdown'] as const)('generate: %s', async (target) => {
        const result = await page.evaluate(
            (t) => window.handle.generate(t, { className: 'Beispiel' }), target);
        expect(result.error).toBeUndefined();
        expect(result.artifact?.filename).toContain('Beispiel');
        expect(result.artifact?.text).toMatch(/doppelt/i);
    });

    it('evaluate: Wert und Fehler', async () => {
        expect(await page.evaluate(() => window.handle.evaluate('Doppelt(21)')))
            .toMatchObject({ ok: true, value: '42', type: 'Euro' });
        expect(await page.evaluate(() => window.handle.evaluate('Gibtesnicht(1)')))
            .toMatchObject({ ok: false });
    });

    it('onChange: meldet Eingaben, aber nicht setCode', async () => {
        await page.evaluate((code) => window.handle.setCode(code), SOURCE);
        expect(await page.evaluate(() => window.changes)).toBe(0);
        await page.locator('.view-line').first().click();
        await page.keyboard.press('Home');
        await page.keyboard.type('// ');
        await page.waitForFunction(() => window.changes > 0);
    });

    it('dispose: entfernt den Editor, ein zweiter Aufruf schadet nicht', async () => {
        await page.evaluate(async () => {
            await window.handle.dispose();
            await window.handle.dispose();
        });
        expect(await page.locator('.view-line').count()).toBe(0);
        expect(errors).toEqual([]);
    });
});
