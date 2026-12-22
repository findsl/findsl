// Copyright (C) 2026 devtank42 GmbH
// Licensed under the EUPL-1.2 (see ../../LICENSE) OR a commercial licence
// from devtank42 GmbH (see ../../LICENSE-COMMERCIAL.md).
// SPDX-License-Identifier: EUPL-1.2

package org.findsl.intellij

import com.intellij.execution.ExecutionException
import com.intellij.execution.RunManager
import com.intellij.execution.WorkingDirectoryNotFoundException
import com.intellij.execution.executors.DefaultRunExecutor
import com.intellij.execution.runners.ExecutionEnvironmentBuilder
import com.intellij.execution.runners.ProgramRunner
import com.intellij.openapi.Disposable
import com.intellij.openapi.util.SystemInfo
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit

class FinDslTestRunnerTest : BasePlatformTestCase() {
    fun testRunUsesAsynchronousRunnerInsteadOfDefaultRunner() {
        val factory = FinDslTestRunConfigurationType().configurationFactories.single()
        val config = factory.createTemplateConfiguration(project)
        val runner = ProgramRunner.getRunner(DefaultRunExecutor.EXECUTOR_ID, config)
        assertTrue("FinDSL benötigt die CLI-Vorbereitung im Hintergrund", runner is FinDslTestRunner)
        assertFalse(runner!!.canRun("Debug", config))
    }

    /** Bricht jemand vor der Testkonsole ab, darf kein Prozess übrig bleiben (#87). */
    fun testDiscardStopsProcessWithoutConsole() {
        if (SystemInfo.isWindows) return // Shell-Skript als Ersatz für die CLI
        val state = stateWithCli("#!/bin/sh\nexec sleep 60\n")
        state.prepareCli()
        val process = state.launch().process
        assertTrue(process.isAlive)
        state.discard()
        assertTrue("Prozess läuft weiter", process.waitFor(10, TimeUnit.SECONDS))
    }

    fun testLaunchFailureNamesCli() {
        if (SystemInfo.isWindows) return
        val state = stateWithCli("#!/gibt/es/nicht\n")
        state.prepareCli()
        // Nicht assertThrows: UsefulTestCase hat eine eigene Fassung ohne Rückgabewert.
        val error = try {
            state.launch()
            null
        } catch (e: ExecutionException) {
            e
        }
        assertNotNull("Start ohne Fehler", error)
        assertTrue(error!!.message, error.message!!.startsWith("FinDSL-CLI konnte nicht gestartet werden"))
        assertFalse(error.message, error.cause is WorkingDirectoryNotFoundException)
    }

    private fun stateWithCli(script: String): FinDslTestCommandLineState {
        // Das Light-Projekt liegt nur im Speicher; der Prozess braucht ein echtes
        // Arbeitsverzeichnis, sonst scheitert jeder Start schon daran.
        Files.createDirectories(Path.of(project.basePath!!))
        val cli = Files.createTempFile("findsl-cli", ".sh")
        Files.writeString(cli, script)
        cli.toFile().setExecutable(true)
        val previous = System.setProperty("findsl.cli.path", cli.toString())
        disposeOnTearDown(Disposable {
            if (previous == null) System.clearProperty("findsl.cli.path")
            else System.setProperty("findsl.cli.path", previous)
            Files.deleteIfExists(cli)
        })
        val factory = FinDslTestRunConfigurationType().configurationFactories.single()
        val settings = RunManager.getInstance(project).createConfiguration("Test", factory)
        (settings.configuration as FinDslTestRunConfiguration).target = "x.findsl"
        val environment = ExecutionEnvironmentBuilder
            .create(DefaultRunExecutor.getRunExecutorInstance(), settings)
            .build()
        return environment.state as FinDslTestCommandLineState
    }
}
