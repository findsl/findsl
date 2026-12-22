// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see ../../LICENSE) OR a commercial licence
// from devtank42 GmbH (see ../../LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

package org.findsl.intellij

import org.eclipse.lsp4j.DocumentSymbol
import org.eclipse.lsp4j.Position
import org.eclipse.lsp4j.Range
import org.eclipse.lsp4j.SymbolKind
import org.junit.Assert.assertEquals
import org.junit.Test

class FinDslTestGutterListenerTest {
    private fun symbol(kind: SymbolKind, name: String, line: Int, vararg children: DocumentSymbol) =
        DocumentSymbol(name, kind, Range(Position(line, 0), Position(line, 1)),
            Range(Position(line, 0), Position(line, 1))).apply { this.children = children.toList() }

    @Test
    fun mapsOnlyTestCasesToTheirCommandIndices() {
        val symbols = listOf(
            symbol(SymbolKind.Function, "f", 0),
            symbol(SymbolKind.Namespace, "A", 1,
                symbol(SymbolKind.Method, "eins", 2),
                symbol(SymbolKind.Method, "zwei", 3)),
            symbol(SymbolKind.Namespace, "B", 4,
                symbol(SymbolKind.Variable, "x", 5),
                symbol(SymbolKind.Method, "drei", 6)),
        )
        assertEquals(
            listOf(TestMarker(2, 0, 0, "eins"), TestMarker(3, 0, 1, "zwei"), TestMarker(6, 1, 0, "drei")),
            testMarkers(symbols, 7),
        )
    }

    @Test
    fun ignoresInvalidLinesWithoutRenumberingAndHandlesEmptyDocument() {
        val block = symbol(SymbolKind.Namespace, "A", 0,
            symbol(SymbolKind.Method, "alt", 3),
            symbol(SymbolKind.Method, "neu", 2))
        assertEquals(listOf(TestMarker(2, 0, 1, "neu")), testMarkers(listOf(block), 3))
        assertEquals(emptyList<TestMarker>(), testMarkers(emptyList(), 1))
    }
}
