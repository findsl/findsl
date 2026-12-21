// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

import { tsToJs as tsZuJs } from './transpile.js';
import { emitTsModule, emitTsTestModule, type TsModuleFile } from '../emit-ts/emitter.js';
import type { IrModule, IrTestModule } from '../ir/nodes.js';
import type { EmbeddedRuntimeFile } from '../emit-ts/runtime-files-ts.generated.js';

export { tsZuJs };

/** `<Name>.ts` → `<Name>.js` (auch `<Name>.test.ts` → `<Name>.test.js`). */
function tsNameToJs(name: string): string {
    return name.replace(/\.ts$/, '.js');
}

/** Rendert ein `IrModule` zu einer `.js`-Datei (TS-Emitter + Typ-Strip). */
export function emitJsModule(m: IrModule): TsModuleFile {
    const ts = emitTsModule(m);
    return { fileName: tsNameToJs(ts.fileName), code: tsZuJs(ts.code) };
}

/** Rendert ein `IrTestModule` zu einer `*.test.js`-Vitest-Spec (Strip). */
export function emitJsTestModule(
    m: IrTestModule,
    testImport?: (pfad: string) => string,
): TsModuleFile {
    const ts = emitTsTestModule(m, testImport);
    return { fileName: tsNameToJs(ts.fileName), code: tsZuJs(ts.code) };
}

/**
 * TS-Runtime-Dateien → JS: `relPath` `.ts`→`.js`, Inhalt gestrippt.
 * Aus derselben eingebetteten Quelle wie das TS-Target (Lockstep).
 */
export function stripRuntimeToJs(
    files: ReadonlyArray<EmbeddedRuntimeFile>,
): ReadonlyArray<EmbeddedRuntimeFile> {
    return files.map((f) => ({ relPath: tsNameToJs(f.relPath), content: tsZuJs(f.content) }));
}
