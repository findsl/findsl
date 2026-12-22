// @vitest-environment jsdom
// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Aufräumen nach gescheitertem Start (#93) — gegen einen GEMOCKTEN Monaco-
 * Stack; geprüft wird nur, was `mountFindslEditor` selbst startet und beendet.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    const calls: string[] = [];
    const fail = new Map<string, unknown>();
    const step = (name: string) => vi.fn(async () => {
        calls.push(name);
        if (fail.has(name)) throw fail.get(name);
    });
    const part = (name: string) => class {
        start = step(`${name}.start`);
        dispose = step(`${name}.dispose`);
        getEditor = () => undefined;
        getLanguageClient = () => (fail.has('client') ? undefined : {});
    };
    /** Der echte `LanguageClientWrapper` bleibt bei einem defekten Worker offen. */
    class Worker { disconnected?: (err: unknown) => void; }
    class Lc extends part('lc') {
        worker: Worker;
        constructor(config: { connection: { options: { realization: () => Worker } } }) {
            super();
            this.worker = config.connection.options.realization();
            const start = this.start;
            this.start = vi.fn(async () => {
                await start();
                if (!fail.has('worker')) return;
                this.worker.disconnected?.(fail.get('worker'));
                await new Promise(() => {});
            });
        }
        init = async () => { this.worker.disconnected = () => {}; };
    }
    return { calls, fail, Api: part('api'), App: part('app'), Lc, Worker };
});

vi.mock('monaco-languageclient/vscodeApiWrapper', () => ({ MonacoVscodeApiWrapper: mocks.Api }));
vi.mock('monaco-languageclient/editorApp', () => ({ EditorApp: mocks.App }));
vi.mock('monaco-languageclient/lcwrapper', () => ({ LanguageClientWrapper: mocks.Lc, LcWorker: mocks.Worker }));
vi.mock('monaco-languageclient/workerFactory', () => ({ configureDefaultWorkerFactory: () => {} }));
vi.mock('@codingame/monaco-vscode-configuration-service-override', () => ({ updateUserConfiguration: vi.fn() }));
vi.mock('@codingame/monaco-vscode-editor-api', () => ({}));
vi.mock('@codingame/monaco-vscode-api/extensions', () => ({
    registerExtension: () => ({ getApi: async () => ({ commands: { registerCommand: () => {} } }) }),
    ExtensionHostKind: { LocalProcess: 1 },
}));
vi.mock('@findsl/web/findsl.tmLanguage.json?raw', () => ({ default: '{}' }));
vi.mock('@findsl/web/language-configuration.json?raw', () => ({ default: '{}' }));

import { mountFindslEditor } from '../src/index.js';

const mount = (onError = vi.fn()) => mountFindslEditor(document.createElement('div'), { onError });

beforeEach(() => {
    mocks.calls.length = 0;
    mocks.fail.clear();
});

describe('mountFindslEditor bei gescheitertem Start (#93)', () => {
    it('beendet Client und Editor, wenn der Client nicht startet', async () => {
        const err = new Error('Worker fehlt');
        mocks.fail.set('lc.start', err);
        await expect(mount()).rejects.toBe(err);
        expect(mocks.calls).toEqual([
            'api.start', 'app.start', 'lc.start', 'lc.dispose', 'app.dispose',
        ]);
    });

    it('beendet nur, was schon gestartet war', async () => {
        const err = new Error('kein Editor');
        mocks.fail.set('app.start', err);
        await expect(mount()).rejects.toBe(err);
        expect(mocks.calls).toEqual(['api.start', 'app.start', 'app.dispose']);
    });

    it('lehnt ab, wenn der Worker beim Start abbricht', async () => {
        // `monaco-languageclient` meldet Fehler als einfaches Objekt.
        const cause = { message: 'Worker reported an error', error: undefined };
        mocks.fail.set('worker', cause);
        await expect(mount()).rejects.toEqual(new Error(cause.message, { cause }));
        expect(mocks.calls.slice(3)).toEqual(['lc.dispose', 'app.dispose']);
    });

    it('räumt auch auf, wenn der Client nach dem Start fehlt', async () => {
        mocks.fail.set('client', true);
        await expect(mount()).rejects.toThrow('konnte nicht starten');
        expect(mocks.calls.slice(3)).toEqual(['lc.dispose', 'app.dispose']);
    });

    it('gibt den Startfehler weiter, auch wenn das Aufräumen scheitert', async () => {
        const err = new Error('Worker fehlt');
        const cleanupErr = new Error('dispose');
        mocks.fail.set('lc.start', err).set('lc.dispose', cleanupErr);
        const onError = vi.fn();
        await expect(mount(onError)).rejects.toBe(err);
        expect(onError.mock.calls).toEqual([[cleanupErr, 'Aufräumen nach gescheitertem Start']]);
        expect(mocks.calls.at(-1)).toBe('app.dispose');
    });

    // Die Sprache ist je Seite nur einmal registriert, `api.dispose` käme zu früh.
    it('beendet beim dispose Client und Editor, nicht die VS-Code-Dienste', async () => {
        const handle = await mount();
        expect(mocks.calls).toEqual(['api.start', 'app.start', 'lc.start']);
        await handle.dispose();
        expect(mocks.calls.slice(3)).toEqual(['lc.dispose', 'app.dispose']);
    });
});
