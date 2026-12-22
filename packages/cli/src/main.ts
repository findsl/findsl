#!/usr/bin/env node

// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * FinDSL CLI — Einstieg. Die Befehle liegen in `commands/`.
 *
 * Die Version steht hier, weil das gebündelte Binary keine package.json lesen
 * kann; `scripts/sync-version.mjs` hält sie aktuell.
 */

import { main } from './program.js';

const VERSION = '1.3.0';

void main(process.argv, VERSION);
