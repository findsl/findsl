// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Command } from 'commander';
import { loadTargets, oneOf, rejectSyntaxErrors } from '../shared.js';

interface Options {
    readonly format: 'mermaid' | 'html';
    readonly detail: 'struktur' | 'voll';
    readonly params: 'symbole' | 'inline';
    readonly theme: 'default' | 'neutral' | 'dark' | 'forest';
    readonly farben: boolean;
    readonly ohneIntern?: boolean;
    readonly out: string;
}

export function registerPapgen(program: Command): void {
    program
        .command('papgen')
        .description('Erzeugt Programmablaufpläne (DIN-66001-nah) als Mermaid-'
            + 'Markdown oder self-contained HTML über alle .findsl der Ziele. '
            + 'Eine fn = ein Diagramm.')
        .argument('<pfade...>',
            'beliebig viele Ziele: einzelne Dateien, Verzeichnisse (rekursiv) '
            + 'oder Glob-Muster wie "examples/**/*.findsl" — Muster in '
            + 'Anführungszeichen setzen, sonst expandiert die Shell sie selbst')
        .option('-f, --format <fmt>', 'mermaid | html (self-contained, klickbare Links)',
            oneOf('mermaid', 'html'), 'mermaid')
        .option('--detail <stufe>', 'struktur | voll', oneOf('struktur', 'voll'), 'struktur')
        .option('--params <modus>', 'symbole (Parameter als Eingabe-Symbole, Default) | inline',
            oneOf('symbole', 'inline'), 'symbole')
        .option('--theme <name>', 'default | neutral | dark | forest (nur -f mermaid; '
            + 'HTML folgt dem OS-Hell/Dunkel)',
            oneOf('default', 'neutral', 'dark', 'forest'), 'default')
        .option('--no-farben', 'semantische Knoten-Färbung abschalten')
        .option('--ohne-intern', 'interne (_-)Funktionen weglassen — nur öffentliche API')
        .option('-o, --out <ziel>', 'Ausgabe-Basisname (ohne Endung)', 'papgen')
        .addHelpText('after', `
Beispiele:
  $ findsl papgen examples/kst/kst.findsl -o examples/kst/out/kst-pap
  $ findsl papgen examples --detail voll --params symbole --theme neutral -o /tmp/findsl-pap`)
        .action(async (ziele: string[], options: Options) => {
            process.exitCode = await run(ziele, options);
        });
}

async function run(ziele: string[], options: Options): Promise<number> {
    const { format: fmt, detail, params, theme } = options;
    const { buildPapModel } = await import('@findsl/core/papgen/model.js');
    const project = await loadTargets(ziele);
    await rejectSyntaxErrors(project);

    const model = await buildPapModel(project.files, {
        detail, params, publicOnly: !!options.ohneIntern,
    });
    const base = path.resolve(options.out);
    await fs.mkdir(path.dirname(base), { recursive: true });
    const mermaidOpts = { theme, farben: options.farben };
    let outPath: string;
    if (fmt === 'html') {
        // Self-contained HTML (mermaid inline) — klickbare Links, Hover.
        const { renderHtml } = await import('@findsl/core/papgen/html.js');
        outPath = `${base}.html`;
        await fs.writeFile(outPath, renderHtml(model, mermaidOpts), 'utf-8');
    } else {
        const { renderModuleMarkdown } = await import('@findsl/core/papgen/mermaid.js');
        outPath = `${base}.md`;
        await fs.writeFile(outPath,
            model.map((m) => renderModuleMarkdown(m, mermaidOpts)).join('\n\n'), 'utf-8');
    }
    const graphs = model.reduce((n, m) => n + m.graphs.length, 0);
    // `--theme` wirkt nur auf Mermaid; bei HTML steuert das OS die
    // Helligkeit — daher dort nicht melden (sonst irreführend).
    const stil = fmt === 'html' ? detail : `${detail}, ${theme}`;
    console.log(`✓ ${model.length} Modul(e), ${graphs} Ablaufpläne (${stil}) → `
        + `${path.basename(outPath)}`);
    return project.missing.length > 0 ? 1 : 0;
}
