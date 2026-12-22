// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Dienste für einen Sprachserver: die Sprachdienste plus die Kommandos, die
 * Interpreter und Doku-Generator brauchen. Getrennt von `language/`, damit
 * Sprachkern und Doku-Generator nicht gegenseitig voneinander abhängen (#99).
 */

import type { DefaultSharedModuleContext } from 'langium/lsp';
import { createFindslServices } from '../language/findsl-module.js';
import { FindslExecuteCommandHandler } from './findsl-commands.js';

export function createFindslServerServices(
    context: DefaultSharedModuleContext,
): ReturnType<typeof createFindslServices> {
    return createFindslServices(context, undefined, {
        lsp: { ExecuteCommandHandler: (services) => new FindslExecuteCommandHandler(services) },
    });
}
