# Changelog

All notable changes to this package are documented here. Versions follow [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-02

### Added

- `/zsh` command: turns the permission gate on or off (`/zsh on|off|show`, or an
  interactive prompt). The choice is written to `<agent-dir>/settings.json`;
  `/reload` applies it, because a running session keeps settings in memory.
- `lib/settings-write.ts`: reads and patches `settings.json` for extension keys
  Pi has no setter for — other keys and formatting are preserved, the write goes
  through a temp file and a rename.
- `test/settings-write.test.ts`: missing and empty files, preserved keys,
  invalid JSON, and no temp file left behind.

## [0.1.2] - 2026-12-02

### Fixed

- The permission dialog showed the first 1200 characters of the inspected text,
  so for a file call it printed the file header instead of the offending line.
  It now names the source (`script`, `args`, or the file path), gives the line
  number, and shows two lines of context with the match marked; lines are
  clipped to 200 characters. The non-UI block reason carries the same location.

### Added

- `test/permissions.test.ts`: the dialog preview (matched line, context window,
  clipped long lines, clean inputs, which segment matched).

## [0.1.1] - 2026-12-01

### Fixed

- README no longer claims that `bash -c 'zsh -c "..."'` reads your `.zshrc`. A
  non-interactive `zsh -c` reads `.zshenv`; `.zshrc` is read only by an
  interactive shell. The isolation itself is unchanged: a temporary `ZDOTDIR`
  keeps all user startup files out of the run, while the system `/etc/zshenv`
  is still read.

## [0.1.0] - 2026-12-01

### Added

- First npm release of `@egorlem/pi.zsh`: a Pi extension registering the non-interactive `zsh` tool and its permission gate.
- `pi` manifest (`pi.extensions`) so Pi finds `index.ts` without a conventional `extensions/` directory.
- `scripts/publish.zsh`: stages a clean package in `.tmp/npm/pi.zsh`, validates the manifest and tarball, then publishes.
- WTFPL Ver. III `LICENSE` text (previously an empty tracked file).

### Documentation

- README rewritten in English for the npm listing: install from npm, from git, and for a single run; enabling the tool inside Pi; usage with `script`/`file`, `args`, and `cwd`; extension settings; environment, zsh lookup, and the permission gate; result and `details` with a screenshot; diagnostics for every error label; limitations. Colophon added.

### Notes

- The package ships TypeScript sources; Pi loads them through jiti, so there is no compile step.
- `zsh`, `test/`, and `.github/` stay out of the tarball; the test suite runs from the repository.
