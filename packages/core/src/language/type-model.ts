// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Typen, Typ-Umgebung und Auflösung von Annotationen (SPEC § 3): die Grundlage,
 * auf der Inferenz und Prüfung aufbauen. Kennt keine von beiden (#99).
 */

import type { AstNode } from 'langium';
import { BUILTIN_ENUM_DEFS, BUILTIN_FUNCTION_DEFS } from './findsl-stdlib.js';
import {
    isAufzaehlungDecl,
    isDatensatzDecl,
    type DatensatzDecl,
    type Expr,
    type Program,
    type Type as TypeAnnotation,
    type TypeAtom,
} from './generated/ast.js';

// ---------------------------------------------------------------------------
// Typ-Datenstruktur
// ---------------------------------------------------------------------------

export type Type =
    | PrimitiveType
    | NullableType
    | RecordType
    | EnumType
    | ListType
    | FunctionType
    | UnknownType
    | NichtsType
    | NeverType;

export type PrimitiveName =
    | 'Wahrheit'
    | 'Wahrheitswert'
    | 'Text'
    | 'Ganzzahl'
    | 'Dezimal'
    | 'Prozent'
    | 'Euro'
    | 'Cent'
    | 'EuroCent';

export interface PrimitiveType { readonly kind: 'primitive';   readonly name: PrimitiveName; }
export interface NullableType  { readonly kind: 'nullable';    readonly inner: Type; }
export interface RecordType    { readonly kind: 'record';      readonly name: string; readonly decl: DatensatzDecl; }
export interface EnumType      { readonly kind: 'enum';        readonly name: string; readonly values: ReadonlyArray<string>; }
export interface ListType      { readonly kind: 'list';        readonly element: Type; }
export interface FunctionType  {
    readonly kind: 'function';
    readonly params: ReadonlyArray<Type>;
    /** Bei benannten Quellen (FunktionDecl, DatensatzDecl-Konstruktor) liegen
     *  die Param-Namen positionsgleich vor. Anonyme Funktionstypen
     *  (`(Euro) -> Euro`) haben kein paramNames-Feld. */
    readonly paramNames?: ReadonlyArray<string>;
    /** Für jeden Parameter: hat er einen Default-Wert? Bestimmt, ob ein
     *  Argument weggelassen werden darf. Positionsgleich mit `params`. */
    readonly paramHasDefault?: ReadonlyArray<boolean>;
    readonly result: Type;
}
/** `unknown` ist der Fallback bei Inferenz-Fehlern — vermeidet Folge-Diagnosen. */
export interface UnknownType   { readonly kind: 'unknown'; }
/** Typ von `nichts` — zuweisungskompatibel mit jedem Nullable T?. */
export interface NichtsType    { readonly kind: 'nichts'; }
/**
 * Bottom-Typ (SPEC § 3.14): Typ eines Ausdrucks, der nie normal zu einem
 * Wert auswertet, sondern den Lauf terminiert. Einziger Erzeuger:
 * `abbruch` (§ 4.19). Subtyp von ALLEM, Supertyp von NICHTS — beim
 * Vereinen von Zweigtypen wird `never` übersprungen. Nicht schreibbar
 * (keine `: never`-Annotation), entsteht nur durch Inferenz.
 */
export interface NeverType     { readonly kind: 'never'; }

// Konstruktoren
export const TUnknown: UnknownType = { kind: 'unknown' };
export const TNichts:  NichtsType  = { kind: 'nichts' };
export const TNever:   NeverType   = { kind: 'never' };
export const TPrim = (name: PrimitiveName): PrimitiveType => ({ kind: 'primitive', name });
export const TNull = (inner: Type): NullableType => inner.kind === 'nullable'
    ? inner                                         // T?? ≡ T?
    : { kind: 'nullable', inner };

// Häufig verwendet
export const TWahrheit = TPrim('Wahrheitswert');
export const TText     = TPrim('Text');
export const TGanzzahl = TPrim('Ganzzahl');
export const TDezimal  = TPrim('Dezimal');
export const TProzent  = TPrim('Prozent');
export const TEuro     = TPrim('Euro');
export const TCent     = TPrim('Cent');
export const TEuroCent = TPrim('EuroCent');

const GELD_NAMES: ReadonlyArray<PrimitiveName> = ['Euro', 'EuroCent', 'Cent'];
export const GELD_PRECISION: Record<string, number> = { Euro: 0, EuroCent: 1, Cent: 2 };

export function isGeld(t: Type): boolean {
    return t.kind === 'primitive' && (GELD_NAMES as ReadonlyArray<string>).includes(t.name);
}
export function isWahrheit(t: Type): boolean {
    return t.kind === 'primitive' && (t.name === 'Wahrheitswert' || t.name === 'Wahrheit');
}
export function isNumeric(t: Type): boolean {
    return t.kind === 'primitive' && (
        t.name === 'Ganzzahl' || t.name === 'Dezimal' || t.name === 'Prozent' || isGeld(t)
    );
}

export function typeToString(t: Type): string {
    switch (t.kind) {
        case 'primitive': return t.name;
        case 'nullable':  return `${typeToString(t.inner)}?`;
        case 'record':    return t.name;
        case 'enum':      return t.name;
        case 'list':      return `Liste<${typeToString(t.element)}>`;
        case 'function':  return `(${t.params.map(typeToString).join(', ')}) -> ${typeToString(t.result)}`;
        case 'unknown':   return '?';
        case 'nichts':    return 'nichts';
        case 'never':     return 'never';
    }
}

export function typeEq(a: Type, b: Type): boolean {
    if (a.kind !== b.kind) return false;
    switch (a.kind) {
        case 'primitive': return (b as PrimitiveType).name === a.name
            || (isWahrheit(a) && isWahrheit(b));        // Wahrheit ≡ Wahrheitswert
        case 'nullable':  return typeEq(a.inner, (b as NullableType).inner);
        case 'record':    return (b as RecordType).name === a.name;
        case 'enum':      return (b as EnumType).name === a.name;
        case 'list':      return typeEq(a.element, (b as ListType).element);
        case 'function': {
            const fb = b as FunctionType;
            if (fb.params.length !== a.params.length) return false;
            if (!typeEq(a.result, fb.result)) return false;
            return a.params.every((p, i) => typeEq(p, fb.params[i]));
        }
        case 'unknown':
        case 'nichts':
        case 'never':     return true;
    }
}

/**
 * `from` ist zuweisungs-kompatibel mit `to`. Folgt SPEC § 3.2.2 (implizite
 * Geld-Promotion in Richtung höherer Präzision) und § 3.9 (T <: T?).
 */
export function assignable(from: Type, to: Type): boolean {
    if (from.kind === 'unknown' || to.kind === 'unknown') return true;
    // Bottom-Typ: `never` ist Subtyp von allem (SPEC § 3.14). Umgekehrt ist
    // nichts ausser `never` selbst zu `never` zuweisbar (typeEq deckt das).
    if (from.kind === 'never') return true;
    if (typeEq(from, to)) return true;

    // `nichts` passt in jedes Nullable.
    if (from.kind === 'nichts' && to.kind === 'nullable') return true;

    // T <: T?
    if (to.kind === 'nullable' && assignable(from, to.inner)) return true;

    // Geld-Präzision: Euro → EuroCent → Cent
    if (from.kind === 'primitive' && to.kind === 'primitive' && isGeld(from) && isGeld(to)) {
        return GELD_PRECISION[from.name] <= GELD_PRECISION[to.name];
    }

    return false;
}

// ---------------------------------------------------------------------------
// Type-Environment + Resolver für Type-Annotationen
// ---------------------------------------------------------------------------

export interface TypeBinding {
    readonly type: Type;
    /** Bei `unknown` (z. B. ungeprüfte Importe) wird der Konsument tolerant. */
}

export class TypeEnv {
    private readonly bindings = new Map<string, Type>();
    constructor(readonly parent: TypeEnv | null = null) {}

    define(name: string, type: Type): void { this.bindings.set(name, type); }
    lookup(name: string): Type | undefined {
        return this.bindings.get(name) ?? this.parent?.lookup(name);
    }
    child(): TypeEnv { return new TypeEnv(this); }
    /** Alle sichtbaren Namen inkl. äußerer Scopes (für Namens-Vorschläge). */
    names(): Set<string> {
        const out = this.parent?.names() ?? new Set<string>();
        for (const n of this.bindings.keys()) out.add(n);
        return out;
    }
}

/**
 * Eingebaute Aufzählungen gemäß SPEC § 3.7 — gemappt aus der kanonischen
 * `builtins.json` (via findsl-stdlib). Werden in jeden Modul-Scope
 * eingespielt, bevor die TopDecls verarbeitet werden.
 */
export const BUILTIN_ENUMS: ReadonlyArray<EnumType> = BUILTIN_ENUM_DEFS.map(
    (e) => ({ kind: 'enum', name: e.name, values: [...e.values] }),
);

/**
 * Eingebaute Funktionen (Rundungen). Param-Typ ist `unknown` (mehrere
 * Eingangstypen erlaubt); Rückgabetyp aus dem `result`-Feld der kanonischen
 * Quelle.
 */
const BUILTIN_FUNCTIONS: ReadonlyArray<{ name: string; result: Type }> =
    BUILTIN_FUNCTION_DEFS.map((f) => ({
        name: f.name,
        result: TPrim(f.result as PrimitiveName),
    }));

/** Namen eines Programms, die beim Auflösen von Typen gebraucht werden. */
export interface TypeScope {
    /** Typ pro Top-Level-Name (Konstanten, Funktionen, Datensätze, Aufzählungen). */
    readonly globals: TypeEnv;
    /** Datensatz-Decls per Name — nötig für Field-Zugriff in `infer`. */
    readonly records: ReadonlyMap<string, DatensatzDecl>;
    /** Aufzählungen per Name — inkl. Builtin-Set, plus alle deklarierten. */
    readonly enums:   ReadonlyMap<string, EnumType>;
    /** Aufzählungs-Werte → ihr Aufzählungs-Typ, für `Grundtarif` etc. */
    readonly enumValues: ReadonlyMap<string, EnumType>;
}

/** Signatur von `infer` und (mit erwartetem Typ) `checkAgainstAnnotation`. */
export interface Typer {
    infer(expr: Expr, env: TypeEnv, ctx: TypeContext, report: Reporter): Type;
    check(
        expr: Expr, expected: Type, env: TypeEnv, ctx: TypeContext, report: Reporter,
    ): Type;
}

/**
 * Inferenz und Prüfung rufen sich gegenseitig auf. Der Kontext trägt beide
 * Funktionen, damit sich ihre Dateien nicht gegenseitig importieren (#99).
 */
export interface TypeContext extends TypeScope, Typer {
    /**
     * Optionaler Tooling-Observer: wird mit jedem Ausdrucks-Knoten und
     * seinem EFFEKTIVEN Typ aufgerufen (kontextuell aus
     * `checkAgainstAnnotation`, sonst aus `infer`). Nur für `collectExpressionTypes`
     * (Inlay-Hints) — der Validator setzt ihn NICHT.
     */
    recordType?: (node: AstNode, type: Type) => void;
}

/**
 * Beim Editieren liefert der fehlertolerante Parser unvollständige ASTs:
 * eine Pflicht-Annotation (`type=Type`) kann `undefined` sein, ebenso ihr
 * `atom`. Wir behandeln das als `unknown` (etablierter toleranter
 * Fallback) statt zu crashen — sonst stirbt der gesamte Validierungslauf.
 */
export function resolveTypeAnnotation(
    t: TypeAnnotation | undefined, ctx: TypeScope,
): Type {
    if (!t || !t.atom) return TUnknown;
    const inner = resolveTypeAtom(t.atom, ctx);
    return t.optional ? TNull(inner) : inner;
}

function resolveTypeAtom(atom: TypeAtom, ctx: TypeScope): Type {
    if (atom.$type === 'NamedType') {
        const name = atom.name;
        // Primitives
        switch (name) {
            case 'Wahrheit':
            case 'Wahrheitswert':
            case 'Text':
            case 'Ganzzahl':
            case 'Dezimal':
            case 'Prozent':
            case 'Euro':
            case 'Cent':
            case 'EuroCent':
                return TPrim(name);
        }
        // Listen + Bereiche mit TypeArgs. `Bereich<T>` ist laut SPEC § 3.11
        // Liste-kompatibel (alle Listen-Methoden gelten auch auf Bereichen);
        // wir modellieren ihn als `ListType` — das hält Zuweisbarkeit und
        // Methoden-Dispatch uniform und spiegelt die Interpreter-Entscheidung
        // (Bereich → materialisierte Liste).
        if ((name === 'Liste' || name === 'Bereich')
            && atom.typeArgs && atom.typeArgs.args.length === 1) {
            return { kind: 'list', element: resolveTypeAnnotation(atom.typeArgs.args[0], ctx) };
        }
        // Aufzählung
        const enumType = ctx.enums.get(name);
        if (enumType) return enumType;
        // Datensatz
        const recordDecl = ctx.records.get(name);
        if (recordDecl) return { kind: 'record', name, decl: recordDecl };
        // Unbekannt — toleranter Fallback
        return TUnknown;
    }
    // Funktions-Typ (T1, T2) -> R — paramTypes/returnType können im
    // Teil-Parse fehlen.
    const params = (atom.paramTypes ?? []).map((p) => resolveTypeAnnotation(p, ctx));
    const result = atom.returnType ? resolveTypeAnnotation(atom.returnType, ctx) : TUnknown;
    return { kind: 'function', params, result };
}

// ---------------------------------------------------------------------------
// Programm-Kontext aufbauen
// ---------------------------------------------------------------------------

export function buildTypeContext(program: Program, typer: Typer): TypeContext {
    const records = new Map<string, DatensatzDecl>();
    const enums   = new Map<string, EnumType>();
    const enumValues = new Map<string, EnumType>();

    for (const e of BUILTIN_ENUMS) {
        enums.set(e.name, e);
        for (const v of e.values) enumValues.set(v, e);
    }

    for (const decl of program.decls) {
        if (isDatensatzDecl(decl)) {
            records.set(decl.name, decl);
        } else if (isAufzaehlungDecl(decl)) {
            const e: EnumType = { kind: 'enum', name: decl.name, values: [...decl.values] };
            enums.set(e.name, e);
            for (const v of e.values) enumValues.set(v, e);
        }
    }

    const globals = new TypeEnv();
    // Builtin-Funktionen registrieren (Rundungen)
    for (const b of BUILTIN_FUNCTIONS) {
        globals.define(b.name, { kind: 'function', params: [TUnknown], result: b.result });
    }
    // Datensätze als Konstruktor-Funktionstypen registrieren — mit Field-
    // Namen als Param-Namen, damit benannte Konstruktor-Argumente strikt
    // typgeprüft werden können.
    for (const [name, decl] of records) {
        const ctx: TypeScope = { globals, records, enums, enumValues };
        const params = decl.fields.map((f) => resolveTypeAnnotation(f.type, ctx));
        const paramNames = decl.fields.map((f) => f.name);
        const paramHasDefault = decl.fields.map((f) => !!f.default);
        const result: RecordType = { kind: 'record', name, decl };
        globals.define(name, { kind: 'function', params, paramNames, paramHasDefault, result });
    }
    // Aufzählungs-Werte als globale Bindings
    for (const [valueName, enumType] of enumValues) {
        if (!globals.lookup(valueName)) globals.define(valueName, enumType);
    }
    return { globals, records, enums, enumValues, ...typer };
}

/** Optionale Diagnose-Metadaten: stabiler `code` + `data` für Quick-Fixes. */
export interface ReportInfo {
    readonly code?: string;
    readonly data?: unknown;
}

export type Reporter = (node: AstNode, message: string, info?: ReportInfo) => void;
