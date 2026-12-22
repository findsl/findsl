// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

import { defineConfig } from 'vitest/config';

/**
 * Tests gegen echte Programme: die Erweiterung in VS Code, der Web-Editor in
 * Chromium (#100). Getrennt von `npm test`, weil sie beide herunterladen bzw.
 * voraussetzen. Vorher bauen: `npm run build && npm run build:editors && npm run bundle`.
 */
export default defineConfig({
    test: {
        include: ['{packages,apps}/*/test/e2e/*.e2e.ts'],
        testTimeout: 180_000,
        hookTimeout: 180_000,
    },
});
