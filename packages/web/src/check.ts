// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * `findsl/check` — führt die `prüfe`-Fälle des offenen Dokuments bit-genau wie
 * CLI-`test` aus (`runPruefe`, derselbe decimal.js-Interpreter). Single-File:
 * das Dokument liegt im LSP-`LangiumDocuments` (vom Editor geöffnet).
 */

import { URI } from 'langium';
import { withTimeLimit } from '@findsl/core/interpret/interpreter.js';
import { PRUEFE_TIMEOUT_DEFAULT_MS } from '@findsl/core/interpret/pruefe-job.js';
import { runPruefe } from '@findsl/core/interpret/pruefe.js';
import type { Program } from '@findsl/core/language/generated/ast.js';
import type { CheckResult, Diagnostic, PruefeCase } from './types.js';

interface SharedLike {
    workspace: {
        LangiumDocuments: {
            getDocument(uri: URI): {
                parseResult: { value: unknown };
                diagnostics?: Array<Omit<Diagnostic, 'message'> & {
                    message: string | { value: string };
                }>;
            } | undefined;
        };
        DocumentBuilder: {
            build(docs: unknown[], opts?: { validation?: boolean }): Promise<void>;
        };
    };
}

function jetzt(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export async function runCheck(shared: SharedLike, uri: string): Promise<CheckResult> {
    const t0 = jetzt();
    const document = shared.workspace.LangiumDocuments.getDocument(URI.parse(uri));
    if (!document) {
        return { cases: [], passed: 0, total: 0, durationMs: 0, error: `Dokument nicht offen: ${uri}` };
    }
    try {
        // Linking/Validierung sicherstellen (runPruefe braucht aufgelöste Refs).
        await shared.workspace.DocumentBuilder.build([document], { validation: true });
        const program = document.parseResult.value as Program;
        // Ohne Limit blockierte eine endlose Auswertung den Worker (#89).
        const report = withTimeLimit(PRUEFE_TIMEOUT_DEFAULT_MS, () => runPruefe(program));

        const cases: PruefeCase[] = report.results.map((r) => ({
            name: r.pruefeName ? `${r.pruefeName} › ${r.testfallLabel}` : r.testfallLabel,
            status: r.status,
            message: r.detail || undefined,
        }));

        return {
            cases,
            passed: report.passed,
            total: report.total,
            durationMs: Math.round(jetzt() - t0),
            // LSP 3.18 erlaubt MarkupContent. Die Web-API liefert weiterhin Text.
            diagnostics: document.diagnostics?.map(d => ({
                ...d,
                message: typeof d.message === 'string' ? d.message : d.message.value,
            })) ?? [],
        };
    } catch (err) {
        return {
            cases: [], passed: 0, total: 0, durationMs: Math.round(jetzt() - t0),
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
