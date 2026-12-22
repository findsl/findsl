// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/** Logisches Editor-Theme. `'auto'` folgt `prefers-color-scheme`. */
export type FindslEditorTheme = 'light' | 'dark' | 'auto' | FindslEditorThemeSpec;

export interface FindslEditorThemeSpec {
    base: 'light' | 'dark';
    /**
     * VS-Code-`colorCustomizations` als **sRGB-Hex** (`#rrggbb`) — KEIN oklch.
     * Der Konsument liefert bereits aufgelöste Farben (Theme-Quelle bleibt
     * beim Konsumenten). Beispiel: `{ "editor.background": "#fdfcfa" }`.
     */
    colorCustomizations?: Record<string, string>;
    /** Überschreibt die Default-Regel `*.internal → italic`. */
    semanticTokenColorCustomizations?: Record<string, unknown>;
}
