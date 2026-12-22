// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/**
 * Test für die Architektur-Erkennung der Release-Binaries (#81): v1.2.0
 * enthielt unter dem Namen `darwin-x64` ein ARM-Programm.
 */

import { describe, it, expect } from 'vitest';
// @ts-expect-error — reines JS-Skript ohne Typen, bewusst per relativem Pfad.
import { detectTarget } from '../../../../scripts/check-binary.mjs';

function machO(cpu: number): Buffer {
    const buf = Buffer.alloc(32);
    buf.writeUInt32LE(0xfeedfacf, 0);
    buf.writeUInt32LE(cpu, 4);
    return buf;
}

function elf(machine: number): Buffer {
    const buf = Buffer.alloc(64);
    buf.writeUInt32BE(0x7f454c46, 0);
    buf.writeUInt16LE(machine, 18);
    return buf;
}

function pe(machine: number): Buffer {
    const buf = Buffer.alloc(256);
    buf.write('MZ', 0, 'latin1');
    buf.writeUInt32LE(0x80, 0x3c);
    buf.write('PE\0\0', 0x80, 'latin1');
    buf.writeUInt16LE(machine, 0x84);
    return buf;
}

describe('detectTarget (#81 Architektur der Release-Binaries)', () => {
    it.each([
        ['darwin-x64', machO(0x01000007)],
        ['darwin-arm64', machO(0x0100000c)],
        ['linux-x64', elf(0x3e)],
        ['linux-arm64', elf(0xb7)],
        ['windows-x64', pe(0x8664)],
        ['windows-arm64', pe(0xaa64)],
    ])('erkennt %s', (target, header) => {
        expect(detectTarget(header)).toBe(target);
    });

    it('liefert undefined für unbekannte oder abgeschnittene Dateien', () => {
        expect(detectTarget(Buffer.from('#!/bin/sh\n'))).toBeUndefined();
        expect(detectTarget(Buffer.alloc(0))).toBeUndefined();
        expect(detectTarget(machO(0x7))).toBeUndefined();
        expect(detectTarget(pe(0x8664).subarray(0, 0x82))).toBeUndefined();
    });
});
