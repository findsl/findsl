// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Läuft im Extension-Host von VS Code. Die Erweiterung selbst ist aus dem
 * `.vsix` installiert; dieses leere Host-Paket bringt nur den Test mit.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const vscode = require('vscode');

async function until(description, check, timeoutMs = 45_000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
        const value = await check();
        if (value) return value;
        if (Date.now() > end) throw new Error(`Zeitüberschreitung: ${description}`);
        await new Promise((r) => setTimeout(r, 200));
    }
}

exports.run = async () => {
    const extension = vscode.extensions.getExtension('devtank42.findsl');
    assert.ok(extension, 'Erweiterung ist nicht installiert');
    assert.ok(!extension.extensionPath.includes(path.join('apps', 'vscode')),
        'Erweiterung stammt nicht aus dem .vsix');

    const folder = vscode.workspace.workspaceFolders[0].uri;
    const open = async (name) => {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, name));
        await vscode.window.showTextDocument(doc);
        assert.equal(doc.languageId, 'findsl');
        return doc.uri;
    };
    const errors = (uri) => vscode.languages.getDiagnostics(uri)
        .filter((d) => d.severity === vscode.DiagnosticSeverity.Error);

    // Diagnosen des Sprachservers
    const broken = await open('fehler.findsl');
    const [typeError] = await until('Diagnose für fehler.findsl',
        () => errors(broken).length > 0 && errors(broken));
    assert.equal(typeError.range.start.line, 0);

    // Testlauf über das Kommando hinter „Testfälle ausführen"
    const tests = await open('rechnen.test.findsl');
    const lenses = await until('CodeLens', async () => {
        const found = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', tests, 10);
        return found?.length > 0 && found;
    });
    assert.deepEqual(errors(tests), []);
    const { command, arguments: args } = lenses[0].command;
    await vscode.commands.executeCommand(command, ...args);
    const [failure] = await until('Ergebnis des Testlaufs',
        () => errors(tests).length > 0 && errors(tests));
    assert.equal(errors(tests).length, 1, 'nur der falsche Testfall ist markiert');
    assert.equal(failure.range.start.line, 4);
};
