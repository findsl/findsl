// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see ../../LICENSE) OR a commercial licence
// from devtank42 GmbH (see ../../LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

package org.findsl.intellij

import com.intellij.execution.executors.DefaultRunExecutor
import com.intellij.execution.runners.ProgramRunner
import com.intellij.testFramework.fixtures.BasePlatformTestCase

class FinDslTestRunnerTest : BasePlatformTestCase() {
    fun testRunUsesAsynchronousRunnerInsteadOfDefaultRunner() {
        val factory = FinDslTestRunConfigurationType().configurationFactories.single()
        val config = factory.createTemplateConfiguration(project)
        val runner = ProgramRunner.getRunner(DefaultRunExecutor.EXECUTOR_ID, config)
        assertTrue("FinDSL benötigt die CLI-Vorbereitung im Hintergrund", runner is FinDslTestRunner)
        assertFalse(runner!!.canRun("Debug", config))
    }
}
