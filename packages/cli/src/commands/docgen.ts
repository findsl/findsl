// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Command } from 'commander';
import { loadTargets, oneOf, rejectSyntaxErrors } from '../shared.js';

interface Options {
    readonly format: 'md' | 'html' | 'pdf' | 'all';
    readonly out: string;
    readonly kopf?: string;
}

export function registerDocgen(program: Command): void {
    program
        .command('docgen')
        .description('Generiert aggregierte Doku (MD/HTML/PDF) über alle '
            + '.findsl der Ziele (mehrere/Verzeichnis/Glob).')
        .argument('<pfade...>',
            'beliebig viele Ziele: einzelne Dateien, Verzeichnisse (rekursiv) '
            + 'oder Glob-Muster wie "examples/**/*.findsl" — Muster in '
            + 'Anführungszeichen setzen, sonst expandiert die Shell sie selbst')
        .option('-f, --format <fmt>', 'md | html | pdf | all',
            oneOf('md', 'html', 'pdf', 'all'), 'all')
        .option('-o, --out <ziel>', 'Ausgabe-Basisname (ohne Endung)', 'doc')
        .option('-k, --kopf <datei>', 'Markdown-Datei mit Front-Matter für '
            + 'Titelseite/Einleitung (fehlt sie, werden Titel/Untertitel '
            + 'aus dem ersten Modul abgeleitet)')
        .addHelpText('after', `
Beispiele:
  $ findsl docgen examples/kst -o examples/kst/out/kstg-doc -k examples/kst/kstg-doc.kopf.md
  $ findsl docgen examples -f pdf -o /tmp/findsl-gesamt
  $ findsl docgen 'examples/**/*.findsl' -f html -o /tmp/findsl-doc`)
        .action(async (ziele: string[], options: Options) => {
            process.exitCode = await run(ziele, options);
        });
}

async function run(ziele: string[], options: Options): Promise<number> {
    const { buildDocModel } = await import('@findsl/core/docgen/model.js');
    const { renderMarkdown } = await import('@findsl/core/docgen/markdown.js');
    const { ladeKopf, aufloesenKopf } = await import('@findsl/core/docgen/kopf.js');
    const project = await loadTargets(ziele);
    await rejectSyntaxErrors(project);
    const model = await buildDocModel(project.files);
    // Explizite Kopf-Datei hat Vorrang; fehlt sie, Titel/Untertitel
    // aus dem ersten Modul ableiten.
    const kopf = aufloesenKopf(
        await ladeKopf(options.kopf
            ? path.resolve(options.kopf) : undefined),
        model,
    );
    const stand = new Date().toISOString().slice(0, 10);
    const fmt = options.format;
    const want = (f: string): boolean => fmt === 'all' || fmt === f;
    const base = path.resolve(options.out);
    // Zielverzeichnis anlegen, damit `-o <dir>/out/<name>` ohne
    // vorher existierendes Verzeichnis funktioniert (Konvention:
    // generierte Doku liegt im `out/`-Unterverzeichnis).
    await fs.mkdir(path.dirname(base), { recursive: true });
    const written: string[] = [];

    if (want('md')) {
        await fs.writeFile(`${base}.md`, renderMarkdown(model, { kopf }), 'utf-8');
        written.push(`${base}.md`);
    }
    if (want('html')) {
        const { renderHtml } = await import('@findsl/core/docgen/html.js');
        await fs.writeFile(`${base}.html`, renderHtml(model, { stand, kopf }), 'utf-8');
        written.push(`${base}.html`);
    }
    if (want('pdf')) {
        const { renderPdf } = await import('@findsl/core/docgen/pdf.js');
        await fs.writeFile(`${base}.pdf`, await renderPdf(model, { stand, kopf }));
        written.push(`${base}.pdf`);
    }
    const decls = model.modules.reduce((n, m) => n + m.decls.length, 0);
    console.log(`✓ ${model.modules.length} Module, ${decls} Deklarationen → `
        + written.map((w) => path.basename(w)).join(', '));
    return project.missing.length > 0 ? 1 : 0;
}
