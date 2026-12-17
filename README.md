# Smart Sign

A small Mac app for signing PDFs. Place your signature and initials, fill in saved details like your name and the date, add text and check marks, then save a signed copy. Fill in this document finds the blanks that ask for your details, using Apple Intelligence on the Mac when it's available.

Documents, your signature and your details stay on your Mac. The only network request Smart Sign makes is its update check against this repo's releases.

## Install

```sh
curl -fsSL https://github.com/gab-cat/smart-sign/releases/latest/download/install.sh | sh
```

This puts Smart Sign in Applications and opens it. You can also download `SmartSign.dmg` from the [latest release](https://github.com/gab-cat/smart-sign/releases/latest) and drag the app to Applications. Smart Sign isn't notarized by Apple, so the first time you open a copy from the DMG, macOS blocks it. Open System Settings, go to Privacy & Security, and click Open Anyway.

## Updates

Smart Sign checks for a new release when it opens and every 6 hours. It downloads the new version in the background and checks its signature against the key built into the app. The update installs when you quit, or right away when you click Restart to update. Turn this off with Smart Sign → Update Automatically.

## Release a version

```sh
git tag v1.0.1
git push origin v1.0.1
```

The Release workflow builds a universal app (Apple silicon and Intel) and signs the update with the `SIGN_UPDATE_PRIVATE_KEY` secret. It then publishes `SmartSign.zip`, `SmartSign.dmg`, `install.sh` and `latest.json` as a GitHub release. A tag with a hyphen, such as `v1.1.0-beta.1`, becomes a pre-release, and the updater skips it.

The public half of the signing key is in `source/update-public-key.txt`. If the private key changes, installed copies reject new updates, and you have to reinstall them once with the command above.

## Build locally

```sh
./source/build.sh
```

This needs the Xcode command line tools and builds `Smart Sign.app` in the repo folder. Local builds don't check for updates unless you set `UPDATE_REPO`.

## Credits

The page uses [pdf.js](https://github.com/mozilla/pdf.js) 3.11 (Apache 2.0) to show PDFs and [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17 (MIT) to write them. Both are bundled in `source/vendor`.
