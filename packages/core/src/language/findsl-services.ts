// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see LICENSE) OR a commercial licence
// from devtank42 GmbH (see LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

/**
 * Typ der FinDSL-Dienste. Nennt für FinDSL-eigene Slots nur Schnittstellen,
 * keine Klassen: die Anbieter importieren diesen Typ, ein Rückverweis auf sie
 * wäre ein Zyklus (#99).
 */

import type { LangiumDocument, MaybePromise } from 'langium';
import type { LangiumServices } from 'langium/lsp';
import type {
    CancellationToken,
    LinkedEditingRangeParams,
    LinkedEditingRanges,
    SelectionRange,
    SelectionRangeParams,
} from 'vscode-languageserver';

export interface SelectionRangeProvider {
    getSelectionRanges(
        document: LangiumDocument, params: SelectionRangeParams, cancelToken?: CancellationToken,
    ): MaybePromise<SelectionRange[]>;
}

export interface LinkedEditingRangeProvider {
    getLinkedEditingRanges(
        document: LangiumDocument, params: LinkedEditingRangeParams,
    ): MaybePromise<LinkedEditingRanges | undefined>;
}

/**
 * Langium kennt für SelectionRange (#19) und LinkedEditingRange (#21) keinen
 * Slot. Die Entry-Points verdrahten die Handler über
 * `registerSelectionRangeHandler` und `registerLinkedEditingRangeHandler`.
 */
export interface FindslAddedServices {
    lsp: {
        SelectionRangeProvider: SelectionRangeProvider;
        LinkedEditingRangeProvider: LinkedEditingRangeProvider;
    };
}

/** Standard-Langium-Dienste plus FinDSL-Erweiterungen. */
export type FindslServices = LangiumServices & FindslAddedServices;
