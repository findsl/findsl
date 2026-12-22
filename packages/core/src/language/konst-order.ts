// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Auswertungsreihenfolge der Konstanten einer Datei (SPEC § 6.1, #91).
 *
 * Die Reihenfolge im Quelltext ist ohne Bedeutung: eine Konstante wird nach
 * allen Konstanten ausgewertet, von denen sie direkt oder über Funktionen
 * und Datensatz-Defaults abhängt. EINE Quelle für Typprüfung, Interpreter
 * und Codegen, damit alle drei dieselben Dateien akzeptieren.
 *
 * Die Analyse ist statisch: auch ein Verweis in einem nie erreichten Zweig
 * zählt als Abhängigkeit.
 */

import { AstUtils, type AstNode } from 'langium';
import { parseSlotPath, parseStringLiteral } from '../interpret/values.js';
import {
    isBlockExpr,
    isCallChain,
    isDatensatzDecl,
    isFuerExpr,
    isFunktionDecl,
    isKonstDecl,
    isLambda,
    isLetStmt,
    isStringLiteral,
    type DatensatzDecl,
    type FunktionDecl,
    type KonstDecl,
    type Program,
} from './generated/ast.js';

type Node = KonstDecl | FunktionDecl | DatensatzDecl;

export interface KonstCycle {
    readonly decl: KonstDecl;
    /** Namen entlang des Zyklus, erster = letzter (`A`, `F`, `A`). */
    readonly path: ReadonlyArray<string>;
}

export interface KonstOrder {
    /** Abhängigkeiten zuerst; sonst Quelltextreihenfolge. */
    readonly order: ReadonlyArray<KonstDecl>;
    readonly cycles: ReadonlyArray<KonstCycle>;
}

export function orderKonstanten(program: Program): KonstOrder {
    const nodes = new Map<string, Node>();
    for (const d of program.decls ?? []) {
        if ((isKonstDecl(d) || isFunktionDecl(d) || isDatensatzDecl(d))
            && d.name && !nodes.has(d.name)) nodes.set(d.name, d);
    }

    const edgeCache = new Map<Node, ReadonlyArray<Node>>();
    const edges = (n: Node): ReadonlyArray<Node> => {
        let out = edgeCache.get(n);
        if (!out) {
            out = [...referencedNames(n)].flatMap((name) => nodes.get(name) ?? []);
            edgeCache.set(n, out);
        }
        return out;
    };

    const order: KonstDecl[] = [];
    const visited = new Set<Node>();
    const visit = (n: Node): void => {
        if (visited.has(n)) return;
        visited.add(n);
        for (const dep of edges(n)) visit(dep);
        if (isKonstDecl(n)) order.push(n);
    };

    const cycles: KonstCycle[] = [];
    const reported = new Set<string>();
    for (const d of program.decls ?? []) {
        if (!isKonstDecl(d)) continue;
        visit(d);
        if (reported.has(d.name)) continue;
        const path = pathToSelf(d, edges);
        if (path) {
            path.forEach((name) => reported.add(name));
            cycles.push({ decl: d, path });
        }
    }
    return { order, cycles };
}

export function konstCycleMessage(cycle: KonstCycle): string {
    return `Zyklische Abhängigkeit der Konstante "${cycle.decl.name}": `
        + `${cycle.path.join(' → ')}.`;
}

/** Kürzester Weg von `start` zurück zu `start` (Breitensuche). */
function pathToSelf(
    start: KonstDecl, edges: (n: Node) => ReadonlyArray<Node>,
): string[] | undefined {
    const previous = new Map<Node, Node>();
    const queue: Node[] = [start];
    for (let i = 0; i < queue.length; i++) {
        const n = queue[i];
        for (const dep of edges(n)) {
            if (dep === start) {
                const path = [start.name];
                for (let p: Node | undefined = n; p && p !== start; p = previous.get(p)) {
                    path.unshift(p.name);
                }
                return [start.name, ...path];
            }
            if (!previous.has(dep)) {
                previous.set(dep, n);
                queue.push(dep);
            }
        }
    }
    return undefined;
}

/** Freie Namen einer Deklaration (Ketten-Wurzeln und Interpolations-Slots). */
function referencedNames(decl: Node): Set<string> {
    const out = new Set<string>();
    const add = (name: string | undefined, at: AstNode): void => {
        if (name && !out.has(name) && !isShadowed(name, at, decl)) out.add(name);
    };
    for (const n of AstUtils.streamAllContents(decl)) {
        if (isCallChain(n)) {
            add(n.name, n);
        } else if (isStringLiteral(n) && n.value) {
            for (const slot of slotRoots(n.value)) add(slot, n);
        }
    }
    return out;
}

function slotRoots(raw: string): string[] {
    try {
        return parseStringLiteral(raw).slots.map((s) => parseSlotPath(s)[0]);
    } catch {
        return [];                 // Ungültiger Slot — meldet die Typprüfung.
    }
}

/** Verdeckt eine lokale Bindung zwischen `at` und `decl` den Namen? */
function isShadowed(name: string, at: AstNode, decl: Node): boolean {
    for (let n: AstNode | undefined = at; n; n = n.$container) {
        if (isFuerExpr(n) && n.iter === name) return true;
        if ((isLambda(n) || isBlockExpr(n)) && n.stmts?.some((s) => isLetStmt(s) && s.name === name)) {
            return true;
        }
        if ((isLambda(n) || isFunktionDecl(n)) && n.params?.some((p) => p.name === name)) return true;
        if (isDatensatzDecl(n) && n.fields?.some((f) => f.name === name)) return true;
        if (n === decl) return false;
    }
    return false;
}
