/**
 * Codegen-Tests (Issue #7) — Node-CI, kein JDK (ADR10 Stufe 1:
 * IR-/Java-Text-Determinismus + Lowering-Korrektheit).
 *
 * Phase 0: Pretty-Printer-Determinismus + Sprach-Validierung.
 * Phase 1: AST→IR-Lowering + Java-Emission für den kst-Konstruktsatz —
 * Objekt-Form (Instanzmethoden), `_`→protected, lowerCamel-Methoden,
 * FinDSL-Doc/`@Quelle`→Javadoc, byte-deterministisch. Bit-Genauigkeit
 * gegen das Orakel sichert separat `codegen:difftest` (JDK).
 */

import { describe, it, expect } from 'vitest';
import { parseSource } from '../helpers/parse.js';
import {
    render, concat, text, line, indent,
} from '../../src/codegen/emit/doc.js';
import { lowerProgram, lowerTestProgram } from '../../src/codegen/lower/lower.js';
import {
    emitJavaModuleFiles, emitJavaTestModule, emitJavaPackageFactory,
    findCompositionCycle,
} from '../../src/codegen/emit-java/emitter.js';
import { emitTsModule } from '../../src/codegen/emit-ts/emitter.js';
import {
    istUnterstuetzteSprache,
    sanitizePackageSegment, derivePackage, deriveClassName, isTestFile,
} from '../../src/codegen/index.js';

/**
 * Whitespace-insensitiver Substring-Vergleich. Der Java-Reflow (Issue #86)
 * bricht überlange Calls über mehrere Zeilen um — für Lowering-Korrektheit
 * zählt aber nur die Call-FORM (Bezeichner/Klammern/Kommas/Punkte), nicht
 * die Formatierung. Beide Seiten von allem Whitespace befreien.
 */
const flat = (s: string): string => s.replace(/\s+/g, '');
const containsFlat = (haystack: string, needle: string): boolean =>
    flat(haystack).includes(flat(needle));

describe('Doc-Pretty-Printer (deterministisch)', () => {
    it('rendert Einrückung/Zeilen stabil und doppellauf-identisch', () => {
        const doc = concat(
            text('class A {'),
            indent(concat(line, text('int x;'))),
            line, text('}'),
        );
        expect(render(doc)).toBe(render(doc));
        expect(render(doc)).toBe('class A {\n    int x;\n}');
    });

    it('respektiert eine andere Einrückungseinheit', () => {
        const doc = concat(text('{'), indent(concat(line, text('a'))), line, text('}'));
        expect(render(doc, { indentUnit: '  ' })).toBe('{\n  a\n}');
    });

    it('zwei unabhängig gebaute, strukturgleiche Docs rendern identisch', () => {
        const build = () => concat(
            text('class A {'),
            indent(concat(line, text('int x;'))),
            line, text('}'),
        );
        expect(render(build())).toBe(render(build()));
    });
});

const KST = `--
# Test-Modul

Datei-Doc → Klassen-Javadoc.
--

-- Steuersatz (§ 23 Abs. 1). --
@Quelle("§ 23 KStG")
konst SATZ: Prozent = 15%

konst FREIBETRAG: Euro = 5.000

aufzählung Ausschluss { Keiner, Nr1 }

fn _Hilfe(einkommen: Euro): Euro = wähle {
    falls einkommen <= 0 -> 0
    sonst -> FREIBETRAG
}

fn Wahl(jahr: Ganzzahl, a: Ausschluss): Prozent = wähle (a) {
    falls Keiner -> SATZ
    falls Nr1 -> SATZ
}

--
Steuerbetrag, auf volle Euro abgerundet.

@param zve   Bemessungsgrundlage.
@rückgabe  Betrag (§ 31 Satz 2).
--
@Quelle("§ 23 Absatz 1 KStG")
fn Betrag(zve: Euro, jahr: Ganzzahl): Euro = wähle {
    falls zve <= 0 -> 0
    sonst -> (zve * SATZ).abrunden()
}
`;

describe('Lowering + Java-Emission (Phase 1, kst-Konstruktsatz)', () => {
    it('lowert konst/aufzählung/fn in Quellreihenfolge', async () => {
        const program = await parseSource(KST);
        const ir = lowerProgram(program, { javaPackage: 'com.x', className: 'M' });
        expect(ir.decls.map((d) => d.kind)).toEqual(
            ['konst', 'konst', 'enum', 'fn', 'fn', 'fn'],
        );
    });

    it('emittiert deterministisch Interface + Impl (Java-21)', async () => {
        const program = await parseSource(KST);
        const ctx = { javaPackage: 'com.x', className: 'M' };
        // Zweimal UNABHÄNGIG lowern+emittieren — deckt auch den
        // Registry-/Map-Aufbau im Lowering ab (echter Determinismus).
        const a = emitJavaModuleFiles(lowerProgram(program, ctx));
        const b = emitJavaModuleFiles(lowerProgram(await parseSource(KST), ctx));
        expect(a).toEqual(b);                                       // byte-deterministisch
        const { interfaceCode: iface, implCode: impl } = a;

        // --- Interface: Package, @Generated, Konstanten, enum,
        //     öffentliche Signaturen (KEIN Rumpf, KEIN newInstance), Javadoc ---
        expect(iface).toContain('package com.x;');
        expect(iface).toContain('import javax.annotation.processing.Generated;');
        expect(iface).toMatch(
            /@Generated\(value = "findsl\.Generator"\)\npublic interface M \{/,
        );
        // Issue #141: Erzeugung lebt in der <Pkg>Factory, nicht im Interface.
        expect(iface).not.toContain('newInstance');
        // Konstanten Wrapper-getypt, Kern-Ausdruck geboxt:
        expect(iface).toContain(
            'public static final Prozent SATZ = Prozent.von(FinDslNumber.prozent("0.15"));');
        expect(containsFlat(iface,
            'public static final Euro FREIBETRAG = Euro.von(FinDslNumber.ganzzahl("5000")'
            + '.withMoneyAnnotation(FinDslNumber.Type.Euro,')).toBe(true);
        expect(iface).toContain('public enum Ausschluss {');
        // Sprechende Signaturen (kein `public`, kein Rumpf):
        expect(iface).toContain('    Prozent wahl(Ganzzahl jahr, Ausschluss a);');
        expect(iface).toContain('    Euro betrag(Euro zve, Ganzzahl jahr);');
        expect(iface).not.toContain('_hilfe(');                      // intern nicht im Interface
        expect(iface).not.toContain('return einkommen');             // kein Rumpf im Interface
        // Kommentar-Übertragung steht im Interface:
        expect(iface).toContain('Datei-Doc → Klassen-Javadoc.');
        expect(iface).toContain('Steuerbetrag, auf volle Euro abgerundet.');
        expect(iface).toContain(' * @param zve');
        expect(iface).toContain(' * @return  Betrag (§ 31 Satz 2).');
        // #156: @Quelle = echte org.findsl.runtime.Quelle-Annotation, KEIN
        // Javadoc-Tag mehr (das war ein unbekanntes Tag → Warnung).
        expect(iface).toContain('@Quelle("§ 23 KStG")');                  // vor konst SATZ
        expect(iface).toContain('@Quelle("§ 23 Absatz 1 KStG")');         // vor fn betrag
        expect(iface).toContain('import org.findsl.runtime.Quelle;');
        expect(iface).not.toContain('* @Quelle');                          // nicht mehr im Javadoc

        // --- Impl (C): EINE Methode (keine Fassade/_kern), kein
        //     `.zahl()` (Sicht IS-A FinDslNumber), Box NUR an Schreib-
        //     grenzen; interne `_`-fn = Kern (FinDslNumber, protected) ---
        expect(impl).toMatch(/@Generated[^\n]*\nclass MImpl implements M \{/);
        expect(impl).not.toContain('private MImpl()');
        expect(impl).not.toMatch(/\bMImpl\s*\(/);    // ohne Abhängigkeiten kein Konstruktor
        expect(impl).not.toContain('_kern');                         // keine Doppelmethode
        expect(impl).not.toContain('.zahl()');                       // IS-A, kein Unbox
        expect(impl).toContain('public Prozent wahl(Ganzzahl jahr, Ausschluss a) {');
        expect(impl).toContain('public Euro betrag(Euro zve, Ganzzahl jahr) {');
        // #156: @Quelle auch an der Impl-Methode (Java vererbt Methoden-
        // Annotationen nicht vom Interface) + Import.
        expect(impl).toContain('@Quelle("§ 23 Absatz 1 KStG")');
        expect(impl).toContain('import org.findsl.runtime.Quelle;');
        expect(impl).not.toContain('* @Quelle');
        // Rückgabe an der Ergebnisposition geboxt (Sicht-Adapter):
        expect(impl).toContain('return Prozent.von(SATZ);');
        expect(impl).toMatch(/return Euro\.von\(zve\.mul\(SATZ\)\.abrunden\(FinDslNumber\.Type\.Euro\)\);/);
        // Interne `_`-fn: Kern (FinDslNumber, protected), kein @Override,
        // KEIN Return-Box, konst direkt (IS-A):
        expect(impl).toMatch(/\n {4}protected FinDslNumber _hilfe\(FinDslNumber einkommen\) \{/);
        expect(impl).not.toContain('static FinDslNumber');
        expect(impl).toContain('if (einkommen.compareValue(FinDslNumber.ganzzahl("0")) <= 0) {');
        expect(impl).toContain('return FREIBETRAG;');                // kein .zahl(), kein Box (intern)
        expect(impl).toContain('if (a == Ausschluss.Keiner) {');
        expect(impl).toContain('throw new FinDslRuntimeError(');
        expect(impl).not.toContain('public enum Ausschluss {');      // Typen nur im Interface

        for (const code of [iface, impl]) {
            expect((code.match(/\{/g) ?? []).length)
                .toBe((code.match(/\}/g) ?? []).length);
        }
    });
});

describe('Pfad → Java-Package/Klassenname (ADR8, Phase 3)', () => {
    it('deriveClassName: PascalCase, Trenner -/./_/Leerz., Ziffern-Schutz', () => {
        expect(deriveClassName('kst')).toBe('Kst');
        expect(deriveClassName('est')).toBe('Est');
        expect(deriveClassName('kraftst.test')).toBe('KraftstTest');
        expect(deriveClassName('kraftstg-tarif-leicht')).toBe('KraftstgTarifLeicht');
        expect(deriveClassName('9x')).toBe('_9x');
        expect(deriveClassName('   ')).toBe('_');
    });

    it('sanitizePackageSegment: invalide Zeichen→_, Ziffern-/Keyword-Schutz', () => {
        expect(sanitizePackageSegment('kraftstg-tarif')).toBe('kraftstg_tarif');
        expect(sanitizePackageSegment('2foo')).toBe('_2foo');
        expect(sanitizePackageSegment('class')).toBe('class_');
        expect(sanitizePackageSegment('a.b')).toBe('a_b');
        expect(sanitizePackageSegment('')).toBe('_');
    });

    it('derivePackage: Wurzel→undefined, Segmente saniert+punktiert', () => {
        expect(derivePackage('', '/')).toBeUndefined();
        expect(derivePackage('.', '/')).toBeUndefined();
        expect(derivePackage('sub', '/')).toBe('sub');
        expect(derivePackage('a/b-c', '/')).toBe('a.b_c');
        expect(derivePackage('a\\b', '\\')).toBe('a.b');         // Windows-sep
    });

    it('isTestFile erkennt prüfe-Testdateien', () => {
        expect(isTestFile('kst.test.findsl')).toBe(true);
        expect(isTestFile('kst.findsl')).toBe(false);
    });

    it('javaPackage=undefined → kein package-Statement (unbenanntes Package)', async () => {
        const program = await parseSource(KST);
        const { interfaceCode, implCode } = emitJavaModuleFiles(
            lowerProgram(program, { javaPackage: undefined, className: 'M' }));
        for (const code of [interfaceCode, implCode]) {
            expect(code).not.toMatch(/^package /m);
            expect(code.startsWith('import ')).toBe(true);
        }
    });
});

const X_TYPEN = `aufzählung Art { A, B }
datensatz Sache(x: Ganzzahl)
fn Helfer(n: Ganzzahl): Ganzzahl = n
konst GRENZE: Ganzzahl = 5
`;
const X_NUTZER = `fn Pick(a: Art): Ganzzahl = wähle (a) {
    falls A -> Helfer(1)
    falls B -> Helfer(2)
}
fn EqTest(a: Art): Wahrheitswert = a == A
fn Floated(n: Ganzzahl): Ganzzahl = n + wähle { falls n > 0 -> 1 sonst -> 0 }
fn Build(): Sache = Sache(7)
fn UseKonst(): Ganzzahl = GRENZE
`;

describe('Cross-Modul-Komposition (Phase 3, Inkrement 2)', () => {
    async function lowerNutzer() {
        const typenProg = await parseSource(X_TYPEN);
        const nutzerProg = await parseSource(X_NUTZER);
        const ctx = {
            javaPackage: 'pkg.nutzer',
            className: 'Nutzer',
            imports: [{
                program: typenProg,
                className: 'Typen',
                javaPackage: 'pkg.typen',
                bindings: ['Art', 'A', 'B', 'Sache', 'Helfer', 'GRENZE']
                    .map((n) => ({ localName: n, sourceName: n })),
            }],
        };
        return lowerProgram(nutzerProg, ctx);
    }
    const fn = (ir: ReturnType<typeof lowerProgram>, name: string) =>
        (ir.decls.find((d) => d.kind === 'fn' && d.name === name) as any);

    it('lowert Cross-Symbole korrekt (crossCall/enumVal-owner/ctor/crossRef/enumCmp)', async () => {
        const ir = await lowerNutzer();
        expect(ir.composedModules).toEqual([
            { className: 'Typen', fieldName: 'typen', javaPackage: 'pkg.typen' },
        ]);
        const pick = fn(ir, 'Pick');
        expect(pick.body.expr.kind).toBe('waehle');
        expect(pick.body.expr.arms[0].patterns[0]).toEqual(
            { kind: 'enumVal', enumName: 'Art', value: 'A', ownerClass: 'Typen' });
        // (C): Cross-Arg geboxt (callee-Param `Ganzzahl`), KEIN Unbox
        // (Ergebnis IS-A FinDslNumber); öffentliche `fn` Pick gibt
        // Ganzzahl zurück → Arm-Ergebnis an der Rückgabe geboxt.
        expect(pick.body.expr.arms[0].result).toEqual({
            kind: 'box', wrapper: 'Ganzzahl',
            expr: {
                kind: 'crossCall', fieldName: 'typen', methodName: 'Helfer',
                args: [{
                    kind: 'box', wrapper: 'Ganzzahl',
                    expr: { kind: 'numLit', factory: 'ganzzahl', arg: '1' },
                }],
            },
        });
        expect(fn(ir, 'EqTest').body.expr).toEqual({
            kind: 'enumCmp', op: '==',
            left: { kind: 'ref', name: 'a' },
            right: { kind: 'enumVal', enumName: 'Art', value: 'A', ownerClass: 'Typen' },
        });
        // `n + wähle{…}` → `wähle` in Ergebnisposition gehoben (P2).
        expect(fn(ir, 'Floated').body.expr.kind).toBe('waehle');
        const build = fn(ir, 'Build').body.expr;       // Record-ctor, Arg geboxt
        expect(build.kind).toBe('ctor');
        expect(build.typeName).toBe('Sache');
        expect(build.ownerClass).toBe('Typen');
        expect(build.args[0]).toEqual({
            kind: 'box', wrapper: 'Ganzzahl',
            expr: { kind: 'numLit', factory: 'ganzzahl', arg: '7' },
        });
        // (C): Cross-`konst` direkt lesbar (IS-A); UseKonst gibt
        // Ganzzahl zurück → an der Rückgabe geboxt, KEIN Unbox.
        expect(fn(ir, 'UseKonst').body.expr).toEqual({
            kind: 'box', wrapper: 'Ganzzahl',
            expr: { kind: 'crossRef', ownerClass: 'Typen', memberName: 'GRENZE' },
        });
        // Cross-Typ-Qualifizierung im Parameter (Enum = nicht numerisch).
        // IrType `named{name, owner}` — Java-Resolver rendert beide Sichten
        // als `Typen.Art`, `kind !== 'number'` ⇒ kein Box/Unbox.
        expect(fn(ir, 'Pick').params[0].type).toEqual({ kind: 'named', name: 'Art', owner: 'Typen' });
    });

    it('emittiert Komposition + qualifizierte Cross-Referenzen + Cross-Package-Import', async () => {
        const { interfaceCode: iface, implCode: impl } =
            emitJavaModuleFiles(await lowerNutzer());
        // Cross-Package-Import in beiden Dateien:
        expect(iface).toContain('import pkg.typen.Typen;');
        expect(impl).toContain('import pkg.typen.Typen;');
        // Komposition via Konstruktor-Injektion (Issue #141):
        expect(impl).toContain('private final Typen typen;');
        expect(containsFlat(impl, 'NutzerImpl(Typen typen) {')).toBe(true);
        expect(containsFlat(impl, 'this.typen = typen;')).toBe(true);
        expect(impl).not.toContain('newInstance');
        expect(impl).toContain('typen.helfer(');                    // lowerCamel-Cross-Aufruf
        expect(impl).toContain('a == Typen.Art.A');                 // enumCmp + owner
        expect(impl).toContain('new Typen.Sache(');                 // nested-static ctor
        expect(impl).toContain('Typen.GRENZE');                     // static konst
        expect(impl).toContain('pick(Typen.Art a)');                // @Override-Impl
        expect(iface).toContain('pick(Typen.Art a)');               // qualifizierte Signatur
    });
});

const T_SUT = `fn Doppel(n: Ganzzahl): Ganzzahl = n + n
fn NurPositiv(n: Ganzzahl): Ganzzahl = wähle {
    falls n < 0 -> abbruch("negativ")
    sonst -> n
}
`;
const T_TEST = `prüfe "Doppel-Block" {
    testfall "2*3 → 6" { Doppel(3) == 6 }
    testfall "nicht-falsch ist wahr" { nicht falsch }
    testfall "negativ → abbruch" erwartet abbruch {
        var n: Ganzzahl = -1
        NurPositiv(n)
    }
}
`;

describe('Factory pro Package (Issue #141)', () => {
    // Zwei Module im SELBEN Package: Typen (ohne Abhängigkeit) + Nutzer
    // (ruft Typen.Helfer → composedModule). Die Factory verdrahtet beide.
    async function lowerSamePackage() {
        const typenProg = await parseSource(X_TYPEN);
        const nutzerProg = await parseSource(X_NUTZER);
        const typenIr = lowerProgram(typenProg, { javaPackage: 'pkg', className: 'Typen' });
        const nutzerIr = lowerProgram(nutzerProg, {
            javaPackage: 'pkg',
            className: 'Nutzer',
            imports: [{
                program: typenProg,
                className: 'Typen',
                javaPackage: 'pkg',
                bindings: ['Art', 'A', 'B', 'Sache', 'Helfer', 'GRENZE']
                    .map((n) => ({ localName: n, sourceName: n })),
            }],
        });
        return { typenIr, nutzerIr };
    }

    it('rendert <Pkg>Factory: geteilte Singletons, Konstruktor-Verdrahtung, topologisch, deterministisch', async () => {
        const { typenIr, nutzerIr } = await lowerSamePackage();
        // Bewusst UNSORTIERT (Nutzer vor Abhängigkeit) hineingeben — der
        // Topo-Sort muss Typen trotzdem zuerst initialisieren.
        const a = emitJavaPackageFactory('pkg', [nutzerIr, typenIr]);
        const b = emitJavaPackageFactory('pkg', [nutzerIr, typenIr]);
        expect(a).toEqual(b);                                       // byte-deterministisch
        const { factoryName, code } = a;

        expect(factoryName).toBe('PkgFactory');
        expect(code).toContain('package pkg;');
        expect(code).toContain('public final class PkgFactory {');
        expect(code).toContain('private PkgFactory() {}');
        // Geteilte, prozessweite Singletons (static final):
        expect(code).toContain('private static final Typen TYPEN = new TypenImpl();');
        expect(containsFlat(code,
            'private static final Nutzer NUTZER = new NutzerImpl(TYPEN);')).toBe(true);
        // Topologisch: Abhängigkeit (Typen) VOR Nutzer initialisiert:
        expect(code.indexOf('new TypenImpl()')).toBeLessThan(code.indexOf('new NutzerImpl('));
        // create…() liefern die Singletons (keine frische Instanz):
        expect(containsFlat(code, 'public static Typen createTypen() { return TYPEN; }')).toBe(true);
        expect(containsFlat(code, 'public static Nutzer createNutzer() { return NUTZER; }')).toBe(true);
        expect(code).not.toContain('newInstance');
    });

    it('verdrahtet Cross-Package-Abhängigkeit über die Ziel-Factory + Import', async () => {
        // Nutzer in pkg.nutzer, Abhängigkeit Typen in pkg.typen (cross-package).
        const typenProg = await parseSource(X_TYPEN);
        const nutzerProg = await parseSource(X_NUTZER);
        const nutzerIr = lowerProgram(nutzerProg, {
            javaPackage: 'pkg.nutzer',
            className: 'Nutzer',
            imports: [{
                program: typenProg,
                className: 'Typen',
                javaPackage: 'pkg.typen',
                bindings: ['Art', 'A', 'B', 'Sache', 'Helfer', 'GRENZE']
                    .map((n) => ({ localName: n, sourceName: n })),
            }],
        });
        const { code } = emitJavaPackageFactory('pkg.nutzer', [nutzerIr]);
        expect(code).toContain('public final class NutzerFactory {');
        expect(code).toContain('import pkg.typen.TypenFactory;');
        expect(containsFlat(code,
            'new NutzerImpl(TypenFactory.createTypen())')).toBe(true);
    });

    it('findCompositionCycle erkennt Cross-Package-Zyklus, undefined bei DAG', async () => {
        // A(p1) ruft GB aus B(p2); B(p2) ruft GA aus A(p1) → Cross-Package-Zyklus.
        const progA = await parseSource('fn GA(n: Ganzzahl): Ganzzahl = GB(n)\n');
        const progB = await parseSource('fn GB(n: Ganzzahl): Ganzzahl = GA(n)\n');
        const irA = lowerProgram(progA, {
            javaPackage: 'p1', className: 'A',
            imports: [{ program: progB, className: 'B', javaPackage: 'p2',
                bindings: [{ localName: 'GB', sourceName: 'GB' }] }],
        });
        const irB = lowerProgram(progB, {
            javaPackage: 'p2', className: 'B',
            imports: [{ program: progA, className: 'A', javaPackage: 'p1',
                bindings: [{ localName: 'GA', sourceName: 'GA' }] }],
        });
        const cyc = findCompositionCycle([irA, irB]);
        expect(cyc).toBeDefined();
        expect(cyc).toEqual(expect.arrayContaining(['p1.A', 'p2.B']));
        // azyklisch: A → B(leaf, ohne Rückbezug)
        const irBleaf = lowerProgram(
            await parseSource('fn GB(n: Ganzzahl): Ganzzahl = n\n'),
            { javaPackage: 'p2', className: 'B' });
        expect(findCompositionCycle([irA, irBleaf])).toBeUndefined();
    });

    it('emitJavaPackageFactory wirft bei SCREAMING_SNAKE-Feldnamen-Kollision', async () => {
        // `AbTest` und `ABTest` ergeben beide `AB_TEST` → doppeltes Feld.
        const m1 = lowerProgram(await parseSource('fn F(): Ganzzahl = 1\n'),
            { javaPackage: 'p', className: 'AbTest' });
        const m2 = lowerProgram(await parseSource('fn G(): Ganzzahl = 2\n'),
            { javaPackage: 'p', className: 'ABTest' });
        expect(() => emitJavaPackageFactory('p', [m1, m2]))
            .toThrow(/Feldnamen-Kollision|SCREAMING_SNAKE/);
    });
});

describe('prüfe → JUnit5 (Phase 3, Inkrement 3)', () => {
    async function lowerTest() {
        const sut = await parseSource(T_SUT);
        const test = await parseSource(T_TEST);
        return lowerTestProgram(test, {
            javaPackage: 'kst', className: 'KstTest',
            imports: [{
                program: sut, className: 'Kst', javaPackage: 'kst',
                bindings: ['Doppel', 'NurPositiv']
                    .map((n) => ({ localName: n, sourceName: n })),
            }],
        });
    }

    it('lowert prüfe/testfall (Spiegel runPruefeDecl) + bool/neg/not', async () => {
        const ir = await lowerTest();
        expect(ir.composedModules).toEqual([
            { className: 'Kst', fieldName: 'kst', javaPackage: 'kst' },
        ]);
        expect(ir.suites).toHaveLength(1);
        expect(ir.suites[0].suiteName).toBe('Doppel-Block');
        const [c0, c1, c2] = ir.suites[0].cases;
        expect(c0).toMatchObject({ label: '2*3 → 6', erwartetAbbruch: false, lets: [] });
        expect(c0.assertion.kind).toBe('cmp');
        expect(c1.assertion).toEqual({ kind: 'not', value: { kind: 'bool', value: false } });
        expect(c2.erwartetAbbruch).toBe(true);
        expect(c2.lets[0]).toEqual({
            name: 'n', type: { kind: 'number', wrapper: 'Ganzzahl' },
            expr: { kind: 'neg', value: { kind: 'numLit', factory: 'ganzzahl', arg: '1' } },
        });
        // (C): Cross-Aufruf-Arg geboxt (callee-Param `Ganzzahl`); KEIN
        // Unbox (Ergebnis IS-A FinDslNumber). testfall-Ergebnis wird —
        // anders als fn-Rückgaben — NICHT geboxt (kein Sicht-Typ-Ziel).
        expect(c2.assertion).toEqual({
            kind: 'crossCall', fieldName: 'kst', methodName: 'NurPositiv',
            args: [{ kind: 'box', wrapper: 'Ganzzahl', expr: { kind: 'ref', name: 'n' } }],
        });
    });

    it('emittiert @Nested/@Test/@DisplayName, assertTrue, assertThrows, Komposition', async () => {
        const out = emitJavaTestModule(await lowerTest());
        expect(out).toContain('package kst;');
        expect(out).toContain('import org.junit.jupiter.api.Test;');
        expect(out).toContain('import static org.junit.jupiter.api.Assertions.assertTrue;');
        expect(out).toContain('import static org.junit.jupiter.api.Assertions.assertThrows;');
        expect(out).toContain('private final Kst kst = KstFactory.createKst();');
        expect(out).toContain('@Nested');
        expect(out).toContain('@DisplayName("Doppel-Block")');
        expect(out).toContain('@DisplayName("2*3 \\u2192 6")'.replace('\\u2192', '→'));
        expect(out).toContain('void testfall_0() {');
        expect(out).toContain('assertTrue(kst.doppel(');
        expect(out).toContain('assertTrue(!(false))');
        expect(out).toContain('assertThrows(FinDslAbort.class, () -> {');
        expect(out).toContain('final FinDslNumber n = FinDslNumber.ganzzahl("1").neg();');
        // (C): Cross-Arg geboxt, KEIN `.zahl()` (IS-A); Abbruch-Statement.
        expect(out).toContain('kst.nurPositiv(Ganzzahl.von(n));');
        expect(out).not.toContain('.zahl()');
    });
});

describe('Zielsprachen-Validierung', () => {
    it('akzeptiert java + ts + js, lehnt unbekannte Sprachen ab', () => {
        expect(istUnterstuetzteSprache('java')).toBe(true);
        expect(istUnterstuetzteSprache('ts')).toBe(true);     // Issue #99
        expect(istUnterstuetzteSprache('js')).toBe(true);     // Issue #101
        expect(istUnterstuetzteSprache('go')).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Issue #44 / PR-1 — Codegen-Hotfixes
// ---------------------------------------------------------------------------

describe('Issue #44 — Default-Parameter-Expansion bei lokalem Aufruf', () => {
    const DEFAULT_PARAMS_SRC = `--
# Default-Param-Beispiel
--

fn _Skaliere(n: Ganzzahl, faktor: Ganzzahl = 10): Ganzzahl = n * faktor

fn AufrufOhneDefault(): Ganzzahl = _Skaliere(5, 3)

fn AufrufMitDefault(): Ganzzahl = _Skaliere(n = 5)
`;

    it('lokaler Aufruf ohne Default-Argument expandiert den Default aus der FunktionDecl', async () => {
        const program = await parseSource(DEFAULT_PARAMS_SRC);
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // Mit Default: muss BEIDE Argumente liefern, nicht nur n
        expect(impl).toMatch(/aufrufMitDefault\(\)\s*\{[^}]*_skaliere\(\s*FinDslNumber\.ganzzahl\("5"\)\s*,\s*FinDslNumber\.ganzzahl\("10"\)\s*\)/s);
        // Ohne Default (alle Args explizit): unverändert
        expect(impl).toMatch(/aufrufOhneDefault\(\)\s*\{[^}]*_skaliere\(\s*FinDslNumber\.ganzzahl\("5"\)\s*,\s*FinDslNumber\.ganzzahl\("3"\)\s*\)/s);
    });

    it('Default-Argument wird auch bei sichtbarer (nicht-internen) Funktion expandiert + geboxt', async () => {
        const SRC = `fn Bruttopreis(netto: Euro, mwst: Prozent = 19%): Euro = (netto + (netto * mwst)).abrunden()

fn StandardPreis(): Euro = Bruttopreis(100)
`;
        const program = await parseSource(SRC);
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // Öffentliche fn → Argumente sind Sicht-getypt geboxt (Euro/Prozent)
        // Default 19% muss als Prozent.von(FinDslNumber.prozent("0.19")) eingesetzt sein
        expect(impl).toContain(
            'bruttopreis(Euro.von(FinDslNumber.ganzzahl("100")), '
            + 'Prozent.von(FinDslNumber.prozent("0.19")))',
        );
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Lücke 10: nicht-numerische Top-Level-`konst` (Text/Bool/Liste)
// ---------------------------------------------------------------------------
describe('Issue #44 — konst-Emit für nicht-numerische Typen', () => {
    it('konst: Text → public static final String (nicht FinDslNumber)', async () => {
        const program = await parseSource('konst WERT: Text = "fest"\n');
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { interfaceCode: iface } = emitJavaModuleFiles(ir);
        expect(iface).toContain('public static final String WERT = "fest";');
        expect(iface).not.toContain('FinDslNumber WERT');
    });

    it('konst: Wahrheitswert → public static final boolean (nicht FinDslNumber)', async () => {
        const program = await parseSource('konst AKTIV: Wahrheitswert = wahr\n');
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { interfaceCode: iface } = emitJavaModuleFiles(ir);
        expect(iface).toContain('public static final boolean AKTIV = true;');
        expect(iface).not.toContain('FinDslNumber AKTIV');
    });

    it('konst: Liste<Ganzzahl> → public static final FinDslListe<FinDslNumber>', async () => {
        const program = await parseSource('konst ZAHLEN: Liste<Ganzzahl> = [1, 2, 3]\n');
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { interfaceCode: iface } = emitJavaModuleFiles(ir);
        expect(iface).toMatch(/public static final FinDslListe<FinDslNumber> ZAHLEN =/);
        expect(iface).not.toMatch(/public static final FinDslNumber ZAHLEN/);
    });

    it('konst: numerisch → Wrapper-getypt + geboxt (Regression — Verhalten unverändert)', async () => {
        const program = await parseSource('konst SATZ: Prozent = 15%\n');
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { interfaceCode: iface } = emitJavaModuleFiles(ir);
        expect(iface).toContain(
            'public static final Prozent SATZ = Prozent.von(FinDslNumber.prozent("0.15"));');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Lücken 11/12: Text-Interpolation und Text-Vergleich
// ---------------------------------------------------------------------------

describe('Issue #44 — Text-Vergleich (L12) emittiert Objects.equals statt .equalsValue', () => {
    it('Vergleich Text == "literal" → Objects.equals(...)', async () => {
        const program = await parseSource(
            'fn Match(s: Text): Wahrheitswert = s == "ok"\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return java.util.Objects.equals(s, "ok");');
        expect(impl).not.toContain('.equalsValue("ok")');
    });

    it('Vergleich Text != "literal" → !Objects.equals(...)', async () => {
        const program = await parseSource(
            'fn NotMatch(s: Text): Wahrheitswert = s != "x"\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return !java.util.Objects.equals(s, "x");');
    });

    it('Vergleich numerisch (Regression): bleibt .equalsValue / .compareValue', async () => {
        const program = await parseSource('fn EqZahl(a: Ganzzahl, b: Ganzzahl): Wahrheitswert = a == b\n');
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('a.equalsValue(b)');
    });
});

describe('Issue #44 — Text-Interpolation (L11) ohne .asText() auf Text-Slots', () => {
    it('Interpolation eines Text-Parameters wird DIREKT eingesetzt (kein .asText())', async () => {
        const program = await parseSource(
            'fn Hello(name: Text): Text = "Hallo, ${name}!"\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return "Hallo, " + name + "!";');
        expect(impl).not.toContain('name.asText()');
    });

    it('Interpolation eines Ganzzahl-Slots (Regression): nutzt weiterhin .asText()', async () => {
        const program = await parseSource(
            'fn Beschr(n: Ganzzahl): Text = "Wert: ${n}"\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // n ist FinDslNumber → braucht .asText() für String-Konkat
        expect(impl).toContain('n.asText()');
    });

    it('gemischte Interpolation Text + Ganzzahl: nur Ganzzahl bekommt .asText()', async () => {
        const program = await parseSource(
            'fn Mixed(name: Text, n: Ganzzahl): Text = "${name}=${n}"\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('"" + name + "=" + n.asText() + ""');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Lücke 4: Trailing-Lambda im Higher-Order-Method-Kontext
// ---------------------------------------------------------------------------
describe('Issue #44 — Trailing-Lambda nach .zuordnen', () => {
    it('xs.zuordnen { x -> x * 2 } (ohne Klammern) parst + lowert identisch zu .zuordnen({...})', async () => {
        const program = await parseSource(
            'fn Map(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = xs.zuordnen { x -> x * 2 }\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('xs.zuordnen((x) -> x.mul(FinDslNumber.ganzzahl("2")))');
        expect(impl).not.toMatch(/xs\.zuordnen\(\)/);          // KEIN leerer Aufruf
    });

    it('mit Klammern (Regression): xs.zuordnen({ x -> x * 2 }) bleibt unverändert', async () => {
        const program = await parseSource(
            'fn Map2(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = xs.zuordnen({ x -> x * 2 })\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('xs.zuordnen((x) -> x.mul(FinDslNumber.ganzzahl("2")))');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Lücke 9: weitere Listen-Methoden (§ 11.2)
// ---------------------------------------------------------------------------
describe('Issue #44 — Listen-Methoden .leer/.enthält/.filtern/.größtes/.kleinstes', () => {
    it('.leer (parameterlos, getter-like) → boolean', async () => {
        const program = await parseSource(
            'fn Empty(xs: Liste<Ganzzahl>): Wahrheitswert = xs.leer\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return xs.leer();');
    });

    it('.enthält(x) → boolean (Wertvergleich)', async () => {
        const program = await parseSource(
            'fn Has(xs: Liste<Ganzzahl>, n: Ganzzahl): Wahrheitswert = xs.enthält(n)\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return xs.enthaelt(n);');
    });

    it('.filtern(p) mit Trailing-Lambda → FinDslListe', async () => {
        const program = await parseSource(
            'fn Positive(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = xs.filtern { x -> x > 0 }\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain(
            'return xs.filtern((x) -> x.compareValue(FinDslNumber.ganzzahl("0")) > 0);');
    });

    it('.größtes() → numerisches Maximum', async () => {
        const program = await parseSource(
            'fn Max(xs: Liste<Ganzzahl>): Ganzzahl = xs.größtes()\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return Ganzzahl.von(xs.groesstes());');
    });

    it('.kleinstes() → numerisches Minimum', async () => {
        const program = await parseSource(
            'fn Min(xs: Liste<Ganzzahl>): Ganzzahl = xs.kleinstes()\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return Ganzzahl.von(xs.kleinstes());');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Lücke 9 (Rest): .kopf/.rest/.bei(i)/[i]/.zähle()/.zähle(p)
// ---------------------------------------------------------------------------
describe('Issue #44 — Listen-Methoden Rest (kopf/rest/bei/zähle)', () => {
    it('.kopf → erstes Element', async () => {
        const program = await parseSource(
            'fn First(xs: Liste<Ganzzahl>): Ganzzahl = xs.kopf\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return Ganzzahl.von(xs.kopf());');
    });

    it('.rest → Liste ohne erstes Element', async () => {
        const program = await parseSource(
            'fn Tail(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = xs.rest\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return xs.rest();');
    });

    it('.zähle() (parameterlos) → Anzahl insgesamt', async () => {
        const program = await parseSource(
            'fn N(xs: Liste<Ganzzahl>): Ganzzahl = xs.zähle()\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return Ganzzahl.von(xs.zaehle());');
    });

    it('.zähle(p) mit Prädikat → Anzahl Treffer', async () => {
        const program = await parseSource(
            'fn NPos(xs: Liste<Ganzzahl>): Ganzzahl = xs.zähle { x -> x > 0 }\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain(
            'return Ganzzahl.von(xs.zaehleMit((x) -> x.compareValue(FinDslNumber.ganzzahl("0")) > 0));');
    });

    it('.bei(i) → Element bei Index i', async () => {
        const program = await parseSource(
            'fn At(xs: Liste<Ganzzahl>, i: Ganzzahl): Ganzzahl = xs.bei(i)\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return Ganzzahl.von(xs.bei(i));');
    });

    it('[i] (Index-Syntax) → identisch zu .bei(i)', async () => {
        const program = await parseSource(
            'fn At2(xs: Liste<Ganzzahl>, i: Ganzzahl): Ganzzahl = xs[i]\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return Ganzzahl.von(xs.bei(i));');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Lücke 9 Abschluss: .zusammenfassen (Fold/Reduce, FinDslLambda2)
// ---------------------------------------------------------------------------
describe('Issue #44 — .zusammenfassen(start, f) mit 2-stelligem Lambda', () => {
    it('.zusammenfassen(0, { a, x -> a + x }) → Fold-Generat mit lambda2', async () => {
        const program = await parseSource(
            'fn Sum(xs: Liste<Ganzzahl>): Ganzzahl = xs.zusammenfassen(0, { a, x -> a + x })\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain(
            'xs.zusammenfassen(FinDslNumber.ganzzahl("0"), (a, x) -> a.add(x))');
    });

    // Trailing-Lambda NACH Call-mit-Args (`zusammenfassen(0) { a, x -> … }`)
    // ist eine SEPARATE Grammatik-Erweiterung über PR #50 hinaus — die
    // aktuelle Grammatik erlaubt Trailing-Lambda nur unmittelbar nach
    // FieldAccess. Folge-PR.
});

// ---------------------------------------------------------------------------
// Issue #44 — Text-`+`-Konkatenation (neue Mini-Lücke, parallel zu L12)
// ---------------------------------------------------------------------------
describe('Issue #44 — Text-`+` lowert zu Java-String-Konkat (kein .add)', () => {
    it('Text + Text → Java `(a) + (b)` statt `a.add(b)`', async () => {
        const program = await parseSource(
            'fn Concat(a: Text, b: Text): Text = a + b\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return (a) + (b);');
        expect(impl).not.toContain('a.add(b)');
    });

    it('Text + Text + Text (gekettete Konkatenation)', async () => {
        const program = await parseSource(
            'fn Triple(a: Text, b: Text, c: Text): Text = a + b + c\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return ((a) + (b)) + (c);');
    });

    it('Text + Text-Literal → Java-String-Konkat', async () => {
        const program = await parseSource(
            'fn Greet(n: Text): Text = "Hallo, " + n\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return ("Hallo, ") + (n);');
    });

    it('Text - Text (Ordnungs-Op auf Text) → Throw mit klarer Meldung', async () => {
        await expect(async () => {
            const program = await parseSource(
                'fn Bad(a: Text, b: Text): Text = a - b\n',
            );
            lowerProgram(program, { javaPackage: 'test', className: 'M' });
        }).rejects.toThrow(/Subtraktion.*Text|Text.*nicht erlaubt/);
    });

    it('Numerischer Vergleich (Regression): a + b → a.add(b) bleibt', async () => {
        const program = await parseSource(
            'fn Sum(a: Ganzzahl, b: Ganzzahl): Ganzzahl = a + b\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('a.add(b)');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — L6: wenn-Ausdruck (Lowering nach waehle mit 2 Armen)
// ---------------------------------------------------------------------------
describe('Issue #44 — wenn-Ausdruck (L6) lowert zu waehle-Statement', () => {
    it('einfacher wenn-sonst → if/return-Struktur', async () => {
        const program = await parseSource(
            'fn Abs(n: Ganzzahl): Ganzzahl = wenn (n < 0) -n sonst n\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // wenn (condition) then sonst else → if (condition) { return then; } return else;
        expect(impl).toMatch(/if \(n\.compareValue\(FinDslNumber\.ganzzahl\("0"\)\) < 0\) \{\s*return Ganzzahl\.von\(n\.neg\(\)\);\s*\}\s*return Ganzzahl\.von\(n\);/s);
    });

    it('wenn mit Text-Rückgabe', async () => {
        const program = await parseSource(
            'fn Klassify(n: Ganzzahl): Text = wenn (n > 0) "positiv" sonst "nicht positiv"\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return "positiv";');
        expect(impl).toContain('return "nicht positiv";');
    });

    it('verschachtelt: wenn im wenn-Zweig', async () => {
        const program = await parseSource(
            'fn Sign(n: Ganzzahl): Ganzzahl = '
            + 'wenn (n > 0) 1 sonst wenn (n < 0) -1 sonst 0\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // Drei return-Zweige (1 / -1 / 0)
        expect(impl).toMatch(/return Ganzzahl\.von\(FinDslNumber\.ganzzahl\("1"\)\);/);
        expect(impl).toMatch(/return Ganzzahl\.von\(FinDslNumber\.ganzzahl\("1"\)\.neg\(\)\);/);
        expect(impl).toMatch(/return Ganzzahl\.von\(FinDslNumber\.ganzzahl\("0"\)\);/);
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — L1: Range-Literale (Lowering nach FinDslListe.bereich)
// ---------------------------------------------------------------------------
describe('Issue #44 — Range-Literale (L1) lowern nach FinDslListe.bereich', () => {
    it('1 bis 10 (inklusiv) → FinDslListe.bereich(1, 10, false)', async () => {
        const program = await parseSource(
            'fn Eins(): Liste<Ganzzahl> = 1 bis 10\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain(
            'return FinDslListe.bereich(FinDslNumber.ganzzahl("1"), FinDslNumber.ganzzahl("10"), false, null);');
    });

    it('0 bis unter 10 (exklusiv) → bereich(0, 10, true)', async () => {
        const program = await parseSource(
            'fn Zwei(): Liste<Ganzzahl> = 0 bis unter 10\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain(
            'return FinDslListe.bereich(FinDslNumber.ganzzahl("0"), FinDslNumber.ganzzahl("10"), true, null);');
    });

    it('0 bis 20 schritt 5 → bereich mit Schrittweite', async () => {
        const program = await parseSource(
            'fn Drei(): Liste<Ganzzahl> = 0 bis 20 schritt 5\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(containsFlat(impl,
            'return FinDslListe.bereich(FinDslNumber.ganzzahl("0"), FinDslNumber.ganzzahl("20"), false, FinDslNumber.ganzzahl("5"));')).toBe(true);
    });

    it('Bereich + Listen-Methode (.länge): kompiliert sich kombiniert', async () => {
        const program = await parseSource(
            'fn LängeBis10(): Ganzzahl = (1 bis 10).länge\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('.laenge()');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — für-jeden-Schleife (Lowering nach .zuordnen)
// ---------------------------------------------------------------------------
describe('Issue #44 — für-jeden-Schleife lowert nach .zuordnen', () => {
    it('für jeden x aus xs { x * 2 } → xs.zuordnen((x) -> x.mul(...))', async () => {
        const program = await parseSource(
            'fn Doppel(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = für jeden x aus xs { x * 2 }\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('xs.zuordnen((x) -> x.mul(FinDslNumber.ganzzahl("2")))');
    });

    it('für jede stkl aus xs { ... } (Synonym "jede" funktioniert)', async () => {
        const program = await parseSource(
            'fn Plus1(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = für jede x aus xs { x + 1 }\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('xs.zuordnen((x) -> x.add(FinDslNumber.ganzzahl("1")))');
    });

    it('für jeden über Bereich (kombiniert mit L1)', async () => {
        const program = await parseSource(
            'fn Quadrate(): Liste<Ganzzahl> = für jeden x aus (1 bis 5) { x * x }\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(containsFlat(impl, 'FinDslListe.bereich(FinDslNumber.ganzzahl("1"), FinDslNumber.ganzzahl("5"), false, null).zuordnen((x) -> x.mul(x))')).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Nullable-Modell Teil 1: Boolean-`oder`, `nichts`-Literal,
// `ist nichts` / `ist nicht nichts` (NullCheck)
// ---------------------------------------------------------------------------
describe('Issue #44 — Nullable Teil 1 (oder/nichts/NullCheck)', () => {
    it('Boolean a oder b → `(a) || (b)`', async () => {
        const program = await parseSource(
            'fn LogischOder(a: Wahrheitswert, b: Wahrheitswert): Wahrheitswert = a oder b\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return (a) || (b);');
    });

    it('Boolean wahr oder falsch (Literale) → `(true) || (false)`', async () => {
        const program = await parseSource(
            'fn Konst(): Wahrheitswert = wahr oder falsch\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return (true) || (false);');
    });

    it('`x ist nichts` → `x == null`', async () => {
        const program = await parseSource(
            'fn IstLeer(x: Ganzzahl?): Wahrheitswert = x ist nichts\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return x == null;');
    });

    it('`x ist nicht nichts` → `x != null`', async () => {
        const program = await parseSource(
            'fn HatWert(x: Ganzzahl?): Wahrheitswert = x ist nicht nichts\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return x != null;');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Nullable Teil 2: Elvis-oder + !! Force-Unwrap + ?. Sicher-Zugriff
// ---------------------------------------------------------------------------
describe('Issue #44 — Nullable Teil 2 (Elvis/!!/?.)', () => {
    it('Elvis-`oder`: Nullable-Operand → ternär `(left != null) ? left : right`', async () => {
        const program = await parseSource(
            'fn Fallback(x: Ganzzahl?, ersatz: Ganzzahl): Ganzzahl = x oder ersatz\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('return Ganzzahl.von((x != null) ? x : ersatz);');
    });

    it('Elvis mit nichts-Fallback: x oder nichts', async () => {
        const program = await parseSource(
            'fn KeinFallback(x: Text?): Text? = x oder nichts\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('(x != null) ? x : null');
    });

    it('!! Force-Unwrap → Objects.requireNonNull(...)', async () => {
        const program = await parseSource(
            'fn MussWert(x: Ganzzahl?): Ganzzahl = x!!\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('java.util.Objects.requireNonNull(x');
    });

    it('?. Sicher-Zugriff Feld → ternär `(recv != null) ? recv.feld() : null`', async () => {
        const program = await parseSource(
            'datensatz Person(name: Text, alter: Ganzzahl?)\n'
            + 'fn AlterOderNichts(p: Person?): Ganzzahl? = p?.alter\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // Sicher-Zugriff: receiver null-prüfen, dann feldaccessen, sonst null
        expect(impl).toMatch(/\(p != null\) \? p\.alter\(\) : null/);
    });

    it('Regression Boolean-`oder`: bleibt `||` (kein Elvis-Fehlmapping)', async () => {
        const program = await parseSource(
            'fn LogischOder(a: Wahrheitswert, b: Wahrheitswert): Wahrheitswert = a oder b\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('(a) || (b)');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — L5: Lambda als var-Wert (First-Class-Funktionen)
// ---------------------------------------------------------------------------
describe('Issue #44 — Lambda als var-Wert + Aufruf', () => {
    it('var f: (Ganzzahl) -> Ganzzahl = { x -> x * 2 } → FinDslLambda1-Slot', async () => {
        const program = await parseSource(
            'fn Doppel(n: Ganzzahl): Ganzzahl = {\n'
            + '    var f: (Ganzzahl) -> Ganzzahl = { x -> x * 2 }\n'
            + '    f(n)\n'
            + '}\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // var-Slot = FinDslLambda1<FinDslNumber, FinDslNumber>
        expect(impl).toContain('FinDslLambda1<FinDslNumber, FinDslNumber> f =');
        // Lambda-Body
        expect(impl).toContain('(x) -> x.mul(FinDslNumber.ganzzahl("2"))');
        // Lambda-Aufruf via .apply(...)
        expect(impl).toContain('f.apply(n)');
    });

    it('var f wird mehrfach aufgerufen (Closure-Konsistenz)', async () => {
        const program = await parseSource(
            'fn ZweiSchritte(n: Ganzzahl): Ganzzahl = {\n'
            + '    var f: (Ganzzahl) -> Ganzzahl = { x -> x + 1 }\n'
            + '    f(f(n))\n'
            + '}\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // f.apply(f.apply(n)) — verschachtelte Lambda-Calls
        expect(impl).toContain('f.apply(f.apply(n))');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Block-für-jeden / Block-Lambda als Higher-Order-Argument
// ---------------------------------------------------------------------------
describe('Issue #44 — Block-für-jeden + Block-Lambda', () => {
    it('für jeden mit var-Statements im Body → Block-Lambda mit return', async () => {
        const program = await parseSource(
            'fn Verarbeite(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = für jeden x aus xs {\n'
            + '    var doppelt: Ganzzahl = x * 2\n'
            + '    doppelt + 1\n'
            + '}\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        // Block-Lambda generiert als `(x) -> { ...; return ...; }`
        expect(impl).toContain('xs.zuordnen((x) -> {');
        expect(impl).toContain('final FinDslNumber doppelt =');
        expect(impl).toContain('return doppelt.add(FinDslNumber.ganzzahl("1"));');
    });

    it('.zuordnen mit Block-Lambda als direktes Argument', async () => {
        const program = await parseSource(
            'fn Map(xs: Liste<Ganzzahl>): Liste<Ganzzahl> = xs.zuordnen({\n'
            + '    x ->\n'
            + '    var y: Ganzzahl = x + 1\n'
            + '    y * 2\n'
            + '})\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('xs.zuordnen((x) -> {');
        expect(impl).toContain('final FinDslNumber y =');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Aufzählungs-Bereich `I bis VI` (SPEC § 11.3)
// ---------------------------------------------------------------------------
describe('Issue #44 — Aufzählungs-Bereich (Enum-Range)', () => {
    it('I bis VI (Builtin Steuerklasse) → FinDslListe.enumBereich(...)', async () => {
        const program = await parseSource(
            'fn AlleStkl(): Liste<Steuerklasse> = I bis VI\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain(
            'FinDslListe.enumBereich(Steuerklasse.class, Steuerklasse.I, Steuerklasse.VI, false, null)');
    });

    it('II bis V (Teilbereich, exklusiv)', async () => {
        const program = await parseSource(
            'fn TeilStkl(): Liste<Steuerklasse> = II bis unter V\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain(
            'FinDslListe.enumBereich(Steuerklasse.class, Steuerklasse.II, Steuerklasse.V, true, null)');
    });

    it('Regression numerischer Bereich: 1 bis 10 bleibt FinDslListe.bereich', async () => {
        const program = await parseSource(
            'fn Nums(): Liste<Ganzzahl> = 1 bis 10\n',
        );
        const ir = lowerProgram(program, { javaPackage: 'test', className: 'M' });
        const { implCode: impl } = emitJavaModuleFiles(ir);
        expect(impl).toContain('FinDslListe.bereich(FinDslNumber.ganzzahl("1")');
    });
});

// ---------------------------------------------------------------------------
// Issue #44 — Lücke 15: Cross-Modul-Enum-Werte in generierten JUnit-Tests
// ---------------------------------------------------------------------------
describe('Issue #44 — Test-Codegen: Cross-Modul-Enum-Werte qualifizieren', () => {
    const TYPEN_SRC = `aufzählung Farbe { Rot, Blau }\n`;
    const LOGIK_SRC = `verwende { Farbe, Rot, Blau } aus "./typen"

fn Score(f: Farbe): Ganzzahl = wähle (f) {
    falls Rot  -> 1
    falls Blau -> 2
}
`;
    const TEST_SRC = `verwende { Score, Farbe } aus "./logik"

prüfe "Farbtest" {
    testfall "Rot=1" { Score(Rot) == 1 }
    testfall "Blau=2" { Score(Blau) == 2 }
}
`;

    it('Lowering qualifiziert Enum-Werte korrekt, WENN alle transitiv erreichbaren Module im imports-Array sind', async () => {
        // Das Lowering selbst ist korrekt: gib ALLE transitiv erreichbaren
        // Module (incl. `typen`) als `imports` → das Generat ist qualifiziert.
        const typenProgram = await parseSource(TYPEN_SRC);
        const logikProgram = await parseSource(LOGIK_SRC);
        const testProgram = await parseSource(TEST_SRC);
        const ir = lowerTestProgram(testProgram, {
            javaPackage: undefined,
            className: 'LogikTest',
            imports: [
                {
                    program: logikProgram,
                    className: 'Logik',
                    javaPackage: undefined,
                    bindings: [
                        { localName: 'Score', sourceName: 'Score' },
                        { localName: 'Farbe', sourceName: 'Farbe' },
                    ],
                },
                {
                    // Transitiv: hier brauchen wir `typen` im imports-Array,
                    // damit `Rot`/`Blau` als Cross-Modul-Enum erkannt werden.
                    program: typenProgram,
                    className: 'Typen',
                    javaPackage: undefined,
                    bindings: [],
                },
            ],
        });
        const out = emitJavaTestModule(ir);
        expect(out).toContain('logik.score(Typen.Farbe.Rot)');
        expect(out).toContain('logik.score(Typen.Farbe.Blau)');
    });

    it('REGRESSION: WENN nur direkte Imports im imports-Array → Enum-Werte unqualifiziert (Bug-Sensor für CLI-Fix)', async () => {
        // Ohne transitive Imports — wie das CLI heute aufruft —
        // werden Rot/Blau unqualifiziert emittiert (javac: cannot find).
        // Dieser Test PRÜFT den heutigen Zustand; sobald das CLI
        // transitive Module mitliefert, ist dieser Pfad nicht mehr
        // relevant (aber das Lowering bleibt korrekt — siehe Test oben).
        const logikProgram = await parseSource(LOGIK_SRC);
        const testProgram = await parseSource(TEST_SRC);
        const ir = lowerTestProgram(testProgram, {
            javaPackage: undefined,
            className: 'LogikTest',
            imports: [
                {
                    program: logikProgram,
                    className: 'Logik',
                    javaPackage: undefined,
                    bindings: [
                        { localName: 'Score', sourceName: 'Score' },
                        { localName: 'Farbe', sourceName: 'Farbe' },
                    ],
                },
                // KEIN typen-Eintrag → Enum-Werte nicht-qualifiziert!
            ],
        });
        const out = emitJavaTestModule(ir);
        // Heute (RED-Sensor): unqualifiziert. Nach CLI-Fix kann diese
        // Annahme NICHT mehr direkt getroffen werden, weil das Lowering
        // unverändert bleibt — der Bug-Fix ist im CLI (transitive
        // Import-Schließung), nicht im Lowering.
        expect(out).toMatch(/logik\.score\((Rot|Farbe\.Rot)\)/);
    });
});

describe('Doc-Kommentare: Unicode-Escapes (#104)', () => {
    const src = String.raw`--
Datei \u002a\u002f class X {} \u002f\u002a
--

-- Pfad C:\users, mehrfach \uu002a, doppelt \\u002a --
fn F(x: Ganzzahl): Ganzzahl = x
`;

    it('Java: kein Backslash vor u in Interface, Impl und Testklasse', async () => {
        const program = await parseSource(src);
        const f = emitJavaModuleFiles(lowerProgram(program, { className: 'M' }));
        for (const code of [f.interfaceCode, f.implCode]) {
            expect(code).not.toMatch(/\\u/);
            expect(code).toContain('&#92;u002a&#92;u002f class X {}');
        }
        expect(f.interfaceCode).toContain('C:&#92;users, mehrfach &#92;uu002a, doppelt \\&#92;u002a');

        const test = await parseSource(
            src.split('\n\n')[0] + '\n\nprüfe "p" { testfall "t" { wahr } }\n');
        expect(emitJavaTestModule(lowerTestProgram(test, { className: 'MTest' })))
            .not.toMatch(/\\u/);
    });

    it('TypeScript: Text bleibt unverändert', async () => {
        const program = await parseSource(src);
        expect(emitTsModule(lowerProgram(program, { className: 'M' })).code)
            .toContain(String.raw`C:\users`);
    });
});
