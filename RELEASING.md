# Releasing

Push an annotated `v*` tag and CI builds, signs, notarizes, checks and publishes
both platforms. The one-time setup below has to be done first; the workflow
stops within seconds and names what is missing if it has not been.

## One-time setup

### Apple signing

Six repository secrets. The names are the ones Tauri reads, apart from the last,
which CI writes to a temporary file for it.

| secret | what it is |
| --- | --- |
| `APPLE_CERTIFICATE` | the Developer ID certificate and its key, as a base64 `.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | the password chosen when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | the full certificate name, `Developer ID Application: NAME (AUH83H2T7V)` |
| `APPLE_API_ISSUER` | App Store Connect issuer ID (a UUID) |
| `APPLE_API_KEY` | App Store Connect key ID (about 10 characters) |
| `APPLE_API_PRIVATE_KEY` | the contents of the `AuthKey_….p8` file |

**1. Export the certificate.** In Keychain Access, open **login > My
Certificates** and find **Developer ID Application**. Right-click it, choose
**Export**, pick the `.p12` format, save it as `~/Desktop/cachereaper.p12` and
give it a new password. Export only that one certificate.

**2. Create the API key.** In App Store Connect, open **Users and Access >
Integrations > App Store Connect API > Team Keys**. Add a key with the
**Developer** role. Copy the issuer ID and the key ID, and download the `.p8`.
Apple lets you download it only once.

**3. Set the secrets.** Run these from the repository. The ones without a pipe
ask for the value, so it stays out of your shell history.

```bash
base64 -i ~/Desktop/cachereaper.p12 | gh secret set APPLE_CERTIFICATE
gh secret set APPLE_CERTIFICATE_PASSWORD
security find-identity -v -p codesigning \
  | sed -nE 's/^.*"(Developer ID Application: .*)"$/\1/p' \
  | gh secret set APPLE_SIGNING_IDENTITY
gh secret set APPLE_API_ISSUER
gh secret set APPLE_API_KEY
gh secret set APPLE_API_PRIVATE_KEY < ~/Downloads/AuthKey_KEYID.p8
gh secret list
```

**4. Clean up.** Move the `.p12`, its password and the `.p8` into a password
manager and remove the copies on disk. Never put them in the repository.

### Signed builds on your own Mac

Only needed for `gui/release.sh --signed`. Create an app-specific password at
[account.apple.com](https://account.apple.com), then store it once. notarytool
asks for the password without showing it:

```bash
xcrun notarytool store-credentials "cachereaper-notary" \
  --apple-id "YOUR_APPLE_ID" --team-id "AUH83H2T7V"
```

### The updater key

Separate from Apple signing. Updates are signed with minisign. The app carries
the public half (`plugins.updater.pubkey` in `tauri.conf.json`) and refuses
anything that does not match it. This secret is already set:

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/cachereaper.key
```

The key has an empty password, so `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` does not
need to be set.

**Keep `~/.tauri/cachereaper.key`.** It is not in the repository and cannot be
recovered. Without it no installed copy can be updated again, and everyone would
have to reinstall by hand. To make a new pair, if it ever comes to that:

```bash
cargo tauri signer generate -w ~/.tauri/cachereaper.key
```

Then put the contents of `~/.tauri/cachereaper.key.pub` into `tauri.conf.json`
and the private half into the secret.

## Making a release

1. Bump the version in all five places. CI does not check them against the tag.
   * `cachereaper.py`: `VERSION`
   * `pyproject.toml`: `version`
   * `gui/src-tauri/tauri.conf.json`: `version`. The updater compares against
     this one, so an app that was not bumped never sees the release.
   * `gui/src-tauri/Cargo.toml` and `gui/core/Cargo.toml`: `version`
2. Update `RELEASE_NOTES.md`. It becomes the tag message, which is what the app
   shows when it offers the update.
3. Merge to `main` and wait for the tests to pass.
4. Try the build without publishing, and open the `.dmg` it produces:

   ```bash
   gh workflow run release.yml --ref main
   gh run watch
   gh run download --name bundles-macOS --dir /tmp/cachereaper-build
   ```

5. Tag that commit and push the tag:

   ```bash
   git tag -a --cleanup=verbatim v3.0.0 -F RELEASE_NOTES.md
   git push origin v3.0.0
   ```

6. When the release is up, check it the way a user gets it:

   ```bash
   DEST="$(mktemp -d)" bash install.sh v3.0.0
   ```

The tag has to be annotated; the publish job rejects a lightweight one, and one
that does not point at the commit it built.

A manual run with none of the Apple secrets set builds an ad-hoc macOS app. With
only some of them set it fails, as a tag does.

If notarization is rejected, the job prints Apple's log. The first submission
from a new account can take much longer than the usual few minutes; run the job
again if it times out.

## What CI does to the macOS build

1. Tauri signs the app with the hardened runtime, notarizes it and staples the
   ticket. `APPLE_SIGNING_IDENTITY` replaces the `"-"` in `tauri.conf.json`,
   which stays there so that building from source needs no certificate.
2. Tauri builds and signs the `.dmg`, then packs the stapled app into the update
   payload and signs that with the updater key.
3. `gui/release.sh --notarize` notarizes and staples the `.dmg`.
4. `gui/release.sh --verify` checks the app, the `.dmg`, the app inside it and
   the app inside the update payload: `codesign --verify --deep --strict`,
   `stapler validate`, Gatekeeper's verdict, and the hardened runtime on both
   architectures.
5. `gui/release.sh --verify-update` checks the update payload against the public
   key compiled into the app.

Nothing is published if any of these fail.

| asset | for |
| --- | --- |
| `cachereaper-macos-universal.dmg` | a person downloading it |
| `cachereaper-windows-x64-setup.exe`, `.msi` | the same, on Windows. Not code signed |
| `cachereaper-macos-universal.app.tar.gz` | the macOS update payload |
| `latest.json` | what installed copies read to find an update |

These names never change: the landing page, `install.sh` and the updater all
link to them. The publish job fails rather than publish a `latest.json` that is
missing a platform.

Updater artifacts are switched on by a `--config` flag in CI rather than in
`tauri.conf.json`, so building from source never asks for a private key.

## Folder permissions after 3.0

macOS remembers folder access (Desktop, Documents, Downloads, Full Disk Access)
against the app's code identity. Before 3.0 the app was signed ad-hoc, so every
build was a new identity and every update asked again. 3.0 moves to the
Developer ID, which is one more change of identity: **people upgrading from 2.x
may be asked again, once.** From then on the identity stays the same as long as
the bundle identifier and the team do, so do not change either.

If a Mac used for testing shows access as granted but the app cannot read the
folder, reset the old entry with
`tccutil reset All io.github.samreshan.cachereaper`.

## Older installs

Only 1.5.0 and later can update themselves. 1.4.0 and earlier have to be
replaced by hand once.
