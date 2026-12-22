// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Öffentliche API von `@findsl/core`. Nur was hier exportiert ist, fällt
 * unter SemVer. Die Unterpfade `@findsl/core/<ordner>/<datei>.js` sind intern.
 */

export {
    loadProject,
    ProjectError,
    type ProblemCode,
    type FileCheck,
    type GenerateOptions,
    type LoadOptions,
    type Project,
    type ProjectDiagnostic,
} from './project/project.js';
export type { PruefeReport, TestfallReport, TestfallStatus } from './interpret/pruefe.js';
export type { CodegenProblem, GeneratedCode, GeneratedFile, TargetLanguage } from './codegen/index.js';
