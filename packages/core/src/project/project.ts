// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Öffentliche API von `@findsl/core`: ein Projekt laden, prüfen, ausführen
 * und Code daraus erzeugen. Die CLI nutzt dieselben Funktionen.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { AstUtils, URI, type LangiumDocument } from 'langium';
import { NodeFileSystem } from 'langium/node';
import type { GeneratedCode, TargetLanguage } from '../codegen/index.js';
import { withTimeLimit } from '../interpret/interpreter.js';
import {
    loadModuleGraph,
    OutsideRootError,
    realPath,
    type LoadedModule,
    type ParseFile,
} from '../interpret/module-loader.js';
import { runPruefe, type PruefeReport } from '../interpret/pruefe.js';
import { createFindslServices } from '../language/findsl-module.js';
import { asImportResolver, buildHeaderRegistry } from '../language/findsl-scope.js';
import { typeCheckProgram } from '../language/findsl-types.js';
import { isProgram, type Program } from '../language/generated/ast.js';
import { commonBase, isWithinRoot } from '../language/import-path.js';
import { resolveTargets, type Targets } from './targets.js';

export interface ProjectDiagnostic {
    /** Absoluter Pfad. */
    readonly file: string;
    /** Zeile und Spalte ab 1. */
    readonly line: number;
    readonly col: number;
    readonly severity: 'error' | 'warning' | 'info' | 'hint';
    readonly message: string;
    readonly code?: ProblemCode;
}

/** `outside-root`: ein Import verlässt das Projektverzeichnis. */
export type ProblemCode = 'outside-root';

/** Ergebnis der `prüfe`-Blöcke einer Datei. */
export interface FileCheck {
    readonly file: string;
    /** Fehlt, wenn die Datei oder ein Import nicht geladen werden konnte. */
    readonly report?: PruefeReport;
    readonly loadError?: {
        readonly message: string;
        readonly code?: ProblemCode;
        /** Fehler der Datei, an der das Laden scheiterte. */
        readonly diagnostics: ReadonlyArray<ProjectDiagnostic>;
    };
}

export interface LoadOptions {
    /**
     * Projektverzeichnis: Importe dürfen nur Dateien darin laden. Standard:
     * das Arbeitsverzeichnis, wenn das Ziel darin liegt, sonst das
     * Verzeichnis des Ziels.
     */
    readonly root?: string;
}

export interface GenerateOptions {
    /**
     * Wurzel der Package-Struktur. Standard: das geladene Verzeichnis, bei
     * mehreren Zielen ihr gemeinsamer Ordner.
     */
    readonly baseDir?: string;
    /**
     * Geplante Ausgabeverzeichnisse. Nur nötig, wenn Tests getrennt von den
     * Modulen liegen sollen: davon hängen ihre relativen Importe ab.
     */
    readonly outDir?: string;
    readonly testOutDir?: string;
}

export interface Project {
    /** Geladene Dateien, absolut und sortiert. */
    readonly files: ReadonlyArray<string>;
    /** Ziele, zu denen es keine Datei gibt. */
    readonly missing: ReadonlyArray<string>;
    /** Fehler, Warnungen und Hinweise aller Dateien. */
    readonly diagnostics: ReadonlyArray<ProjectDiagnostic>;
    /** Führt die `prüfe`-Blöcke aller Dateien aus. */
    check(options?: { readonly timeoutMs?: number }): Promise<ReadonlyArray<FileCheck>>;
    /** Erzeugt Code, ohne etwas zu schreiben. Fehlerhafte Dateien fehlen darin. */
    generate(language: TargetLanguage, options?: GenerateOptions): Promise<GeneratedCode>;
}

/** Ungültige Angabe beim Laden, zum Beispiel ein fehlendes Projektverzeichnis. */
export class ProjectError extends Error {}

/**
 * Lädt `.findsl`-Dateien.
 *
 * @param targets Dateien, Verzeichnisse (rekursiv) oder Glob-Muster
 * @throws ProjectError bei ungültigem `options.root`
 */
export async function loadProject(
    targets: string | ReadonlyArray<string>, options: LoadOptions = {},
): Promise<Project> {
    return loadSourceProject(typeof targets === 'string' ? [targets] : targets, options);
}

/** Wie `loadProject`, mit Zugriff auf die Syntaxbäume (intern, für die CLI). */
export async function loadSourceProject(
    targets: ReadonlyArray<string>, options: LoadOptions = {},
): Promise<SourceProject> {
    const resolved = await resolveTargets(targets);
    const rootOf = await projectRoots(resolved, options.root);
    const project = new SourceProject(resolved, rootOf);
    await project.load();
    return project;
}

interface Source {
    readonly file: string;
    readonly document: LangiumDocument;
    readonly program: Program | undefined;
    readonly hasSyntaxErrors: boolean;
    /** Diagnosen der Datei für sich, ohne importierte Module. */
    readonly own: ReadonlyArray<ProjectDiagnostic>;
}

/** Eine Datei mit Fehlern hält das Laden eines Modul-Graphs an. */
class BrokenSourceError extends Error {
    constructor(message: string, readonly diagnostics: ReadonlyArray<ProjectDiagnostic>) {
        super(message);
    }
}

export class SourceProject implements Project {
    readonly files: ReadonlyArray<string>;
    readonly missing: ReadonlyArray<string>;
    readonly diagnostics: ProjectDiagnostic[] = [];

    private readonly services = createFindslServices(NodeFileSystem, 'production').Findsl;
    private readonly sources = new Map<string, Promise<Source>>();
    private readonly targetDirs: ReadonlySet<string>;

    constructor(targets: Targets, private readonly rootOf: (file: string) => string) {
        this.files = targets.files;
        this.missing = targets.missing;
        this.targetDirs = new Set(targets.targetDirs.values());
    }

    async load(): Promise<void> {
        for (const file of this.files) {
            this.diagnostics.push(...await this.diagnose(await this.source(file)));
        }
    }

    diagnosticsOf(file: string): ReadonlyArray<ProjectDiagnostic> {
        return this.diagnostics.filter((d) => d.file === file);
    }

    /** Geparste Datei; jede Datei wird nur einmal gelesen. */
    source(file: string): Promise<Source> {
        let source = this.sources.get(file);
        if (!source) {
            source = this.parse(file);
            this.sources.set(file, source);
        }
        return source;
    }

    async check(options: { readonly timeoutMs?: number } = {}): Promise<FileCheck[]> {
        const run = (modules: ReadonlyArray<LoadedModule>): PruefeReport => {
            const { timeoutMs } = options;
            return timeoutMs === undefined
                ? runPruefe(modules) : withTimeLimit(timeoutMs, () => runPruefe(modules));
        };
        const out: FileCheck[] = [];
        for (const file of this.files) {
            let modules;
            try {
                modules = await this.moduleGraph(file, async (absPath) => {
                    const { program, own } = await this.source(absPath);
                    const errors = own.filter((d) => d.severity === 'error');
                    if (errors.length > 0 || !program) {
                        throw new BrokenSourceError(
                            `${absPath} enthält ${errors.length} Fehler.`, errors);
                    }
                    return program;
                });
            } catch (err) {
                out.push({ file, loadError: {
                    message: errorMessage(err), code: problemCode(err),
                    diagnostics: brokenDiagnostics(err),
                } });
                continue;
            }
            out.push({ file, report: run(modules) });
        }
        return out;
    }

    async generate(language: TargetLanguage, options: GenerateOptions = {}): Promise<GeneratedCode> {
        // Erst hier laden: der Codegen zieht den TypeScript-Compiler nach.
        const { generateCode } = await import('../codegen/index.js');
        const modules: LoadedModule[] = [];
        const problems: GeneratedCode['problems'][number][] = [];
        for (const file of this.files) {
            const { program } = await this.source(file);
            const errors = this.diagnosticsOf(file).filter((d) => d.severity === 'error').length;
            if (errors > 0 || !program) {
                problems.push({ file, message: `${errors} Fehler — Codegen übersprungen.` });
            } else {
                modules.push({ filePath: file, program });
            }
        }
        const code = generateCode(modules, {
            language,
            baseDir: path.resolve(options.baseDir ?? this.defaultBaseDir()),
            outDir: options.outDir,
            testOutDir: options.testOutDir,
        });
        return { files: code.files, problems: [...problems, ...code.problems] };
    }

    private defaultBaseDir(): string {
        const [only, ...more] = this.targetDirs;
        return only !== undefined && more.length === 0 ? only : commonBase(this.files);
    }

    private moduleGraph(file: string, parse: ParseFile): Promise<ReadonlyArray<LoadedModule>> {
        // Path-Traversal-Schutz (#73): `verwende … aus "…"` darf nur Dateien
        // im Projektverzeichnis laden.
        return loadModuleGraph(file, parse, { allowedRoot: this.rootOf(file) });
    }

    private async parse(file: string): Promise<Source> {
        const { shared } = this.services;
        const document = shared.workspace.LangiumDocumentFactory.fromString(
            await fs.readFile(file, 'utf-8'), URI.file(file));
        await shared.workspace.DocumentBuilder.build([document], { validation: true });
        const { value, lexerErrors, parserErrors } = document.parseResult;
        return {
            file,
            document,
            program: isProgram(value) ? value : undefined,
            hasSyntaxErrors: lexerErrors.length + parserErrors.length > 0,
            own: (document.diagnostics ?? []).map((d) => ({
                file,
                line:     d.range.start.line + 1,
                col:      d.range.start.character + 1,
                severity: SEVERITIES[(d.severity ?? 1) - 1],
                message:  typeof d.message === 'string' ? d.message : d.message.value,
            })),
        };
    }

    /**
     * Alle Diagnosen einer Datei: Validator plus Typprüfung mit Kenntnis der
     * importierten Module. EINE Quelle für `parse` und `codegen`, damit
     * `codegen` genau die Dateien ablehnt, für die `parse` Fehler meldet (#82).
     */
    private async diagnose(source: Source): Promise<ProjectDiagnostic[]> {
        const cross = source.program && !source.hasSyntaxErrors
            && source.program.imports.length > 0
            ? await this.crossModuleDiagnostics(source.file, source.program) : [];
        const seen = new Set<string>();
        return [...source.own, ...cross]
            .filter((d) => {
                const key = `${d.line}:${d.col}|${d.message}`;
                return !seen.has(key) && seen.add(key);
            })
            .sort((x, y) => x.line - y.line || x.col - y.col);
    }

    /**
     * Fehler beim Laden des Graphs (fehlende Datei, Zyklus) werden zu einer
     * Diagnose am Dateianfang. Diagnosen aus importierten Modulen gehören zu
     * diesen Dateien und erscheinen hier nicht.
     */
    private async crossModuleDiagnostics(
        file: string, program: Program,
    ): Promise<ProjectDiagnostic[]> {
        let modules;
        try {
            modules = await this.moduleGraph(file, async (absPath) => {
                const source = await this.source(absPath);
                if (!source.program) {
                    throw new Error(
                        `Modul ${absPath} konnte nicht als FinDSL-Programm geparst werden.`);
                }
                return source.program;
            });
        } catch (err) {
            return [{
                file, line: 1, col: 1, severity: 'error', code: problemCode(err),
                message: `Modul-Graph konnte nicht geladen werden: ${errorMessage(err)}`,
            }];
        }
        const out: ProjectDiagnostic[] = [];
        typeCheckProgram(program, (node, message) => {
            if (AstUtils.getDocument(node).uri.fsPath !== file) return;
            const start = node.$cstNode?.range.start;
            out.push({
                file, message, severity: 'error',
                line: (start?.line ?? 0) + 1,
                col:  (start?.character ?? 0) + 1,
            });
        }, { importResolver: asImportResolver(buildHeaderRegistry(modules)) });
        return out;
    }
}

/** LSP-Schweregrade 1 bis 4. */
const SEVERITIES = ['error', 'warning', 'info', 'hint'] as const;

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

function problemCode(err: unknown): ProblemCode | undefined {
    return err instanceof OutsideRootError ? 'outside-root' : undefined;
}

function brokenDiagnostics(err: unknown): ReadonlyArray<ProjectDiagnostic> {
    // `loadModuleGraph` verpackt den Fehler eines Imports als `cause`.
    for (let e = err; e instanceof Error; e = e.cause) {
        if (e instanceof BrokenSourceError) return e.diagnostics;
    }
    return [];
}

/** Liefert zu jeder Datei ihr Projektverzeichnis (#88). */
async function projectRoots(
    { files, targetDirs }: Targets, option: string | undefined,
): Promise<(file: string) => string> {
    if (option === undefined) {
        const cwd = process.cwd();
        return (file) => isWithinRoot(realPath(file), realPath(cwd))
            ? cwd : targetDirs.get(file) ?? path.dirname(file);
    }
    const root = path.resolve(option);
    const isDirectory = await fs.stat(root).then((s) => s.isDirectory(), () => false);
    if (!isDirectory) throw new ProjectError(`Projektverzeichnis nicht gefunden: ${option}`);
    const outside = files.filter((f) => !isWithinRoot(realPath(f), realPath(root)));
    if (outside.length > 0) {
        throw new ProjectError(
            `Außerhalb des Projektverzeichnisses ${option}: ${outside.join(', ')}`);
    }
    return () => root;
}
