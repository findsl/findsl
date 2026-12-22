// @vitest-environment jsdom
// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Lebenszyklus-Tests der <FindslEditor>-Bindung (#162) — testet die React-
 * Logik (Mount/Dispose, cancel-Race, Ref-Delegation, Theme-live) gegen ein
 * GEMOCKTES `@findsl/editor`; kein echter Monaco/Browser nötig.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { createRef, StrictMode } from 'react';

const mocks = vi.hoisted(() => {
    const handle = {
        getCode: vi.fn(() => 'CODE'),
        setCode: vi.fn(),
        check: vi.fn(async () => ({ cases: [], passed: 0, total: 0, durationMs: 0 })),
        generate: vi.fn(async () => ({ ok: true })),
        evaluate: vi.fn(async () => ({ ok: true, value: '42', type: 'Ganzzahl', text: '42' })),
        onChange: vi.fn(() => () => {}),
        onRun: vi.fn(() => () => {}),
        setTheme: vi.fn(),
        dispose: vi.fn(async () => {}),
        advanced: { client: {}, uri: 'file:///workspace/main.findsl' },
    };
    const state = { lastOpts: undefined as Record<string, unknown> | undefined,
        deferred: false, resolve: (() => {}) as () => void,
        reject: (() => {}) as (err: unknown) => void };
    const mountFindslEditor = vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        state.lastOpts = opts;
        if (state.deferred) {
            return new Promise((res, rej) => { state.resolve = () => res(handle); state.reject = rej; });
        }
        return Promise.resolve(handle);
    });
    return { handle, state, mountFindslEditor };
});

vi.mock('@findsl/editor', () => ({ mountFindslEditor: mocks.mountFindslEditor }));

// eslint-disable-next-line import/first
import { FindslEditor, type FindslEditorRef } from '../src/index.js';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.deferred = false;
});

describe('<FindslEditor> Lebenszyklus (#162)', () => {
    it('mountet mit gemappten Optionen und meldet onReady', async () => {
        const onReady = vi.fn();
        render(<FindslEditor defaultValue="modul m" theme="dark" onReady={onReady} />);
        await waitFor(() => expect(onReady).toHaveBeenCalledWith(mocks.handle));
        expect(mocks.state.lastOpts?.initialCode).toBe('modul m');
        expect(mocks.state.lastOpts?.theme).toBe('dark');
    });

    it('disposed das Handle beim Unmount', async () => {
        const onReady = vi.fn();
        const { unmount } = render(<FindslEditor onReady={onReady} />);
        await waitFor(() => expect(onReady).toHaveBeenCalled());
        unmount();
        expect(mocks.handle.dispose).toHaveBeenCalledTimes(1);
    });

    it('disposed auch bei Unmount VOR Mount-Abschluss (cancel-Race / StrictMode)', async () => {
        mocks.state.deferred = true;
        const onReady = vi.fn();
        const { unmount } = render(<FindslEditor onReady={onReady} />);
        unmount();                 // Cleanup feuert, während mount() noch pendet
        mocks.state.resolve();     // mount() löst erst JETZT auf
        await waitFor(() => expect(mocks.handle.dispose).toHaveBeenCalled());
        expect(onReady).not.toHaveBeenCalled();   // kein onReady für abgebrochenen Mount
    });

    it('Ref delegiert check/generate/evaluate/getCode ans Handle', async () => {
        const ref = createRef<FindslEditorRef>();
        render(<FindslEditor ref={ref} />);
        await waitFor(() => expect(ref.current?.handle).toBe(mocks.handle));
        await ref.current!.check();
        expect(mocks.handle.check).toHaveBeenCalled();
        await ref.current!.generate('java');
        expect(mocks.handle.generate).toHaveBeenCalledWith('java', undefined);
        const ev = await ref.current!.evaluate('40 + 2');
        expect(mocks.handle.evaluate).toHaveBeenCalledWith('40 + 2');
        expect(ev.text).toBe('42');
        expect(ref.current!.getCode()).toBe('CODE');
    });

    it('StrictMode-Doppel-Mount: genau ein lebendes Handle, kein verwaister Editor', async () => {
        const onReady = vi.fn();
        // StrictMode invoked Effects im Dev-Build doppelt (mount→cleanup→mount):
        // der erste, abgebrochene Mount muss disposed werden, der zweite lebt.
        const { unmount } = render(
            <StrictMode><FindslEditor onReady={onReady} /></StrictMode>,
        );
        expect(mocks.mountFindslEditor).toHaveBeenCalledTimes(2);   // zwei Effect-Läufe
        await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));   // nur der lebende Mount
        expect(mocks.handle.dispose).toHaveBeenCalledTimes(1);          // der abgebrochene erste
        unmount();
        expect(mocks.handle.dispose).toHaveBeenCalledTimes(2);          // + der lebende beim Unmount
    });

    it('theme-Prop-Wechsel wird live via setTheme angewandt (kein Re-Mount)', async () => {
        const onReady = vi.fn();
        const { rerender } = render(<FindslEditor theme="light" onReady={onReady} />);
        await waitFor(() => expect(onReady).toHaveBeenCalled());
        mocks.mountFindslEditor.mockClear();
        rerender(<FindslEditor theme="dark" onReady={onReady} />);
        await waitFor(() => expect(mocks.handle.setTheme).toHaveBeenCalledWith('dark'));
        expect(mocks.mountFindslEditor).not.toHaveBeenCalled();   // kein Re-Mount
    });

    it('meldet einen gescheiterten Start genau einmal an onError (#93)', async () => {
        mocks.state.deferred = true;
        const onError = vi.fn();
        const onReady = vi.fn();
        const ref = createRef<FindslEditorRef>();
        render(<FindslEditor ref={ref} onError={onError} onReady={onReady} />);
        const err = new Error('Client startet nicht');
        mocks.state.reject(err);
        await waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((r) => setTimeout(r));
        expect(onError.mock.calls).toEqual([[err, 'mount']]);
        expect(onReady).not.toHaveBeenCalled();
        expect(ref.current?.handle).toBeNull();
    });

    it('warnt auf der Konsole, wenn onError fehlt (#93)', async () => {
        mocks.state.deferred = true;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        render(<FindslEditor />);
        const err = new Error('Client startet nicht');
        mocks.state.reject(err);
        await waitFor(() => expect(warn).toHaveBeenCalledWith('[findsl-editor] mount', err));
        warn.mockRestore();
    });

    it('meldet einen gescheiterten Start nach dem Unmount nicht mehr (#93)', async () => {
        mocks.state.deferred = true;
        const onError = vi.fn();
        const { unmount } = render(<FindslEditor onError={onError} />);
        unmount();
        mocks.state.reject(new Error('zu spät'));
        await new Promise((r) => setTimeout(r));
        expect(onError).not.toHaveBeenCalled();
    });

    it('übernimmt einen Theme-Wechsel während des Starts (#93)', async () => {
        mocks.state.deferred = true;
        const onReady = vi.fn();
        const { rerender } = render(<FindslEditor theme="light" onReady={onReady} />);
        rerender(<FindslEditor theme="dark" onReady={onReady} />);
        expect(mocks.handle.setTheme).not.toHaveBeenCalled();
        mocks.state.resolve();
        await waitFor(() => expect(onReady).toHaveBeenCalled());
        expect(mocks.handle.setTheme.mock.calls).toEqual([['dark']]);
    });

    it('setzt das Theme nach dem Start nicht erneut, wenn es gleich blieb', async () => {
        const onReady = vi.fn();
        render(<FindslEditor theme="dark" onReady={onReady} />);
        await waitFor(() => expect(onReady).toHaveBeenCalled());
        expect(mocks.handle.setTheme).not.toHaveBeenCalled();
    });
});
