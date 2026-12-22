// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see ../../LICENSE) OR a commercial licence
// from devtank42 GmbH (see ../../LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

package org.findsl.intellij

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.openapi.editor.markup.HighlighterLayer
import com.intellij.openapi.editor.markup.HighlighterTargetArea
import com.intellij.openapi.editor.markup.RangeHighlighter
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorManagerListener
import com.intellij.openapi.fileEditor.TextEditor
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Key
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.psi.PsiDocumentManager
import com.intellij.util.Alarm
import com.redhat.devtools.lsp4ij.LSPFileSupport
import com.redhat.devtools.lsp4ij.LSPIJUtils
import com.redhat.devtools.lsp4ij.commands.CommandExecutor
import com.redhat.devtools.lsp4ij.commands.LSPCommandContext
import org.eclipse.lsp4j.Command
import org.eclipse.lsp4j.DocumentSymbol
import org.eclipse.lsp4j.DocumentSymbolParams
import org.eclipse.lsp4j.SymbolKind
import org.eclipse.lsp4j.TextDocumentIdentifier
import java.util.concurrent.CancellationException
import javax.swing.Icon

/**
 * Setzt pro `testfall` ein „Run"-Gutter-Icon am linken Editorrand (#255) —
 * Pendant zu den Gutter-Pfeilen des VS-Code-Test-Controllers. Ein Klick führt
 * genau diesen Testfall über `findsl.pruefe.run [uri, pruefeIndex, testfallIndex]`
 * aus (kein Server-Change; der Server unterstützt den `testfallIndex` bereits).
 *
 * Bewusst PSI-unabhängig über das `MarkupModel` statt über einen
 * `RunLineMarkerContributor`: Die `.findsl`-Dateien sind PSI-los (TextMate),
 * es gibt also kein PsiElement pro `testfall`-Zeile. Die Positionen kommen aus
 * den LSP-DocumentSymbols (`prüfe` = Namespace, `testfall` = Method-Kinder).
 *
 * Angebunden als `FileEditorManagerListener` (projectListeners) — NICHT als
 * EditorFactoryListener: letzterer ist kein Message-Bus-Topic und feuert über
 * `<applicationListeners>` nicht.
 */
class FinDslTestGutterListener : FileEditorManagerListener {

    override fun fileOpened(source: FileEditorManager, file: VirtualFile) {
        if (!file.name.endsWith(SUFFIX)) return
        for (textEditor in source.getEditors(file).filterIsInstance<TextEditor>()) {
            if (textEditor.getUserData(INSTALLED) == true) continue
            textEditor.putUserData(INSTALLED, true)
            install(source.project, file, textEditor)
        }
    }

    private fun install(project: Project, file: VirtualFile, textEditor: TextEditor) {
        val editor = textEditor.editor
        val document = editor.document
        val alarm = Alarm(Alarm.ThreadToUse.SWING_THREAD, textEditor)
        val markers = mutableListOf<RangeHighlighter>()
        val uri = LSPIJUtils.toUriAsString(file)

        fun refresh(retries: Int = MAX_RETRIES) {
            if (project.isDisposed || editor.isDisposed || !file.isValid) return
            val stamp = document.modificationStamp
            val psiFile = PsiDocumentManager.getInstance(project).getPsiFile(document) ?: return
            // LSP4IJ synchronisiert zuerst die Datei mit dem Server (didOpen).
            // Ein gestarteter Server allein kennt das Dokument noch nicht.
            LSPFileSupport.getSupport(psiFile).documentSymbolSupport
                .getDocumentSymbols(DocumentSymbolParams(TextDocumentIdentifier(uri)))
                .whenComplete { symbols, error ->
                    ApplicationManager.getApplication().invokeLater {
                        if (project.isDisposed || editor.isDisposed || !file.isValid ||
                            stamp != document.modificationStamp
                        ) return@invokeLater
                        val cancelled = error is CancellationException || error?.cause is CancellationException
                        // LSP4IJ bricht die erste Anfrage beim Öffnen gelegentlich ab, solange der
                        // Server noch startet. Ohne Wiederholung fehlen die Pfeile bis zur nächsten Änderung.
                        if ((cancelled || (error == null && symbols.isNullOrEmpty())) && retries > 0 && alarm.isEmpty) {
                            alarm.addRequest({ refresh(retries - 1) }, RETRY_DELAY_MS)
                        }
                        if (error != null) {
                            if (!cancelled) {
                                LOG.warn("DocumentSymbols für Test-Gutter fehlgeschlagen ($uri)", error)
                            }
                            return@invokeLater
                        }
                        markers.forEach { editor.markupModel.removeHighlighter(it) }
                        markers.clear()
                        for (test in testMarkers(symbols.orEmpty().map { it.documentSymbol }, document.lineCount)) {
                            markers.add(addMarker(project, editor, uri, test))
                        }
                    }
                }
        }

        document.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                alarm.cancelAllRequests()
                alarm.addRequest({ refresh() }, CHANGE_DELAY_MS)
            }
        }, textEditor)
        alarm.addRequest({ refresh() }, 0)
    }

    private fun addMarker(project: Project, editor: Editor, uri: String, test: TestMarker): RangeHighlighter {
        val document = editor.document
        return editor.markupModel.addRangeHighlighter(
            document.getLineStartOffset(test.line),
            document.getLineEndOffset(test.line),
            HighlighterLayer.ADDITIONAL_SYNTAX,
            null,
            HighlighterTargetArea.EXACT_RANGE,
        ).apply {
            gutterIconRenderer =
                TestfallGutterIconRenderer(project, uri, test.pruefeIndex, test.testfallIndex, test.label)
        }
    }

    companion object {
        private val LOG = logger<FinDslTestGutterListener>()
        private val INSTALLED = Key.create<Boolean>("findsl.testGutterInstalled")
        private const val SUFFIX = ".findsl"
        private const val MAX_RETRIES = 10
        private const val RETRY_DELAY_MS = 1000

        /** Bei 200 ms lieferte LSP4IJ nach einer Änderung meist noch die alten Symbole. */
        private const val CHANGE_DELAY_MS = 1000
    }
}

internal data class TestMarker(val line: Int, val pruefeIndex: Int, val testfallIndex: Int, val label: String)

/** Die Indizes beziehen sich auf die Reihenfolge im Server, auch bei ungültigen Zeilen. */
internal fun testMarkers(symbols: List<DocumentSymbol>, lineCount: Int): List<TestMarker> = buildList {
    symbols.filter { it.kind == SymbolKind.Namespace }.forEachIndexed { suite, block ->
        block.children.orEmpty().filter { it.kind == SymbolKind.Method }.forEachIndexed { index, test ->
            val line = test.selectionRange.start.line
            if (line in 0 until lineCount) add(TestMarker(line, suite, index, test.name))
        }
    }
}

/** „Run"-Gutter-Icon für einen einzelnen `testfall`; Klick führt ihn via LSP aus. */
private class TestfallGutterIconRenderer(
    private val project: Project,
    private val uri: String,
    private val pruefeIndex: Int,
    private val testfallIndex: Int,
    private val label: String,
) : GutterIconRenderer() {

    override fun getIcon(): Icon = AllIcons.RunConfigurations.TestState.Run

    override fun getTooltipText(): String = "Testfall „${label}“ ausführen"

    override fun isNavigateAction(): Boolean = true

    override fun getClickAction(): AnAction = object : AnAction() {
        override fun actionPerformed(e: AnActionEvent) {
            val command = Command(
                "Testfall ausführen",
                RUN_PRUEFE_COMMAND,
                listOf<Any>(uri, pruefeIndex, testfallIndex),
            )
            val context = LSPCommandContext(command, project)
            context.setPreferredLanguageServerId(SERVER_ID)
            CommandExecutor.executeCommand(context)
        }
    }

    // equals/hashCode sind Pflicht — sonst flackern/verdoppeln sich die Icons
    // bei jedem Markup-Vergleich.
    override fun equals(other: Any?): Boolean =
        other is TestfallGutterIconRenderer &&
            other.uri == uri && other.pruefeIndex == pruefeIndex && other.testfallIndex == testfallIndex

    override fun hashCode(): Int = ((uri.hashCode() * 31) + pruefeIndex) * 31 + testfallIndex

    private companion object {
        const val RUN_PRUEFE_COMMAND = "findsl.pruefe.run"
        const val SERVER_ID = "findslLanguageServer"
    }
}
