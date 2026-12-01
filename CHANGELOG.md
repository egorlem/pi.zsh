# Changelog

All notable changes to this package are documented here. Versions follow [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-01

### Added

- First npm release of `@egorlem/pi.zsh`: a Pi extension registering the non-interactive `zsh` tool and its permission gate.
- `pi` manifest (`pi.extensions`) so Pi finds `index.ts` without a conventional `extensions/` directory.
- `scripts/publish.zsh`: stages a clean package in `.tmp/npm/pi.zsh`, validates the manifest and tarball, then publishes.
- WTFPL Ver. III `LICENSE` text (previously an empty tracked file).

### Notes

- The package ships TypeScript sources; Pi loads them through jiti, so there is no compile step.
- `zsh`, `test/`, and `.github/` stay out of the tarball; the test suite runs from the repository.
