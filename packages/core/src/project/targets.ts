// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Ziel-Auflösung: Datei | Verzeichnis | Glob-Muster.
 *
 * Übliche Shell-Globs (`examples/**\/*.findsl`) expandiert bereits die Shell.
 * In Anführungszeichen übergebene Muster löst `fs.glob` auf. Jeder konkrete
 * Pfad wird einheitlich behandelt: Verzeichnis → rekursiv `*.findsl`; Datei →
 * aufnehmen, wenn `.findsl`. Ergebnis: absolute, deduplizierte, sortierte
 * Liste (deterministisch).
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/** Glob-Sonderzeichen, an denen ein Ziel als Muster erkannt wird. */
const GLOB_MAGIC = /[*?[\]{}]/;

/**
 * `fs.glob` ist Node-≥22-Core (Mindestversion: `engines`). Der gepinnte
 * `@types/node` deklariert es noch nicht — daher typsicher gekapselt
 * statt eines Dependency-Bumps.
 */
const fsGlob = (fs as unknown as {
    glob(pattern: string): AsyncIterable<string>;
}).glob;

/** Sammelt rekursiv alle `.findsl` unter einem konkreten Pfad. */
async function collectFindsl(absPath: string, into: Set<string>): Promise<void> {
    let st;
    try {
        st = await fs.stat(absPath);
    } catch {
        return;                                // verschwundener Glob-Treffer
    }
    if (st.isFile()) {
        if (absPath.endsWith('.findsl')) into.add(absPath);
        return;
    }
    if (st.isDirectory()) {
        for (const e of await fs.readdir(absPath, { withFileTypes: true })) {
            await collectFindsl(path.join(absPath, e.name), into);
        }
    }
}

export interface Targets {
    readonly files: ReadonlyArray<string>;
    readonly missing: ReadonlyArray<string>;
    /** Verzeichnis des Ziels, über das eine Datei gefunden wurde. */
    readonly targetDirs: ReadonlyMap<string, string>;
}

/**
 * Löst Ziel-Argumente zu einer sortierten Liste absoluter `.findsl`-Pfade
 * auf. `missing` listet nicht-existente Nicht-Glob-Ziele bzw. treffer-
 * lose Glob-Muster für eine hilfreiche Fehlermeldung.
 */
export async function resolveTargets(targets: ReadonlyArray<string>): Promise<Targets> {
    const targetDirs = new Map<string, string>();
    const missing: string[] = [];
    const collect = async (absPath: string, targetDir: string): Promise<void> => {
        const found = new Set<string>();
        await collectFindsl(absPath, found);
        for (const file of found) {
            // Mehrere Ziele treffen dieselbe Datei: das äußere Verzeichnis gilt.
            const known = targetDirs.get(file);
            if (known === undefined || targetDir.length < known.length) {
                targetDirs.set(file, targetDir);
            }
        }
    };
    for (const t of targets) {
        if (GLOB_MAGIC.test(t)) {
            const segments = t.split(/[\\/]/);
            const fixed = segments.slice(0, segments.findIndex((s) => GLOB_MAGIC.test(s)));
            const globDir = path.resolve(`${fixed.join('/')}${fixed.length > 0 ? '/' : ''}`);
            let any = false;
            for await (const m of fsGlob(t)) {
                any = true;
                await collect(path.resolve(String(m)), globDir);
            }
            if (!any) missing.push(t);
        } else {
            const abs = path.resolve(t);
            let isDirectory;
            try {
                isDirectory = (await fs.stat(abs)).isDirectory();
            } catch {
                missing.push(t);
                continue;
            }
            await collect(abs, isDirectory ? abs : path.dirname(abs));
        }
    }
    return { files: [...targetDirs.keys()].sort(), missing, targetDirs };
}
