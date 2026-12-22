// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/** Zielsprachen: `java` (#7), `ts` (#99), `js` (#101, Typ-Strip des TS). */
export type TargetLanguage = 'java' | 'ts' | 'js';

/** Keine weiteren Targets geplant (TS/JS-Initiative #41 abgeschlossen). */
export const GEPLANTE_SPRACHEN = [] as const;

export const UNTERSTUETZTE_SPRACHEN: ReadonlyArray<TargetLanguage> = ['java', 'ts', 'js'];

export function istUnterstuetzteSprache(s: string): s is TargetLanguage {
    return (UNTERSTUETZTE_SPRACHEN as ReadonlyArray<string>).includes(s);
}
