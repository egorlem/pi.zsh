# AGENTS.md — zsh extension

## What this is

A Pi extension with one tool, `zsh`. It runs zsh code natively and
non-interactively for zsh-specific tasks. It does not replace `bash`; it
complements it.

The main purpose is to remove the bash layer, extra quoting, and semantic loss
when running `.zsh` files, themes, prompt code, hooks, and completion files.

It ships as the npm package `@egorlem/pi.zsh` (`pi.extensions` in
`package.json`, current release `0.1.0`) and can also be loaded from its path.

The `zpty` and `zsh_completion` tools were removed from the active extension.
Their code remains in git history (`08276f1`) but is not loaded.

## Getting started

1. Read `.tmp/TODO.md` if it exists locally (`.tmp/` is not part of git).
2. Look at `index.ts`, `lib/`, and `tools/zsh.ts`.
3. Do not change the `zsh-completion` skill without an explicit request. It is
   not part of this package: the source lives in
   `../agent-skills/skills/zsh-completion`, and `pi.suit` bundles it as a
   dependency.
4. Do not add external dependencies: everything uses Node builtins and
   host-provided `typebox`.
5. Public docs are English; Russian drafts stay in `.tmp/`.

## Hard rules

- **Bash is the default.** Use `zsh` only for zsh-only syntax, `.zsh` files, and zsh-heavy tasks.
- **Do not run zsh through `bash -c`.** Use a direct `spawn` with argv.
- **Inherit the host env**, like bash. `ZDOTDIR` and `TMPDIR` are temporary; `HOME` is the host home; `HISTFILE=/dev/null`.
- **Drop host `FPATH` only in `isolated` mode.** There the shell gets the system `fpath` and a script that needs more must set it itself. `interactive` keeps the user's `FPATH` on purpose — that is what the mode is for.
- **Startup is a user choice, not a tool parameter.** `zshStartup: "interactive"` (default) keeps the user's `ZDOTDIR`/`FPATH` and runs with `-i`, so `.zshenv`, `.zshrc`, `fpath`, aliases, and functions are the user's; `"isolated"` is the opt-in clean shell — temporary `ZDOTDIR`, host `FPATH` dropped, no user startup files. Never let the model pick a mode per call.
- **Do not pass `-f`/`-d`.** That disables the system `zshenv`.
- **Do not build a persistent shell.** Every call is a new process.
- **Use `spawn`, not `pi.exec`.** It gives control over env, closed stdin, process-group kill, and head/tail output.
- **`truncated` is not an error.** `isError` is set only for a non-zero exit code or `killed`.
- **Label errors with a section:** `[input]`, `[cwd]`, `[home]`, `[zdotdir]`, `[env]`, `[file]`, `[zsh]`, `[zshPath]`.
- **Do not add PTY or completion tools without an explicit request.** Stabilize `zsh` first.
- **Publish only through `scripts/publish.zsh`.** The repository `package.json` stays `private: true`; the script stages a distributable copy.

## Structure

```text
pi.zsh/
├── index.ts            # registers zsh, the gate, and /zsh
├── lib/
│   ├── env.ts          # host env, startup modes, temp ZDOTDIR/TMPDIR, profiles
│   ├── exec.ts         # spawn, timeout, kill, head+tail, output limit
│   ├── paths.ts        # path validation and error messages
│   ├── permissions.ts  # permission gate for dangerous zsh commands
│   ├── settings.ts     # reads zshPath from settings
│   ├── settings-write.ts # patches settings.json for extension keys
│   └── tool-env.ts     # shared cwd/env resolution
├── tools/zsh.ts        # non-interactive zsh tool
├── commands/zsh-settings.ts # /zsh: turns the permission gate on or off
├── scripts/publish.zsh # stages .tmp/npm/pi.zsh, validates, publishes
├── test/env.test.ts    # env.ts tests, Node built-in test runner
├── test/permissions.test.ts # dialog preview tests
├── test/settings-write.test.ts # settings.json patch tests
├── package.json        # manifest: files, pi.extensions, peerDependencies
├── README.md           # user-facing docs, English
├── CHANGELOG.md        # release notes, shown by Pi after an update
├── LICENSE             # WTFPL Ver. III
├── .github/workflows/test.yml
├── .gitignore          # local .tmp/
├── .tmp/               # build output and Russian drafts, not committed
└── AGENTS.md
```

## `zsh` contract

- `script` XOR `file`;
- `args`, `cwd`, `timeoutMs`, `profile`, `env`, `home`, `zdotdir`, `path`;
- stdin is closed;
- default timeout is 30 s; output limit is 128 KiB per stream;
- `startup`: `interactive` (default) or `isolated`, from the `zshStartup` setting; `interactive` adds `-i`;
- `plain` profile: `TERM=dumb`, `NO_COLOR=1`, `LC_ALL=C`, `COLUMNS=200`;
- `tty` profile: `TERM=xterm-256color`, `COLORTERM=truecolor`, `COLUMNS=80`, no `NO_COLOR`;
- `$0=zsh` in script mode, `$0=` the file path in file mode;
- temporary directories are removed in `finally`.

## Permission

- `zsh` is annotated with `readOnlyHint: false`, `destructiveHint: true`, and `openWorldHint: true`;
- `lib/permissions.ts` listens for `tool_call` events for `zsh`;
- it checks `script`, `file` (up to 128 KiB), and `args`;
- dangerous patterns include `rm` with `-r`/`-f`, `sudo`/`doas`, `mkfs`, `dd ... of=`, `chmod`/`chown ... 777`, `shutdown`/`reboot`/`poweroff`/`halt`, `systemctl start|stop|restart|...`, and writes to `/dev/sd*`;
- on a match, it calls `ctx.ui.confirm` in the TUI with the source, the line number, ±2 lines of context, and the pattern that fired (lines clipped to 200 chars), and blocks execution in non-UI modes;
- it is off by default, following Pi's full-access stance, and the extension setting `"zshPermissionGate": true` turns it on;
- this is not a sandbox: filesystem, network, and process permissions remain those of Pi.

## `/zsh` command

- `commands/zsh-settings.ts` registers `/zsh`: `on`, `off`, `show`, or a settings list with two rows (`Permission gate`, `Startup`, both showing the defaults above), built on `SettingsList` from `@earendil-works/pi-tui` (Enter/Space cycles, Escape closes), the same widget Pi's `/settings` uses, framed with `DynamicBorder` above and below (the border colour is passed explicitly because jiti gives the module its own theme copy);
- it writes `<agent-dir>/settings.json` through `lib/settings-write.ts` (temp file + rename, other keys preserved); project settings are never touched;
- Pi has no setter for extension keys, so the JSON is written directly; a running session keeps settings in memory and `/reload` re-reads them, which the notification says;
- without a UI and without an explicit `on`/`off` it only reports the state.

## Testing

Automated tests use the Node built-in test runner and native TypeScript stripping:

```bash
cd ~/oss/ai-sources/pi.zsh
npm test
npm run test:coverage
```

`test/env.test.ts` covers profiles, host env inheritance, `FPATH` handling per mode, `HOME`/`PATH`/`SHELL` fallbacks, custom `home`/`zdotdir`, cleanup, and error paths. `test/permissions.test.ts` covers the dialog preview: the matched line instead of the file head, the context window, clipped long lines, clean inputs, and which segment matched. `test/settings.test.ts` covers `zshPath`/`zshStartup` parsing, including the rejection of an unknown mode. `test/settings-write.test.ts` covers the settings patch: missing and empty files, preserved keys, invalid JSON, and no temp file left behind. `commands/zsh-settings.ts` has no tests of its own: the handler needs a Pi host, so it is exercised by running `/zsh` in a scratch agent directory. `lib/exec.ts` and `tools/zsh.ts` have no tests yet. CI runs `npm test` on push and pull request.

## Publishing

```bash
cd ~/oss/ai-sources/pi.zsh
./scripts/publish.zsh --no-publish      # stage + validate the tarball
./scripts/publish.zsh --no-publish --smoke
./scripts/publish.zsh --dry-run         # npm publish --dry-run
./scripts/publish.zsh                   # publish to npm
```

- There is no compile step: Pi loads TypeScript through jiti, so the build only stages files in `.tmp/npm/pi.zsh`.
- The staged `package.json` drops `private` and `scripts`; everything else is copied from the repository manifest, so `files`, `pi.extensions`, and `peerDependencies` are authored in one place.
- `test/`, `.github/`, `AGENTS.md`, and `scripts/` never enter the tarball; the script fails if any of them appear.
- Host-provided packages (`@earendil-works/*`, `typebox`) stay in `peerDependencies` with `"*"`, never in `dependencies`.
- `--no-publish` is the normal check; publishing, tagging, and version bumps stay with the maintainer.

## Smoke tests

From the repository, one file:

```bash
cd ~/oss/ai-sources/pi.zsh
pi -p --no-session --no-extensions -e ./index.ts --tools zsh \
  'Use the zsh tool with script exactly: print -r -- smoke-ok
Report stdout and exit code.'
```

As an installed package, from any directory:

```bash
cd /tmp
pi -p --no-session --tools zsh \
  'Use the zsh tool with script exactly: print -r -- settings-ok
Report stdout and exit code.'
```

From the registry, without touching settings:

```bash
cd /tmp
pi -p --no-session -e npm:@egorlem/pi.zsh --tools zsh \
  'Use the zsh tool with script exactly: print -r -- npm-ok
Report stdout and exit code.'
```

Environment and temp cleanup:

```bash
pi -p --no-session --tools zsh \
  'Use the zsh tool with script exactly: print -r -- "HOME=$HOME ZDOTDIR=$ZDOTDIR"
Report stdout exactly.'
find /tmp -maxdepth 1 -name 'pi-zsh-*' | wc -l   # 0
```

Expected in the default `interactive` mode: `HOME` is the real home directory, `ZDOTDIR` is the user's own (often unset, so empty here), the shell is interactive with the user's `fpath`, and no temp root survives the call. In `isolated`: `ZDOTDIR` is `/tmp/pi-zsh-.../zdotdir` and `fpath` is the system one.

Do not run the `-e npm:` smoke test while the same package is also installed
from a path: Pi reports `Tool "zsh" conflicts` because two sources provide the
same tool. Use one source at a time.

## Not done yet

- Supported platforms are undocumented: the README names macOS and Linux
  implicitly through the zsh path search and says nothing about Windows. Check
  `lib/exec.ts` (`spawn` options, `detached`, process-group kill) before
  writing anything.
- The zsh floor is documented as 5.0.8 but was never exercised; the host here
  runs 5.9. One smoke run on 5.0.8 would settle it.
- Custom rendering.
- macOS tests, and tests for `lib/exec.ts` and `tools/zsh.ts`.
- Full output on truncation (currently head+tail only).

## Do not

- Do not use `zsh` for ordinary shell commands.
- Do not add `envMode` until explicitly requested.
- Do not inherit host `FPATH` in `isolated` mode; `interactive` keeps it deliberately.
- Do not build a sandbox.
- Do not change the `zsh-completion` skill without a request.
- Do not bring back `zpty`/`zsh_completion` without a separate decision.
