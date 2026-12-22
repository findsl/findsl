/**
 * Runner für `prüfe`-Blöcke.
 *
 * Wertet jeden `testfall`-Ausdruck aus, erwartet einen Wahrheitswert `wahr`
 * und sammelt Pass/Fail-/Fehler-Diagnosen. Der Runner ist asynchron-freundlich
 * (Promise<Report>), bleibt im Skelett aber rein synchron — er hängt nur an
 * der Lang-IO-Schicht der CLI.
 */

import {
    AbbruchSignal,
    InterpretError,
    valueToString,
    type Value,
} from './values.js';
import {
    evalTestfall,
    interpretProgram,
    type InterpretedModule,
    type ModuleRegistry,
} from './interpreter.js';
import type { AstNode } from 'langium';
import type { Environment } from './environment.js';
import type { Program, PruefeDecl } from '../language/generated/ast.js';
import { listImportSources, type LoadedModule } from './module-loader.js';
import { programFilePath, resolveImportPath } from '../language/import-path.js';

export type TestfallStatus = 'pass' | 'fail' | 'error';

export interface TestfallReport {
    readonly pruefeName: string;
    readonly testfallLabel: string;
    readonly status: TestfallStatus;
    /** Ausgewerteter Wert bei pass/fail, Fehlermeldung bei error. */
    readonly detail: string;
    /** 1-basierte Quellposition des `testfall` (für die Editor-Navigation aus
     *  dem Test-Runner-Fenster, #256). Fehlt, wenn kein CST-Knoten vorliegt. */
    readonly line?: number;
    readonly column?: number;
    /** 1-basierte Quellposition des umschließenden `prüfe`-Blocks — für die
     *  Navigation vom Suite-(Parent-)Knoten im Test-Runner-Fenster (#256). */
    readonly pruefeLine?: number;
    readonly pruefeColumn?: number;
}

export interface PruefeReport {
    readonly total: number;
    readonly passed: number;
    readonly failed: number;
    readonly errored: number;
    readonly results: ReadonlyArray<TestfallReport>;
    /** Gesammelte `ausgabe`-Zeilen des gesamten Laufs (SPEC § 5.4). */
    readonly ausgaben: ReadonlyArray<string>;
}

/**
 * Initialisiert die Modul-Umgebung und wertet jeden `testfall` aus.
 * Tritt während der Modul-Initialisierung selbst ein Fehler auf (z. B.
 * Lookup einer importierten Konstante), wird er als einzelner error-Report
 * mit leerem prüfe-Namen geliefert.
 *
 * Bei mehreren übergebenen Modulen wird das letzte als Hauptmodul behandelt
 * (dessen `prüfe`-Blöcke laufen); die früheren werden in topologischer
 * Reihenfolge interpretiert und stehen als Registry für `verwende`-Direktiven
 * zur Verfügung.
 */
export function runPruefe(program: Program): PruefeReport;
export function runPruefe(modules: ReadonlyArray<LoadedModule>): PruefeReport;
export function runPruefe(arg: Program | ReadonlyArray<LoadedModule>): PruefeReport {
    const isModuleArray = (x: Program | ReadonlyArray<LoadedModule>): x is ReadonlyArray<LoadedModule> =>
        Array.isArray(x);
    const modules = isModuleArray(arg)
        ? arg : [{ filePath: programFilePath(arg) ?? '', program: arg }];
    if (modules.length === 0) return summarize([]);

    const started = initModules(modules);
    if ('total' in started) return started;
    return summarize(
        started.main.pruefen.flatMap((decl) => runPruefeDecl(decl, started.main.env)),
        started.ausgaben);
}

const GRAPH_INIT = '<modul-graph-initialisierung>';

/**
 * Interpretiert die Module in topologischer Reihenfolge; das letzte ist das
 * Hauptmodul. Scheitert eines, kommt statt der Umgebung ein Fehler-Report.
 */
function initModules(
    modules: ReadonlyArray<LoadedModule>,
): { main: InterpretedModule; ausgaben: string[] } | PruefeReport {
    const ausgaben: string[] = [];
    const sink = (t: string): void => { ausgaben.push(t); };
    const interpreted = new Map<string, InterpretedModule>();
    const registry: ModuleRegistry = {
        lookup: (key) => (key ? interpreted.get(key) : undefined),
    };
    const init = (m: LoadedModule): InterpretedModule =>
        interpretProgram(m.program, registry, sink, m.filePath || undefined);

    try {
        for (const m of modules.slice(0, -1)) interpreted.set(m.filePath, init(m));
    } catch (err) {
        return errorReport(GRAPH_INIT, formatError(err), ausgaben);
    }
    try {
        return { main: init(modules[modules.length - 1]), ausgaben };
    } catch (err) {
        return errorReport('<modul-initialisierung>', formatError(err), ausgaben);
    }
}

/**
 * Wertet die `testfall`-Einträge EINES `prüfe`-Blocks aus. Enthält die
 * vollständige Pass/Fail-/Abbruch-Logik (SPEC § 10.2, D2) — die einzige
 * Quelle dieser Semantik; sowohl `runPruefe` als auch `runSinglePruefe`
 * (CodeLens) rufen sie auf.
 */
/**
 * Führt die `testfall`-Items eines `prüfe`-Blocks aus. Optionaler
 * `testfallIndex` selektiert einen einzelnen Testfall — wird vom
 * Test-Controller-Pfad genutzt, wenn der Nutzer NICHT den Block-Run
 * sondern den Gutter-Play-Pfeil eines einzelnen `testfall` klickt
 * (Issue #79-Folge).
 */
export function runPruefeDecl(
    decl: PruefeDecl, env: Environment, testfallIndex?: number,
): TestfallReport[] {
    const testfaelle = testfallIndex === undefined
        ? decl.testfaelle
        : decl.testfaelle[testfallIndex] !== undefined
            ? [decl.testfaelle[testfallIndex]]
            : [];
    // Position des prüfe-Blocks (1-basiert) — für die Navigation vom Suite-Knoten.
    const pruefePos = cstStartOf(decl);
    const results: TestfallReport[] = [];
    for (const testfall of testfaelle) {
        // Quellposition des testfall (1-basiert) — für die Sprung-Navigation aus
        // dem Test-Runner-Fenster. Einmal pro testfall, in jedes Ergebnis gesetzt.
        const pos = cstStartOf(testfall);
        const mk = (status: TestfallStatus, detail: string): TestfallReport => ({
            pruefeName:    decl.name,
            testfallLabel: testfall.label,
            status,
            detail,
            line:          pos?.line,
            column:        pos?.column,
            pruefeLine:    pruefePos?.line,
            pruefeColumn:  pruefePos?.column,
        });
        const erwartetAbbruch = testfall.erwartetAbbruch === true;
        try {
            const value: Value = evalTestfall(testfall, env);
            if (erwartetAbbruch) {
                results.push(mk('fail', `erwartete abbruch, ergab ${valueToString(value)}`));
            } else if (value.kind === 'bool' && value.value) {
                results.push(mk('pass', 'wahr'));
            } else {
                results.push(mk('fail', `ergab ${valueToString(value)}`));
            }
        } catch (err) {
            if (err instanceof AbbruchSignal) {
                // Abbruch ist nicht abfangbar — hier an der Lauf-Grenze
                // wird er ausgewertet: erwartet → pass, sonst → fail
                // (mit Anzeige der Begründung, SPEC § 10.2).
                results.push(mk(
                    erwartetAbbruch ? 'pass' : 'fail',
                    erwartetAbbruch ? `Abbruch wie erwartet: "${err.grund}"` : `abbruch: "${err.grund}"`,
                ));
            } else {
                results.push(mk('error', formatError(err)));
            }
        }
    }
    return results;
}

/** 1-basierte Startposition eines AST-Knotens aus seinem CST-Knoten (oder
 *  `undefined`, wenn keiner vorliegt — z. B. bei programmatisch erzeugten Knoten). */
function cstStartOf(node: AstNode): { line: number; column: number } | undefined {
    const start = node.$cstNode?.range.start;
    return start ? { line: start.line + 1, column: start.character + 1 } : undefined;
}

/**
 * Führt GENAU einen `prüfe`-Block des Entry-Programms aus (CodeLens
 * „Testfälle ausführen"). Cross-Modul-`verwende` wird aus allen geparsten
 * Workspace-Programmen aufgelöst — ohne Datei-IO. Fehler in importierten
 * Modulen erscheinen im Report wie bei `runPruefe` (#90).
 *
 * @param workspace   alle geparsten `.findsl`-Programme (inkl. Entry)
 * @param entry       Programm, dessen Block läuft
 * @param pruefeIndex Index unter den `PruefeDecl`s des Entry-Programms
 */
export function runSinglePruefe(
    workspace: ReadonlyArray<Program>,
    entry: Program,
    pruefeIndex: number,
    testfallIndex?: number,
): PruefeReport {
    const modules = resolveWorkspaceModules(workspace, entry);
    if ('total' in modules) return modules;
    const started = initModules(modules);
    if ('total' in started) return started;

    const decl = started.main.pruefen[pruefeIndex];
    if (!decl) return summarize([], started.ausgaben);
    return summarize(runPruefeDecl(decl, started.main.env, testfallIndex), started.ausgaben);
}

/**
 * Entry und alle transitiv importierten Programme aus dem Workspace,
 * Blätter zuerst (wie `loadModuleGraph`). Fehlende Module, Zyklen und
 * Syntaxfehler liefern stattdessen einen Fehler-Report.
 */
export function resolveWorkspaceModules(
    workspace: ReadonlyArray<Program>, entry: Program,
): ReadonlyArray<LoadedModule> | PruefeReport {
    const byPath = new Map<string, Program>();
    for (const p of workspace) {
        const fp = programFilePath(p);
        if (fp && !byPath.has(fp)) byPath.set(fp, p);
    }

    const order: LoadedModule[] = [];
    const state = new Map<string, 'in-progress' | 'done'>();
    const visit = (filePath: string, program: Program): void => {
        if (state.get(filePath) === 'done') return;
        if (state.get(filePath) === 'in-progress') {
            throw new InterpretError(`Zyklischer Import erkannt: ${filePath}`);
        }
        state.set(filePath, 'in-progress');
        const parsed = program.$document?.parseResult;
        if (parsed && parsed.lexerErrors.length + parsed.parserErrors.length > 0) {
            throw new InterpretError(`${filePath} enthält Syntaxfehler.`);
        }
        for (const source of listImportSources(program)) {
            // Ohne Dateipfad (ungespeichertes Dokument) ist kein relativer
            // Import auflösbar; die fehlenden Namen meldet die Auswertung.
            if (!filePath) continue;
            const target = resolveImportPath(filePath, source);
            const imported = byPath.get(target);
            if (!imported) {
                throw new InterpretError(
                    `Import "${source}" kann nicht geladen werden (erwartet: ${target}): `
                    + 'nicht im Arbeitsbereich gefunden');
            }
            visit(target, imported);
        }
        state.set(filePath, 'done');
        order.push({ filePath, program });
    };
    try {
        visit(programFilePath(entry) ?? '', entry);
    } catch (err) {
        return errorReport(GRAPH_INIT, formatError(err));
    }
    return order;
}

/** Report mit einem einzelnen Fehler, der keinem `testfall` zugeordnet ist. */
export function errorReport(
    label: string, detail: string, ausgaben: ReadonlyArray<string> = [],
): PruefeReport {
    return summarize(
        [{ pruefeName: '', testfallLabel: label, status: 'error', detail }], ausgaben);
}

function summarize(
    results: ReadonlyArray<TestfallReport>,
    ausgaben: ReadonlyArray<string> = [],
): PruefeReport {
    let passed = 0;
    let failed = 0;
    let errored = 0;
    for (const r of results) {
        if (r.status === 'pass')       passed++;
        else if (r.status === 'fail')  failed++;
        else                           errored++;
    }
    return { total: results.length, passed, failed, errored, results, ausgaben };
}

function formatError(err: unknown): string {
    if (err instanceof AbbruchSignal)  return `abbruch: "${err.grund}"`;
    if (err instanceof InterpretError) return err.message;
    if (err instanceof Error)          return `${err.name}: ${err.message}`;
    return String(err);
}
