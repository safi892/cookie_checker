# Releasing the Desktop App

GitHub Actions builds the desktop application for Windows, macOS, and Linux.

Normal code pushes run CI checks, but they do **not** create a GitHub release. A desktop release is created only by either a version tag or a manual workflow run.

## Option 1: Release from a version tag

This is the recommended release process.

### 1. Make sure the code is pushed

```bash
git checkout main
git pull origin main
git push origin main
```

### 2. Create and push a version tag

Use a tag beginning with `v`:

```bash
git tag v1.0.1
git push origin v1.0.1
```

The `Release Desktop App` workflow starts automatically when GitHub receives the tag.

### 3. Monitor the build

1. Open the repository on GitHub.
2. Go to **Actions**.
3. Select **Release Desktop App**.
4. Open the workflow run for your tag.

The workflow first runs tests and type checking, then builds the desktop packages.

### 4. Download the installers

When the workflow finishes, open the repository's **Releases** page. The release will contain the generated installers:

- **Windows**: `.exe` NSIS installer and/or `.msi`
- **macOS**: `.dmg`
- **Linux**: `.deb` and other configured Linux bundles

Windows builds include the bundled Node runtime and Chromium resources used by the desktop application.

## Option 2: Run a release manually

Use this when you want to build a release without creating and pushing a tag locally.

1. Open the repository on GitHub.
2. Go to **Actions**.
3. Select **Release Desktop App**.
4. Click **Run workflow**.
5. Enter a version such as `v1.0.1`.
6. Choose whether the release should be a draft or prerelease.
7. Click **Run workflow**.

The workflow builds Windows, macOS, and Linux packages. The Windows installer is attached to the GitHub release together with the other desktop artifacts.

## Versioning rules

Use a new version tag for every release:

```text
v1.0.0
v1.0.1
v1.1.0
```

Do not reuse an existing tag. If a release already exists for a tag, create a new version instead.

## Draft and prerelease builds

- **Draft**: the release is created privately for review until published manually.
- **Prerelease**: the release is marked as an early or testing version.
- **Neither selected**: the release is published normally.

## Required repository permissions

The workflow requires the GitHub Actions setting:

**Repository Settings → Actions → General → Workflow permissions → Read and write permissions**

The workflow also declares `contents: write` permission so it can create releases and upload installer artifacts.

## Troubleshooting

### The workflow does not start after pushing a tag

Confirm that the tag starts with `v` and was pushed to GitHub:

```bash
git tag --list
git ls-remote --tags origin
```

If necessary:

```bash
git push origin v1.0.1
```

### The build fails before packaging

Open the failed workflow run and check the **Test & Type Check** job first. Releases intentionally do not package the app when tests, type checking, or the build fail.

### Windows installer is missing

Open the Windows build job logs and check the steps named:

- `Package Node runtime for Desktop`
- `Package Built-in Chromium for Windows Desktop`
- `Verify Windows desktop resources`
- `Build & bundle Tauri Desktop App`

The Windows installer is normally written under:

```text
src-tauri/target/release/bundle/nsis/
```

### SmartScreen or Gatekeeper warnings

Unsigned desktop installers can show operating-system warnings:

- Windows may show **More info → Run anyway**.
- macOS may require right-clicking the app and choosing **Open**.

For public distribution, configure code signing separately for Windows and macOS.
