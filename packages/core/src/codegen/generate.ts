// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Codegen für ein ganzes Projekt: aus geparsten Modulen werden Dateien und
 * Probleme. Liest und schreibt nichts (#97).
 */

import * as path from 'node:path';
import type { LoadedModule } from '../interpret/module-loader.js';
import { collectImportBindings } from '../language/import-path.js';
import {
    emitJavaModuleFiles, emitJavaPackageFactory, emitJavaTestModule, findCompositionCycle,
} from './emit-java/emitter.js';
import { JAVA_RUNTIME_FILES } from './emit-java/runtime-files.generated.js';
import { emitJsModule, emitJsTestModule, stripRuntimeToJs } from './emit-js/strip.js';
import { emitTsModule, emitTsTestModule } from './emit-ts/emitter.js';
import { TS_RUNTIME_FILES } from './emit-ts/runtime-files-ts.generated.js';
import type { IrModule } from './ir/nodes.js';
import { lowerProgram, lowerTestProgram, type LowerContext } from './lower/lower.js';
import { deriveClassName, derivePackage, isTestFile } from './path-naming.js';
import type { TargetLanguage } from './sprachen.js';

export interface GeneratedFile {
    /** `test` gehört ins Test-Ausgabeverzeichnis, alles andere ins Hauptverzeichnis. */
    readonly kind: 'module' | 'test' | 'runtime';
    /** Relativ zum Ausgabeverzeichnis, mit `/` getrennt. */
    readonly path: string;
    readonly content: string;
}

export interface CodegenProblem {
    /** Quelldatei; fehlt bei Problemen, die mehrere Module betreffen. */
    readonly file?: string;
    readonly message: string;
}

export interface GeneratedCode {
    readonly files: ReadonlyArray<GeneratedFile>;
    /** Je Eintrag fehlt mindestens eine Datei in `files`. */
    readonly problems: ReadonlyArray<CodegenProblem>;
}

export interface CodegenOptions {
    readonly language: TargetLanguage;
    /** Absolut. Verzeichnisse darunter werden zu Packages (ADR8). */
    readonly baseDir: string;
    /** Bestimmen die relativen Importe der Tests, wenn sie sich unterscheiden. */
    readonly outDir?: string;
    readonly testOutDir?: string;
}

interface Unit {
    readonly file: string;
    readonly program: LoadedModule['program'];
    readonly className: string;
    readonly javaPackage: string | undefined;
}

type ImportEntry = NonNullable<LowerContext['imports']>[number];
type Imports = Map<string, ImportEntry & { bindings: { localName: string; sourceName: string }[] }>;

/**
 * @param modules fehlerfreie Module in der gewünschten Ausgabereihenfolge.
 *                Ein Problem überspringt nur die betroffene Datei.
 */
export function generateCode(
    modules: ReadonlyArray<LoadedModule>, options: CodegenOptions,
): GeneratedCode {
    const { language, baseDir } = options;
    const files: GeneratedFile[] = [];
    const problems: CodegenProblem[] = [];
    const attempt = (file: string, emit: () => ReadonlyArray<GeneratedFile>): void => {
        try {
            files.push(...emit());
        } catch (err) {
            problems.push({ file, message: errorMessage(err) });
        }
    };

    // Schlüssel = absoluter Pfad (= `resolveImportPath`-Schlüssel).
    const units = new Map<string, Unit>();
    const testUnits: Unit[] = [];
    for (const { filePath, program } of modules) {
        const base = path.basename(filePath);
        const unit: Unit = {
            file: filePath,
            program,
            className: deriveClassName(path.basename(filePath, '.findsl')),
            javaPackage: derivePackage(path.relative(baseDir, path.dirname(filePath)), path.sep),
        };
        if (isTestFile(base)) testUnits.push(unit);
        else units.set(filePath, unit);
    }

    // Je Package die gelowerten Module, für die <Pkg>Factory (#141).
    const irByPackage = new Map<string | undefined, IrModule[]>();
    for (const unit of withoutCollisions([...units.values()], 'Namens-Kollision', baseDir, problems)) {
        attempt(unit.file, () => {
            const ir = lowerProgram(unit.program, {
                javaPackage: unit.javaPackage,
                className: unit.className,
                imports: [...groupImports(unit, units, baseDir).values()],
            });
            const emitted = emitModule(ir, language);
            const bucket = irByPackage.get(unit.javaPackage);
            if (bucket) bucket.push(ir);
            else irByPackage.set(unit.javaPackage, [ir]);
            return emitted.map(({ name, content }) => (
                { kind: 'module', path: inPackage(unit.javaPackage, name), content }));
        });
    }
    if (language === 'java') emitFactories(irByPackage, files, problems);

    for (const unit of withoutCollisions(testUnits, 'Testklassen-Kollision', baseDir, problems)) {
        attempt(unit.file, () => {
            const imports = groupImports(unit, units, baseDir);
            addTransitiveImports(imports, units);
            const ir = lowerTestProgram(unit.program, {
                javaPackage: unit.javaPackage,
                className: unit.className,
                imports: [...imports.values()],
            });
            if (language === 'java') {
                return [{
                    kind: 'test', path: inPackage(unit.javaPackage, `${unit.className}.java`),
                    content: emitJavaTestModule(ir),
                }];
            }
            const emit = language === 'js' ? emitJsTestModule : emitTsTestModule;
            const f = emit(ir, testImportRewriter(unit, options));
            return [{ kind: 'test', path: inPackage(unit.javaPackage, f.fileName), content: f.code }];
        });
    }

    // Die Runtime liegt dem Generat bei: es braucht keine FinDSL-Dependency.
    if (files.some((f) => f.kind === 'module')) files.push(...runtimeFiles(language));
    return { files, problems };
}

function emitModule(
    ir: IrModule, language: TargetLanguage,
): ReadonlyArray<{ name: string; content: string }> {
    if (language === 'java') {
        const f = emitJavaModuleFiles(ir);
        return [
            { name: `${f.interfaceName}.java`, content: f.interfaceCode },
            { name: `${f.implName}.java`, content: f.implCode },
        ];
    }
    const f = language === 'js' ? emitJsModule(ir) : emitTsModule(ir);
    return [{ name: f.fileName, content: f.code }];
}

/** Zwei Quelldateien mit gleichem Zielnamen würden sich überschreiben. */
function withoutCollisions(
    units: ReadonlyArray<Unit>, label: string, baseDir: string, problems: CodegenProblem[],
): Unit[] {
    const seen = new Map<string, Unit>();
    return units.filter((unit) => {
        const name = [unit.javaPackage, unit.className].filter(Boolean).join('.');
        const first = seen.get(name);
        if (!first) {
            seen.set(name, unit);
            return true;
        }
        problems.push({
            file: unit.file,
            message: `${label} "${name}" (bereits aus ${relative(baseDir, first.file)}) — übersprungen.`,
        });
        return false;
    });
}

/**
 * `verwende`-Bindungen je Zieldatei. Die Reihenfolge des ersten Auftretens
 * bestimmt die Reihenfolge der Kompositions-Felder.
 */
function groupImports(
    unit: Unit, units: ReadonlyMap<string, Unit>, baseDir: string,
): Imports {
    const out: Imports = new Map();
    for (const b of collectImportBindings(unit.program)) {
        if (!b.resolvedPath) throw new Error(`Import "${b.rawSource}" nicht auflösbar.`);
        const target = units.get(b.resolvedPath);
        if (!target) {
            throw new Error(
                `Import-Ziel ${relative(baseDir, b.resolvedPath)} liegt nicht unter dem `
                + 'Basisverzeichnis, ist fehlerhaft oder eine Testdatei.');
        }
        let entry = out.get(b.resolvedPath);
        if (!entry) {
            entry = importEntry(target);
            out.set(b.resolvedPath, entry);
        }
        entry.bindings.push({ localName: b.localName, sourceName: b.sourceName });
    }
    return out;
}

function importEntry({ program, className, javaPackage }: Unit) {
    return { program, className, javaPackage, bindings: [] as { localName: string; sourceName: string }[] };
}

/**
 * Ergänzt indirekt importierte Module ohne eigene Bindungen (#44): Tests
 * nutzen auch Aufzählungswerte, deren Typ nur über ein anderes Modul sichtbar
 * ist. Der Emitter muss dafür die deklarierende Klasse kennen.
 */
function addTransitiveImports(imports: Imports, units: ReadonlyMap<string, Unit>): void {
    // Eine Map liefert auch Einträge, die während der Iteration dazukommen.
    for (const file of imports.keys()) {
        const unit = units.get(file);
        if (!unit) continue;
        for (const { resolvedPath } of collectImportBindings(unit.program)) {
            const target = resolvedPath && units.get(resolvedPath);
            if (target && !imports.has(target.file)) imports.set(target.file, importEntry(target));
        }
    }
}

/** Je Package eine <Pkg>Factory als Wurzel der Komposition (#141). */
function emitFactories(
    irByPackage: ReadonlyMap<string | undefined, IrModule[]>,
    files: GeneratedFile[], problems: CodegenProblem[],
): void {
    // Zyklen über Package-Grenzen sieht die Sortierung je Package nicht; ein
    // `static final`-Singleton bekäme dann zur Laufzeit still `null`.
    const cycle = findCompositionCycle([...irByPackage.values()].flat());
    if (cycle) {
        problems.push({
            message: `Zyklische Modul-Komposition (verwende): ${cycle.join(' → ')} — die `
                + '<Pkg>Factory kann keine azyklische Singleton-Initialisierung erzeugen; '
                + 'keine Factory geschrieben.',
        });
        return;
    }
    for (const [javaPackage, modules] of irByPackage) {
        try {
            const f = emitJavaPackageFactory(javaPackage, modules);
            files.push({
                kind: 'module', path: inPackage(javaPackage, `${f.factoryName}.java`), content: f.code,
            });
        } catch (err) {
            problems.push({
                message: `Factory für Package "${javaPackage ?? '(default)'}": ${errorMessage(err)}`,
            });
        }
    }
}

/**
 * Die Emitter liefern Importpfade relativ zum Package im Hauptbaum. Liegen
 * die Tests woanders, werden nur diese lokalen Pfade umgerechnet.
 */
function testImportRewriter(
    unit: Unit, { outDir = '', testOutDir = outDir }: CodegenOptions,
): ((importPath: string) => string) | undefined {
    if (path.resolve(outDir) === path.resolve(testOutDir)) return undefined;
    const packageDirs = unit.javaPackage?.split('.') ?? [];
    return (importPath) => {
        const target = path.resolve(outDir, ...packageDirs, importPath);
        const rel = path.relative(path.resolve(testOutDir, ...packageDirs), target);
        if (path.isAbsolute(rel)) {
            throw new Error('Tests und Module müssen auf demselben Laufwerk liegen.');
        }
        const esm = rel.split(path.sep).join('/');
        return esm.startsWith('../') ? esm : './' + esm;
    };
}

function runtimeFiles(language: TargetLanguage): GeneratedFile[] {
    const sources = language === 'java' ? JAVA_RUNTIME_FILES
        : language === 'js' ? stripRuntimeToJs(TS_RUNTIME_FILES) : TS_RUNTIME_FILES;
    const out = sources.map((f): GeneratedFile => (
        { kind: 'runtime', path: f.relPath, content: f.content }));
    if (language === 'js') {
        // `type: module` macht die `.js`-Dateien für Node zu ESM.
        const pkg = { type: 'module', dependencies: { 'decimal.js': '^10.4.3' } };
        out.push({
            kind: 'runtime', path: 'package.json', content: JSON.stringify(pkg, null, 2) + '\n',
        });
    }
    return out;
}

function inPackage(javaPackage: string | undefined, name: string): string {
    return [...(javaPackage?.split('.') ?? []), name].join('/');
}

function relative(baseDir: string, file: string): string {
    return path.relative(baseDir, file).split(path.sep).join('/');
}

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
