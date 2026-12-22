// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/** Namens-Vorschläge für Diagnosen („Meintest du …?"). */

/**
 * Liefert den Kandidaten mit der kleinsten Editierdistanz zu `name`, sofern
 * er plausibel ein Tippfehler ist (höchstens 2 Änderungen und höchstens ein
 * Drittel der Länge). Gleichstand → alphabetisch erster (deterministisch).
 */
export function closestName(name: string, candidates: Iterable<string>): string | undefined {
    const limit = Math.min(2, Math.floor(name.length / 3));
    let best: string | undefined;
    let bestDistance = limit + 1;
    for (const c of [...candidates].sort()) {
        if (Math.abs(c.length - name.length) > limit) continue;
        const d = editDistance(name, c);
        if (d > 0 && d < bestDistance) {
            best = c;
            bestDistance = d;
        }
    }
    return best;
}

/** Levenshtein-Distanz (zeilenweise, O(n·m)). */
function editDistance(a: string, b: string): number {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) {
            row.push(Math.min(
                prev[j] + 1,
                row[j - 1] + 1,
                prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
            ));
        }
        prev = row;
    }
    return prev[b.length];
}
