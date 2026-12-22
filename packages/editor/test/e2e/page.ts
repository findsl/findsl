// Copyright (C) 2026 devtank42 GmbH
// SPDX-License-Identifier: EUPL-1.2

/** Testseite: stellt dem Playwright-Test die Editor-API unter `window` bereit. */

import { mountFindslEditor } from '@findsl/editor';

Object.assign(window, { mountFindslEditor });
