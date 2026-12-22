// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/** Ausführende Seite eines `PruefeJob` (läuft im Kindprozess, #89). */

import { EmptyFileSystem, URI } from 'langium';
import { withTimeLimit } from '../interpret/interpreter.js';
import { runSinglePruefe, type PruefeReport } from '../interpret/pruefe.js';
import type { PruefeJob } from '../interpret/pruefe-job.js';
import { createFindslServices } from '../language/findsl-module.js';
import type { Program } from '../language/generated/ast.js';

export async function executePruefeJob(job: PruefeJob): Promise<PruefeReport> {
    const { shared } = createFindslServices(EmptyFileSystem, 'production');
    const documents = job.documents.map((d) =>
        shared.workspace.LangiumDocumentFactory.fromString<Program>(d.text, URI.parse(d.uri)));
    await shared.workspace.DocumentBuilder.build(documents, { validation: false });
    const programs = documents.map((d) => d.parseResult.value);
    return withTimeLimit(job.timeoutMs, () => runSinglePruefe(
        programs, programs[programs.length - 1], job.pruefeIndex, job.testfallIndex));
}
