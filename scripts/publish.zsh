#!/usr/bin/env zsh
# Build @egorlem/pi.zsh into a clean publishable package and publish it to npm.
#
# Usage:
#   scripts/publish.zsh [options]
#
# The package is not compiled: Pi loads TypeScript through jiti, so the build is
# a staging step. The script:
#   1. copies the runtime files into .tmp/npm/pi.zsh (recreated on every run);
#   2. rewrites package.json for distribution (drops `private` and `scripts`,
#      keeps `files`, `pi`, and `peerDependencies` as authored in the repo);
#   3. validates the manifest and the tarball produced by `npm pack --dry-run`;
#   4. optionally smoke-loads the staged package with Pi;
#   5. publishes with npm (or stops after the build).
#
# The repository package.json stays `private: true` on purpose: `npm publish`
# from the project root must fail, and only this script publishes.
#
# Options:
#   --tag <tag>       dist-tag (default: latest)
#   --access <level>  public | restricted (default: public)
#   --no-publish      build and validate only, do not publish
#   --dry-run         npm publish --dry-run: no upload, no auth required
#   --force           publish even if the version already exists in the registry
#   --smoke           load the staged package with `pi -e` and call the zsh tool
#   -h, --help        this help
#
# Exit codes:
#   0  success
#   2  usage or validation error
#   3  npm failed
#
# Requires zsh, node, npm; --smoke also requires pi on PATH. The script does not
# commit, tag, or change the version; the release process owns that.

emulate -L zsh
setopt pipe_fail

typeset -g SCRIPT_NAME=${0:t}
typeset -g PROJECT_ROOT=${0:A:h:h}

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

typeset -g PACKAGE_NAME=''
typeset -g VERSION=''
typeset -g TAG=latest
typeset -g ACCESS=public
typeset -gi DO_PUBLISH=1
typeset -gi DRY_RUN=0
typeset -gi FORCE=0
typeset -gi DO_SMOKE=0
typeset -g OUT_DIR=''
typeset -g PACK_JSON=''

# Runtime files that must end up in the tarball.
typeset -ga RUNTIME_FILES=(
  package.json
  index.ts
  lib/env.ts
  lib/exec.ts
  lib/paths.ts
  lib/permissions.ts
  lib/settings.ts
  lib/tool-env.ts
  tools/zsh.ts
  commands/zsh-settings.ts
  README.md
  CHANGELOG.md
  LICENSE
)

# Sources copied into the staging directory. `test/`, `.github/`, `AGENTS.md`,
# and `scripts/` are deliberately absent: they are repository-only.
typeset -ga COPY_ENTRIES=(
  package.json
  index.ts
  lib
  tools
  commands
  README.md
  CHANGELOG.md
  LICENSE
)

__usage() {
  print -r -- "usage: $SCRIPT_NAME [--tag <tag>] [--access public|restricted]"
  print -r -- "       [--no-publish] [--dry-run] [--force] [--smoke]"
}

__die() {
  print -u2 "FAIL: $*"
  return 2
}

__parse_args() {
  while (( $# )); do
    case $1 in
      --tag)        (( $# >= 2 )) || { __usage >&2; return 2 }; TAG=$2; shift 2 ;;
      --access)     (( $# >= 2 )) || { __usage >&2; return 2 }; ACCESS=$2; shift 2 ;;
      --no-publish) DO_PUBLISH=0; shift ;;
      --dry-run)    DRY_RUN=1; shift ;;
      --force)      FORCE=1; shift ;;
      --smoke)      DO_SMOKE=1; shift ;;
      -h|--help)    __usage; return 76 ;;
      *)
        print -u2 "unknown option: $1"
        __usage >&2
        return 2
        ;;
    esac
  done
  case $ACCESS in
    public|restricted) ;;
    *) print -u2 "invalid --access: $ACCESS (public|restricted)"; return 2 ;;
  esac
  return 0
}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

__pkg_get() {
  # __pkg_get <dotted path> — value from the staged package.json as plain text;
  # arrays are printed one element per line, missing values print nothing.
  local expr=$1
  PKG_PATH=$OUT_DIR/package.json PKG_EXPR=$expr node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const pkg = JSON.parse(readFileSync(process.env.PKG_PATH, "utf8"));
    const value = process.env.PKG_EXPR.split(".")
      .reduce((node, key) => (node === undefined || node === null ? undefined : node[key]), pkg);
    if (value === undefined || value === null) process.exit(0);
    process.stdout.write(Array.isArray(value) ? value.join("\n") : String(value));
  '
}

__pkg_keys() {
  # __pkg_keys <dotted path> — object keys of the staged package.json, one per
  # line; nothing when the path is missing or not an object.
  local expr=$1
  PKG_PATH=$OUT_DIR/package.json PKG_EXPR=$expr node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const pkg = JSON.parse(readFileSync(process.env.PKG_PATH, "utf8"));
    const value = process.env.PKG_EXPR.split(".")
      .reduce((node, key) => (node === undefined || node === null ? undefined : node[key]), pkg);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      process.stdout.write(Object.keys(value).join("\n"));
    }
  '
}

__is_semver() {
  [[ $1 =~ '^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$' ]]
}

# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------

__build() {
  local out_dir=$PROJECT_ROOT/.tmp/npm/pi.zsh entry

  if [[ ! -f $PROJECT_ROOT/index.ts ]]; then
    __die "missing index.ts in $PROJECT_ROOT"
    return 2
  fi
  if [[ $out_dir != "$PROJECT_ROOT/.tmp/npm/"* ]]; then
    __die "refusing to clean unexpected build dir: $out_dir"
    return 2
  fi

  rm -rf -- "$out_dir"
  mkdir -p -- "$out_dir"

  print -r -- "==> staging ${out_dir#$PROJECT_ROOT/}"
  for entry in $COPY_ENTRIES; do
    if [[ ! -e $PROJECT_ROOT/$entry ]]; then
      __die "missing source: $entry"
      return 2
    fi
    cp -R -- "$PROJECT_ROOT/$entry" "$out_dir/$entry"
  done

  # Nothing generated or platform-specific belongs in the tarball.
  find "$out_dir" -name '.DS_Store' -type f -delete
  find "$out_dir" -name '._*' -type f -delete

  __rewrite_manifest || return $?
  OUT_DIR=$out_dir
}

__rewrite_manifest() {
  local manifest=$PROJECT_ROOT/.tmp/npm/pi.zsh/package.json
  MANIFEST=$manifest node --input-type=module -e '
    import { readFile, writeFile } from "node:fs/promises";
    const path = process.env.MANIFEST;
    const pkg = JSON.parse(await readFile(path, "utf8"));
    // `private` blocks publishing; `scripts` describes the repository suite,
    // whose files are not shipped. Both are removed for distribution only.
    delete pkg.private;
    delete pkg.scripts;
    await writeFile(path, JSON.stringify(pkg, null, 2) + "\n");
  ' || {
    __die "cannot rewrite package.json for distribution"
    return 2
  }
}

# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

__validate_manifest() {
  local value entry file missing=0
  local -a files peers

  PACKAGE_NAME=$(__pkg_get name) || { __die "cannot read name"; return 2 }
  VERSION=$(__pkg_get version) || { __die "cannot read version"; return 2 }

  [[ -n $PACKAGE_NAME ]] || { __die "package.json has no name"; return 2 }
  [[ $PACKAGE_NAME == @*/* ]] || {
    __die "name must be scoped for npm: $PACKAGE_NAME"
    return 2
  }
  [[ -n $VERSION ]] || { __die "package.json has no version"; return 2 }
  __is_semver "$VERSION" || { __die "invalid semver: $VERSION"; return 2 }
  if [[ $VERSION == 0.0.0 ]]; then
    print -u2 "FAIL: version is still 0.0.0; bump it before publishing"
    return 2
  fi

  [[ -n $(__pkg_get description) ]] || {
    __die "package.json has no description; npm requires it for a useful listing"
    return 2
  }
  [[ -n $(__pkg_get license) ]] || print -u2 "warn: package.json has no license field"
  if [[ ! -s $OUT_DIR/LICENSE ]]; then
    __die "LICENSE is missing or empty"
    return 2
  fi
  if [[ $(__pkg_get private) == true ]]; then
    __die "staged package.json is still private"
    return 2
  fi

  files=("${(@f)$(__pkg_get files)}")
  [[ -n ${files[1]:-} ]] || { __die "package.json has no files field"; return 2 }
  for entry in $files; do
    [[ -n $entry ]] || continue
    if [[ ! -e $OUT_DIR/${entry%/} ]]; then
      print -u2 "FAIL: files entry does not exist: $entry"
      missing=1
    fi
  done

  local -a declared=("${(@f)$(__pkg_get pi.extensions)}")
  [[ -n ${declared[1]:-} ]] || { __die "pi.extensions is empty"; return 2 }
  for entry in $declared; do
    [[ -n $entry ]] || continue
    if [[ ! -f $OUT_DIR/${entry#./} ]]; then
      print -u2 "FAIL: pi.extensions path does not exist: $entry"
      missing=1
    fi
  done

  # Host-provided packages belong in peerDependencies, never in dependencies.
  peers=("${(@f)$(__pkg_keys peerDependencies)}")
  for entry in $peers; do
    [[ -n $entry ]] || continue
    case $entry in
      @earendil-works/pi-coding-agent|@earendil-works/pi-ai|@earendil-works/pi-agent-core|\
      @earendil-works/pi-tui|typebox) ;;
      *) print -u2 "warn: unexpected peerDependency: $entry" ;;
    esac
  done
  for entry in $peers; do
    [[ -n $entry ]] || continue
    if [[ $(__pkg_get "peerDependencies.$entry") != '*' ]]; then
      print -u2 "warn: peerDependency $entry should be pinned to '*'"
    fi
  done
  for entry in "${(@f)$(__pkg_keys dependencies)}"; do
    [[ -n $entry ]] && print -u2 "warn: runtime dependency $entry; Pi installs it, but host packages must be peers"
  done

  (( missing )) && return 2
  return 0
}

__validate_tarball() {
  local json=$OUT_DIR/../.pack.json
  print -r -- "==> npm pack --dry-run"
  if ! ( cd "$OUT_DIR" && npm pack --dry-run --json ) >"$json"; then
    __die "npm pack --dry-run failed"
    return 3
  fi

  PACK_JSON=$json REQUIRED=${(j:,:)RUNTIME_FILES} node --input-type=module -e '
    import { readFileSync } from "node:fs";
    // npm 12 prints an object keyed by package name; older versions print an array.
    const report = JSON.parse(readFileSync(process.env.PACK_JSON, "utf8"));
    const packed = Array.isArray(report) ? report[0] : Object.values(report)[0];
    const paths = packed.files.map((file) => file.path).sort();
    const missing = process.env.REQUIRED.split(",").filter((p) => !paths.includes(p));
    const unexpected = paths.filter((p) =>
      /^(test|\.github|scripts)\//.test(p) ||
      p === "AGENTS.md" || p === ".gitignore" || p.endsWith(".tgz"));

    for (const path of paths) process.stdout.write(`    ${path}\n`);
    process.stdout.write(`    ${paths.length} files, ${packed.size} bytes packed\n`);

    for (const path of missing) process.stderr.write(`FAIL: missing from tarball: ${path}\n`);
    for (const path of unexpected) process.stderr.write(`FAIL: unexpected in tarball: ${path}\n`);
    if (missing.length || unexpected.length) process.exit(1);
  ' || {
    __die "tarball contents do not match the package"
    return 2
  }
  return 0
}

__smoke() {
  if ! command -v pi >/dev/null 2>&1; then
    __die "--smoke requires pi on PATH"
    return 2
  fi
  print -r -- "==> smoke: pi -e ${OUT_DIR#$PROJECT_ROOT/} --tools zsh"
  if ! pi -p --no-session --no-extensions -e "$OUT_DIR" --tools zsh \
      'Use the zsh tool with script exactly: print -r -- pack-ok
Report stdout and exit code.'; then
    __die "smoke test failed: the staged package does not load or the tool does not run"
    return 2
  fi
  return 0
}

# ---------------------------------------------------------------------------
# Publishing
# ---------------------------------------------------------------------------

__validate_registry() {
  local exists
  exists=$(npm view "$PACKAGE_NAME@$VERSION" version 2>/dev/null || true)
  if [[ -n $exists ]]; then
    if (( FORCE )); then
      print -r -- "warn: $PACKAGE_NAME@$VERSION already exists, continuing (--force)"
      return 0
    fi
    __die "$PACKAGE_NAME@$VERSION is already published; bump the version or pass --force"
    return 2
  fi
  return 0
}

__check_auth() {
  if npm whoami >/dev/null 2>&1; then
    return 0
  fi
  if (( DRY_RUN )); then
    print -r -- "warn: not logged in to npm; --dry-run does not upload"
    return 0
  fi
  __die "not logged in to npm; run: npm login"
  return 2
}

__publish() {
  if (( ! DO_PUBLISH )); then
    print -r -- "ok: built $PACKAGE_NAME@$VERSION (publish skipped)"
    return 0
  fi

  __validate_registry || return $?
  __check_auth || return $?

  local -a args=(publish --access "$ACCESS" --tag "$TAG")
  (( DRY_RUN )) && args+=(--dry-run)

  print -r -- "==> npm ${args[*]}"
  if ! ( cd "$OUT_DIR" && npm "${args[@]}" ); then
    __die "npm publish failed"
    return 3
  fi

  if (( DRY_RUN )); then
    print -r -- "ok: dry-run for $PACKAGE_NAME@$VERSION"
  else
    print -r -- "ok: published $PACKAGE_NAME@$VERSION (tag $TAG)"
  fi
  return 0
}

# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

__main() {
  local rc
  __parse_args "$@"
  rc=$?
  (( rc == 76 )) && return 0
  (( rc == 0 )) || return 2

  if ! command -v npm >/dev/null 2>&1 || ! command -v node >/dev/null 2>&1; then
    __die "npm and node are required"
    return 2
  fi

  __build          || return $?
  __validate_manifest || return $?
  __validate_tarball   || return $?
  (( DO_SMOKE )) && { __smoke || return $? }
  __publish        || return $?
}

__main "$@"
