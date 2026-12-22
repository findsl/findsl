// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Prüft die nativen Release-Binaries (CLI + LSP) vor dem Hochladen (#81):
 *
 *   1. Dateikopf: Betriebssystem und Architektur müssen zum Ziel passen. Node
 *      SEA kopiert das Node des Build-Rechners, ein falscher Runner ergibt
 *      also ein lauffähiges Binary mit falschem Namen.
 *   2. Start: die CLI meldet die erwartete Version, der Sprachserver
 *      beantwortet `initialize`.
 *
 * Aufruf: node scripts/check-binary.mjs <ziel> <version>
 *         z. B. node scripts/check-binary.mjs darwin-x64 1.2.0
 */

import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const MACHO_CPU = { 0x01000007: 'x64', 0x0100000c: 'arm64' };
const ELF_MACHINE = { 0x3e: 'x64', 0xb7: 'arm64' };
const PE_MACHINE = { 0x8664: 'x64', 0xaa64: 'arm64' };

/** Liest Plattform und Architektur aus dem Dateikopf, z. B. `darwin-x64`. */
export function detectTarget(buf) {
    let os;
    let arch;
    if (buf.length >= 8 && buf.readUInt32LE(0) === 0xfeedfacf) {
        os = 'darwin';
        arch = MACHO_CPU[buf.readUInt32LE(4)];
    } else if (buf.length >= 20 && buf.readUInt32BE(0) === 0x7f454c46) {
        os = 'linux';
        arch = ELF_MACHINE[buf.readUInt16LE(18)];
    } else if (buf.length >= 64 && buf.toString('latin1', 0, 2) === 'MZ') {
        const pe = buf.readUInt32LE(0x3c);
        if (buf.length >= pe + 6 && buf.toString('latin1', pe, pe + 4) === 'PE\0\0') {
            os = 'windows';
            arch = PE_MACHINE[buf.readUInt16LE(pe + 4)];
        }
    }
    return os && arch ? `${os}-${arch}` : undefined;
}

/** Liest den Dateikopf; 4 KiB decken auch den PE-Header des Node-Binaries ab. */
function readHeader(file) {
    const fd = fs.openSync(file, 'r');
    try {
        const buf = Buffer.alloc(4096);
        return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0));
    } finally {
        fs.closeSync(fd);
    }
}

/** Startet den Sprachserver und wartet auf die Antwort auf `initialize`. */
function checkServerStarts(exe) {
    return new Promise((resolve, reject) => {
        const child = spawn(exe, ['--stdio'], { stdio: ['pipe', 'pipe', 'inherit'] });
        let out = '';
        const finish = (error) => {
            clearTimeout(timer);
            child.removeAllListeners();
            child.kill();
            if (error) reject(error); else resolve();
        };
        const timer = setTimeout(
            () => finish(new Error('keine Antwort auf initialize nach 60 s')), 60_000);
        child.on('error', finish);
        child.on('exit', (code, signal) =>
            finish(new Error(`vorzeitig beendet (Code ${code}, Signal ${signal})`)));
        child.stdin.on('error', () => { /* `exit` meldet die Ursache */ });
        child.stdout.on('data', (chunk) => {
            out += chunk;
            if (out.includes('"capabilities"')) finish();
        });
        const body = JSON.stringify({
            jsonrpc: '2.0', id: 1, method: 'initialize',
            params: { processId: process.pid, rootUri: null, capabilities: {} },
        });
        child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    });
}

async function main() {
    const [target, version] = process.argv.slice(2);
    if (!target || !version) {
        console.error('Usage: node scripts/check-binary.mjs <ziel> <version>');
        process.exit(2);
    }
    const ext = target.startsWith('windows-') ? '.exe' : '';
    const cli = path.resolve(`packages/cli/dist/findsl${ext}`);
    const lsp = path.resolve(`packages/lsp/dist/findsl-lsp${ext}`);

    for (const file of [cli, lsp]) {
        const actual = detectTarget(readHeader(file));
        if (actual !== target) {
            throw new Error(`${file}: erwartet ${target}, gefunden ${actual ?? 'unbekanntes Format'}`);
        }
    }

    const reported = execFileSync(cli, ['--version'], { encoding: 'utf8' }).trim();
    if (reported !== version) {
        throw new Error(`${cli}: erwartet Version ${version}, gemeldet ${reported}`);
    }
    await checkServerStarts(lsp);
    console.log(`[check-binary] CLI und LSP sind ${target}, v${version}, und starten.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    try {
        await main();
    } catch (error) {
        console.error(`✗ ${error.message}`);
        process.exit(1);
    }
}
