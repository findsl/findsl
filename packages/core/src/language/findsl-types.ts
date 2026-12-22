/**
 * Typ-Repräsentation und bidirektionale Inferenz für FinDSL.
 *
 * Die Datenstruktur folgt SPEC § 3 und deckt im Skelett alles ab, was die
 * drei Beispieldateien verwenden: primitive Skalare, Geldtypen mit
 * Präzisions-Hierarchie, Prozent, Wahrheit, Text, Nullable T?, Datensätze,
 * Aufzählungen, Funktionstypen.
 *
 * Bidirektionale Inferenz (§ 3.13):
 *   - `infer(expr, env)` läuft bottom-up und liefert den natürlichen Typ
 *     eines Ausdrucks.
 *   - `check(expr, expected, env)` läuft top-down und propagiert den
 *     erwarteten Typ in Sub-Ausdrücke, damit nackte Number-Literale ihren
 *     Geld-Typ aus dem Kontext bekommen.
 *
 * Der Type-Checker hängt als zusätzlicher Validator-Layer ein. Findet er
 * einen Typkonflikt, ruft er die `report`-Callback mit (node, message);
 * der Aufrufer (z. B. `findsl-validator.ts`) übersetzt das in eine
 * Langium-Diagnose.
 */

import type { AstNode } from 'langium';
import { infer } from './findsl-inference.js';
import { checkAgainstAnnotation } from './findsl-type-check.js';
import { collectImportBindings } from './import-path.js';
import { konstCycleMessage, orderKonstanten } from './konst-order.js';
import {
    buildTypeContext,
    resolveTypeAnnotation,
    TText,
    TUnknown,
    TypeEnv,
    type Reporter,
    type Type,
    type TypeContext,
} from './type-model.js';
import {
    isDatensatzDecl,
    isFunktionDecl,
    isKonstDecl,
    isAusgabeStmt,
    isLetStmt,
    isPruefeDecl,
    type FunktionBody,
    type FunktionDecl,
    type KonstDecl,
    type Program,
} from './generated/ast.js';

export * from './type-model.js';
export { infer };

/** Kontext eines Programms für `infer` und `checkAgainstAnnotation`. */
export function buildContext(program: Program): TypeContext {
    return buildTypeContext(program, { infer, check: checkAgainstAnnotation });
}

// ---------------------------------------------------------------------------
// Top-Level: ganzes Programm typchecken
// ---------------------------------------------------------------------------

/**
 * Cross-Module-Auflöser: liefert für ein importiertes Symbol seinen Typ
 * aus dem Quell-Modul oder `undefined`, wenn das Symbol oder das Modul
 * fehlt. Implementierung lebt in `findsl-scope.ts`; um zyklische Imports
 * zu vermeiden, akzeptieren wir hier nur ein schlankes Interface.
 */
export interface ImportResolver {
    /** Liefert den Typ des Symbols `sourceName` in der Datei mit
     *  Registry-Schlüssel `sourceKey` (absoluter Pfad) — `rawSource` ist
     *  der relative Pfad-String für Diagnose-Texte. Ruft `report` bei
     *  „Symbol nicht exportiert" und liefert `unknown`. Datei fehlt →
     *  tolerant `unknown` (kein Report). */
    resolve(
        sourceKey: string | undefined,
        sourceName: string,
        rawSource: string,
        node: AstNode,
        report: Reporter,
    ): Type;
}

export interface TypeCheckOptions {
    readonly importResolver?: ImportResolver;
    /**
     * Tooling-Observer (Inlay-Hints). Gesetzt → zusätzlich werden
     * `prüfe`/`testfall`-Ausdrücke inferiert (sonst nie typgeprüft) und
     * jeder Ausdruckstyp gemeldet. Der Validator setzt das NICHT →
     * Diagnose-Verhalten unverändert.
     */
    readonly recordType?: (node: AstNode, type: Type) => void;
}

/**
 * Wertet alle Top-Decls eines Programms typsemantisch aus. Ohne
 * `importResolver` werden Importe tolerant als `unknown` gebunden — der
 * Single-Module-Modus, der vom Validator (VS-Code-Live-Diagnostics) genutzt
 * wird. Mit Resolver werden Cross-Module-Symbole gegen echte Typen
 * aufgelöst und liefern „nicht exportiert"-Diagnosen.
 */
export function typeCheckProgram(
    program: Program,
    report: Reporter,
    options: TypeCheckOptions = {},
): void {
    const ctx = buildContext(program);
    ctx.recordType = options.recordType;

    // Funktionen vorab als Funktions-Typen binden, damit Konstanten sie
    // referenzieren können.
    const funcDecls: FunktionDecl[] = [];
    const konstDecls: KonstDecl[] = [];
    for (const decl of program.decls) {
        if (isFunktionDecl(decl)) {
            funcDecls.push(decl);
            const params = decl.params.map((p) => resolveTypeAnnotation(p.type, ctx));
            const paramNames = decl.params.map((p) => p.name);
            const paramHasDefault = decl.params.map((p) => !!p.default);
            const result = resolveTypeAnnotation(decl.returnType, ctx);
            ctx.globals.define(decl.name, {
                kind: 'function', params, paramNames, paramHasDefault, result,
            });
        } else if (isKonstDecl(decl)) {
            konstDecls.push(decl);
        }
    }

    // Importe binden — mit Resolver echt typisiert, sonst tolerant als unknown.
    bindImports(program, ctx, options.importResolver, report);

    // Konstanten checken — gegen Annotation. Erst alle binden: die
    // Reihenfolge im Quelltext ist ohne Bedeutung (SPEC § 6.1, #91).
    for (const decl of konstDecls) {
        ctx.globals.define(decl.name, resolveTypeAnnotation(decl.type, ctx));
    }
    for (const decl of konstDecls) {
        checkAgainstAnnotation(
            decl.value, resolveTypeAnnotation(decl.type, ctx), ctx.globals, ctx, report);
    }
    for (const cycle of orderKonstanten(program).cycles) {
        report(cycle.decl, konstCycleMessage(cycle));
    }

    // Param-Defaults und Field-Defaults checken
    for (const decl of program.decls) {
        if (isDatensatzDecl(decl)) {
            for (const f of decl.fields) {
                if (f.default) {
                    const expected = resolveTypeAnnotation(f.type, ctx);
                    checkAgainstAnnotation(f.default, expected, ctx.globals, ctx, report);
                }
            }
        }
    }

    // Funktions-Bodies checken
    for (const decl of funcDecls) {
        const callEnv = ctx.globals.child();
        for (const p of decl.params) {
            callEnv.define(p.name, resolveTypeAnnotation(p.type, ctx));
            if (p.default) {
                checkAgainstAnnotation(p.default, resolveTypeAnnotation(p.type, ctx), callEnv, ctx, report);
            }
        }
        const returnType = resolveTypeAnnotation(decl.returnType, ctx);
        checkFunctionBody(decl.body, returnType, callEnv, ctx, report);
    }

    // `prüfe`/`testfall`-Ausdrücke werden wie ein fn-Rumpf geprüft (#147):
    // Setup-Env (`var`-Bindungen) aufbauen, dann die finale Assertion
    // inferieren. So melden `infer`/`checkAgainstAnnotation` auch hier
    // unaufgelöste Referenzen (unbekanntes Aufrufziel/Identifier) als
    // Diagnose — vorher wurde der Block nur im Tooling-Sammellauf mit
    // NOOP-Reporter durchlaufen, sodass Editor-Diagnosen ausblieben.
    // Im Sammellauf (recordType gesetzt) erfasst derselbe Pass weiterhin
    // die Ausdruckstypen für Inlay-Hints; report ist dort ein NOOP.
    for (const decl of program.decls) {
        if (!isPruefeDecl(decl)) continue;
        for (const b of decl.testfaelle) {
            const block = b.body;
            if (!block) continue;
            const env = ctx.globals.child();
            for (const stmt of block.stmts ?? []) {
                if (isAusgabeStmt(stmt)) {
                    if (stmt.text) checkAgainstAnnotation(stmt.text, TText, env, ctx, report);
                    continue;
                }
                if (!isLetStmt(stmt)) continue;
                const annot = resolveTypeAnnotation(stmt.type, ctx);
                if (stmt.value) checkAgainstAnnotation(stmt.value, annot, env, ctx, report);
                env.define(stmt.name, annot);
            }
            if (block.result) infer(block.result, env, ctx, report);
        }
    }
}

/**
 * Tooling-Helfer (Inlay-Hints): führt dieselben Typ-Pässe wie
 * `typeCheckProgram` aus PLUS `testfall`-Inferenz, mit NOOP-Reporter
 * (keine Diagnosen). Liefert eine Map Ausdruck-Knoten → effektiver Typ.
 * Ohne `importResolver` sind importierte Symbole `unknown` (lokaler
 * Best-Effort) — ausreichend, da Geld-Berechnungen i. d. R. lokal sind.
 */
export function collectExpressionTypes(
    program: Program, options: { importResolver?: ImportResolver } = {},
): Map<AstNode, Type> {
    const map = new Map<AstNode, Type>();
    typeCheckProgram(program, () => { /* NOOP: keine Diagnosen */ }, {
        importResolver: options.importResolver,
        recordType: (node, type) => { map.set(node, type); },
    });
    return map;
}

/**
 * Verarbeitet alle `verwende`-Direktiven eines Programms. Mit Resolver wird
 * jedes importierte Symbol gegen den fremden Modul-Header aufgelöst; ohne
 * Resolver bekommt jeder Import den toleranten `unknown`-Typ.
 *
 * Doppel-Bindungen mit demselben lokalen Namen werden hier still überschrieben
 * — die spezifische Konflikt-Diagnose kommt aus `findsl-scope.reportImportIssues`.
 */
function bindImports(
    program: Program,
    ctx: TypeContext,
    resolver: ImportResolver | undefined,
    report: Reporter,
): void {
    for (const b of collectImportBindings(program)) {
        if (!b.localName) continue;
        const type = resolver
            ? resolver.resolve(b.resolvedPath, b.sourceName, b.rawSource, b.node, report)
            : TUnknown;
        ctx.globals.define(b.localName, type);
    }
}

function checkFunctionBody(
    body: FunktionBody | undefined, expected: Type, env: TypeEnv, ctx: TypeContext, report: Reporter,
): void {
    // Teil-Parse beim Tippen (`fn ` / `fn f(): T`): noch kein Body.
    if (!body) return;
    if (body.expr) {
        checkAgainstAnnotation(body.expr, expected, env, ctx, report);
        return;
    }
    if (body.block) {
        const blockEnv = env.child();
        for (const stmt of body.block.stmts ?? []) {
            if (isAusgabeStmt(stmt)) {
                if (stmt.text) checkAgainstAnnotation(stmt.text, TText, blockEnv, ctx, report);
                continue;
            }
            if (!isLetStmt(stmt)) continue;
            const annot = resolveTypeAnnotation(stmt.type, ctx);
            if (stmt.value) checkAgainstAnnotation(stmt.value, annot, blockEnv, ctx, report);
            blockEnv.define(stmt.name, annot);
        }
        if (body.block.result) {
            checkAgainstAnnotation(body.block.result, expected, blockEnv, ctx, report);
        }
    }
}

