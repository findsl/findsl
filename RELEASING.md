# Release-Prozess

> **Lockstep-Modell:** ein Git-Tag löst die Veröffentlichung **aller**
> Artefakte mit derselben Version aus.
>
> 👉 **Du willst nur wissen, welche Schritte du tippen musst?** Der
> action-orientierte Schritt-für-Schritt-Leitfaden steht in
> [docs/release-ablauf.md](docs/release-ablauf.md). Dieses Dokument hier ist
> die ausführliche Referenz (Artefakte, Secret-Quellen, Embedding-Interna).

## Veröffentlichte Artefakte

| Artefakt | Kanal | Koordinate |
|---|---|---|
| `@findsl/core` | npm | `npm install @findsl/core` |
| `@findsl/cli` | npm | `npm install -g @findsl/cli` |
| `@findsl/lsp` | npm | `npm install @findsl/lsp` |
| `@findsl/web` | npm | `npm install @findsl/web` (Browser-Bundle: LSP-Worker + check/generate) |
| `@findsl/editor` | npm | `npm install @findsl/editor` (einbettbarer Monaco-Editor) |
| `@findsl/editor-react` | npm | `npm install @findsl/editor-react` (React-Komponente um `@findsl/editor`) |
| VS Code Extension | GitHub Releases | `findsl-<v>.vsix`, Kennung `devtank42.findsl` |
| IntelliJ-Plugin | GitHub Releases | `findsl-intellij-<v>.zip`, Plugin-ID `org.findsl` |
| Native Binaries | GitHub Releases | `findsl-<v>-{darwin,linux,windows}-{x64,arm64}.{tar.gz,zip}` |

> **Keine Marketplaces:** Die Editor-Plugins werden weder im VS Code Marketplace
> noch im JetBrains Marketplace veröffentlicht, sondern nur als Download am
> GitHub-Release angeboten. `release.yml` kann beides noch, überspringt es aber
> ohne die Secrets `VSCE_PAT` und `JETBRAINS_PUBLISH_TOKEN`. Beide nicht
> anlegen. Mit `OVSX_PAT` lädt der Workflow das `.vsix` außerdem zu Open VSX hoch.

> **Hinweis Java-Runtime:** Die Java-Runtime ist **kein** separates Maven-
> Central-Artefakt mehr. Das CLI bündelt die Runtime-Quellen intern und
> emittiert sie bei jedem `findsl codegen --lang java` ins Ausgabeverzeichnis
> (`<out>/org/findsl/runtime/*.java`). Generat-Nutzer bekommen damit ein
> autonomes Java-Projekt ohne externe Dependency. Lockstep zwischen CLI-
> Version und ausgelieferter Runtime ist automatisch.

## Vorbereitung — einmalig pro Konto/Secret

Die folgenden GitHub-Repo-Secrets müssen unter
`Settings → Secrets and variables → Actions` hinterlegt sein:

| Secret | Quelle |
|---|---|
| `OVSX_PAT` | `open-vsx.org/user-settings/tokens` (optional) |
| `GPG_PRIVATE_KEY` | `gpg --armor --export-secret-keys <key-id>` (vollständiger ASCII-Block) |
| `GPG_PASSPHRASE` | Passphrase des GPG-Keys |
| `JETBRAINS_CERTIFICATE_CHAIN`, `JETBRAINS_PRIVATE_KEY`, `JETBRAINS_PRIVATE_KEY_PASSWORD` | Zertifikat für die Plugin-Signierung (optional) |

### npm: Trusted Publishing statt Token

npm nimmt die Pakete ohne Token an, weil jedes Paket den Workflow als Trusted
Publisher kennt (seit 1.3.0). Ein neues Paket braucht den Eintrag einmalig, nach
seiner ersten Veröffentlichung von Hand:

```bash
npx --yes npm@11.21.3 trust github @findsl/<paket> --file release.yml \
  --repo findsl/findsl --env release --allow-publish
```

Workflow-Datei und Umgebung müssen genau so heißen wie in `release.yml`. Ein
Eintrag ohne Veröffentlichung verfällt nach zwei Tagen. Das Secret `NPM_TOKEN`
wird nicht mehr gebraucht.

### Freigabe vor der Veröffentlichung (empfohlen)

Der Job `npm` veröffentlicht als erster und läuft bei einem echten Release in
der GitHub-Umgebung `release`. Unter `Settings → Environments → release` lässt
sich einstellen:

- **Required reviewers:** Das Release wartet nach allen Prüfungen und Builds auf
  eine Freigabe. Alle weiteren Veröffentlichungen folgen erst danach.
- **Deployment branches and tags:** nur Tags `v*`.

Ohne Einstellungen läuft das Release ohne Halt durch. Ein Dry-Run nutzt die
Umgebung nicht.

### Einmalige Konto-Aufgaben

1. **GPG-Key** erzeugen (für Linux-Tarball + SHA256SUMS-Signatur):
   ```bash
   gpg --full-generate-key   # RSA 4096, ohne Ablauf für CI
   gpg --send-keys --keyserver keys.openpgp.org <key-id>
   ```
2. **npm-Org `findsl`** anlegen, 2FA aktivieren, Automation-Token erstellen.
3. **Open VSX Account** auf `open-vsx.org` registrieren (GitHub-OAuth, optional).

## Routine — Release veröffentlichen

### 1. Version setzen

```bash
# Patch-Release
node scripts/sync-version.mjs --set 0.1.1

# Minor-Release
node scripts/sync-version.mjs --set 0.2.0

# Pre-Release (kennzeichnet GH-Release als „prerelease")
node scripts/sync-version.mjs --set 1.0.0-rc.1
```

Das Skript schreibt die Version in `VERSION` und propagiert sie in alle
`package.json`. `runtimes/java/build.gradle.kts` liest dieselbe Datei
direkt — keine zweite Quelle.

**Pre-Releases** (Version mit Bindestrich, z. B. `1.0.0-rc.1`) werden vom
`prepare`-Job automatisch erkannt und abweichend verteilt:

- **npm:** dist-tag `next` statt `latest` (`npm install @findsl/cli@next`).
- **vsix:** Open VSX wird **übersprungen**, weil es keine
  SemVer-Pre-Releases akzeptiert. Das `.vsix` hängt aber am
  GitHub-Release und ist manuell installierbar.
- **GitHub-Release:** als „prerelease" markiert (nicht „latest").
- **Binaries:** unverändert.

### 2. Verifizieren

```bash
npm run version:check      # alle Versionen synchron?
npm run all                # langium:generate + build (inkl. embed-runtime) + bundle + test
( cd runtimes/java && ./gradlew check )   # Codegen-Gate + Runtime-Tests
```

### 3. Committen + Taggen + Pushen

```bash
git add VERSION packages/ apps/
git commit -m "release: v0.1.1"
git tag v0.1.1
git push origin main
git push origin v0.1.1
```

Der Tag-Push triggert `.github/workflows/release.yml`. Der `prepare`-Job
verweigert den Lauf, wenn Tag-Version ≠ `VERSION`-Datei oder der Commit nicht
auf `main` liegt — dann erst die Stände in Sync bringen, neuen Tag setzen.

### 4. Beobachten

`Actions → Release → <commit>`. Der Workflow prüft und baut erst alles und
veröffentlicht danach:

1. `prepare`: Tag-Version, `VERSION`-Datei und Lage des Commits auf `main`.
2. `verify` (derselbe Prüfweg wie die CI auf `main`, inkl. Java-Gate und
   IntelliJ-Plugin), `vsix`, `binaries` und `intellij`.
3. `npm`: veröffentlicht die sechs Pakete.
4. `release`: GitHub-Release mit allen Artefakten.
5. `publish-vscode`, `publish-intellij` und `website-dispatch`.

**Scheitert Schritt 1 oder 2**, ist nichts veröffentlicht. Ursache auf `main`
beheben, Tag löschen (`git push origin :v0.1.1`) und auf dem neuen Commit
erneut setzen. Die Version bleibt gleich. Meldet der macOS-ARM-Job „not acquired
by Runner", fehlte GitHub nur ein freier Runner: „Re-run failed jobs" genügt.

**Scheitert Schritt 3 bis 5** an einem Konto, Token oder Netzfehler: Ursache
beheben und in GitHub „Re-run failed jobs" wählen. Schon veröffentlichte
npm-Pakete überspringt der Lauf. Ist dagegen eine Codeänderung nötig, eine
**neue Patch-Version** taggen, denn npm-Versionen lassen sich nicht
überschreiben.

## Dry-Run — Build-Pipeline ohne Veröffentlichung testen

```
Actions → Release → Run workflow → dry_run: true
```

Durchläuft dieselben Prüfungen und Builds wie ein Release, lädt die Artefakte
als Workflow-Artefakte hoch, **veröffentlicht aber nichts**. Nutzt **keine** Secrets — geeignet, um die Pipeline ohne
Konten zu validieren.

## Lizenzdateien in den Artefakten

`scripts/license-files.mjs` legt `LICENSE`, `LICENSE-COMMERCIAL.md` und `NOTICE`
in jedes npm-Paket (`prepack`), das `.vsix`, das Plugin und die Archive. Dazu
kommt `THIRD-PARTY-NOTICES.txt` mit den Lizenztexten aller Pakete, die esbuild
einbettet, bei den nativen Binaries auch mit der Lizenz von Node.js. Fehlt eine
Datei oder ein Lizenztext, bricht das Release vor der Veröffentlichung ab.
Nichts davon wird eingecheckt.

## Node-Version

CI und Release lesen die Version aus `.node-version`; sie steckt auch in den
nativen Binaries. Die Mindestversion für die npm-Pakete steht in `engines`. Sie
folgt Langium und wird im CI-Job `node-minimum` getestet.

## Java-Runtime-Embedding — wie es funktioniert

Statt eines Maven-Central-Artefakts wird die Runtime ins CLI eingebettet:

1. **Build-Zeit:** `scripts/embed-runtime-java.mjs` liest
   `runtimes/java/src/main/java/org/findsl/runtime/*.java` und schreibt sie
   als String-Konstanten in
   `packages/core/src/codegen/emit-java/runtime-files.generated.ts`.
2. **Bundle-Zeit:** esbuild zieht die Konstanten ins CLI-Bundle
   (`packages/cli/dist/findsl.cjs`) und damit ins Native-Binary.
3. **Lauf-Zeit:** Bei `findsl codegen --lang java -o <dir>` werden die
   Dateien nach `<dir>/org/findsl/runtime/*.java` ausgeschrieben. Idempotent:
   wiederholter Lauf überschreibt.

**Eigenschaften:**
- Lockstep gratis — CLI-Version und Runtime-Version sind per Definition gleich.
- Air-gapped tauglich — Endnutzer brauchen weder Maven Central noch Internet.
- Auditierbar — Steuerberater\:innen können den Runtime-Code mitprüfen, er liegt
  neben dem Generat im selben Projekt.

**Bekannte Einschränkungen:**
- Package-Name `org.findsl.runtime` ist fest verdrahtet (keine Umbenennung).
- Bei mehreren FinDSL-Generaten ins selbe Projekt wird die Runtime mehrfach
  geschrieben — durch das identische Verzeichnis aber dedupliziert (kein
  Compile-Konflikt).

## Bekannte Einschränkungen (allgemein)

- **macOS- und Windows-Binaries sind unsigniert.** Endnutzer sehen
  Gatekeeper- (macOS) bzw. SmartScreen-Warnungen (Windows). Workaround in
  [docs/install.md](docs/install.md) dokumentiert.
- **Node SEA kann nicht cross-kompilieren.** Jedes Binary entsteht auf
  seinem nativen CI-Runner. Linux-ARM64 ist noch nicht abgedeckt.
