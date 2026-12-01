# AGENTS.md — zsh extension

## Что это

Pi extension с тулами `zsh` и `zpty` — нативный исполнитель zsh-кода для zsh-специфичных задач. `zsh` — неинтерактивный запуск, `zpty` — интерактивный zpty-harness. Не заменяет `bash`, а дополняет его.

Основная задача: убрать bash-слой, кавычки и потерю семантики при запуске zsh-кода, `.zsh`-скриптов, veil-модулей, тем, prompt’ов, hooks и completion-тестов.

## С чего начать

1. Прочитай `TODO.md` рядом.
2. Посмотри `index.ts`, `lib/`, `tools/zsh.ts`, `tools/zpty.ts`.
3. Не меняй `gwz-zsh-completions` skill без явной просьбы.
4. Не добавляй внешние зависимости без необходимости. Сейчас всё на Node builtins и host-provided `typebox`.

## Жёсткие правила

- **Bash — дефолт.** `zsh` — только для zsh-only синтаксиса, `.zsh`-файлов и zsh-heavy задач.
- **Не запускать zsh через `bash -c`.** Только прямой `spawn` с argv.
- **Host env наследуется**, как у bash. `ZDOTDIR` и `TMPDIR` временные; `HOME` — host; `HISTFILE=/dev/null`.
- **Не читать пользовательский `.zshrc`.** `ZDOTDIR` временный; системный `/etc/zshenv` остаётся.
- **Не передавать `-f`/`-d` по умолчанию.** Это убивает системный `zshenv`.
- **Не делать persistent shell.** Каждый вызов — новый процесс; `cd`, переменные, функции и алиасы не сохраняются.
- **`spawn`, а не `pi.exec`.** Нужен контроль над env, закрытый stdin, kill process group, head+tail.
- **`truncated` — не ошибка.** `isError` только на ненулевой exit code и `killed`.
- **Ошибки маркировать секцией:** `[input]`, `[cwd]`, `[home]`, `[zdotdir]`, `[env]`, `[file]`, `[zsh]`.
- **Не добавлять `node-pty` по умолчанию.** Сейчас `zpty` использует только `zsh/zpty`; fallback `python3`/`script` ещё не сделан.

## Структура

```text
~/oss/pi.zsh/
├── index.ts          # точка входа: только регистрация тулов
├── lib/
│   ├── env.ts        # host env + temp ZDOTDIR/TMPDIR, профили plain/tty
│   ├── exec.ts       # spawn, timeout, kill, head+tail, лимит вывода
│   ├── paths.ts      # проверка/резолв путей и сообщения об ошибках
│   ├── settings.ts   # чтение zshPath из settings
│   └── tool-env.ts   # общий резолв cwd/env для тулов
├── tools/zsh.ts      # неинтерактивный zsh
├── tools/zpty.ts     # интерактивный zsh через zpty
├── TODO.md
├── TODO-SKILL.md
└── AGENTS.md
```

Будущие тулы добавлять в `tools/` и регистрировать в `index.ts`.

## Контракт `zsh`

- `script` XOR `file`;
- `args`, `cwd`, `timeoutMs`, `profile`, `env`, `home`, `zdotdir`, `path`;
- stdin закрыт;
- timeout по умолчанию 30 с; лимит 128 КиБ на поток;
- профиль `plain`: `TERM=dumb`, `NO_COLOR=1`, `COLUMNS=200`;
- профиль `tty`: `TERM=xterm-256color`, `COLORTERM=truecolor`, `COLUMNS=80`, без `NO_COLOR`;
- `$0=zsh` в script-режиме, `$0=file` в file-режиме;
- временные каталоги удаляются в `finally`.

## Как тестировать

Быстрый тест с явным `-e`:

```bash
cd ~/oss/pi.zsh
pi -p --no-session --no-extensions -e ./index.ts --tools zsh \
  'Use the zsh tool with script exactly: print -r -- smoke-ok
Report stdout and exit code.'
```

Тест загрузки через `settings.extensions`:

```bash
cd /tmp
pi -p --no-session --tools zsh \
  'Use the zsh tool with script exactly: print -r -- auto-discovery-ok
Report stdout and exit code.'
```

Env:

```bash
pi -p --no-session --tools zsh \
  'Use the zsh tool with script exactly: print -r -- "HOME=$HOME ZDOTDIR=$ZDOTDIR"
Report stdout exactly.'
```

Ожидаемо: `HOME` — реальный домашний каталог, `ZDOTDIR` — `/tmp/pi-zsh-.../zdotdir`, `FPATH` — только системный.

Прямые тесты модулей:

```bash
cd ~/oss/pi.zsh
node --experimental-strip-types --input-type=module -e '
import { createEnvContext } from "./lib/env.ts";
import { runZsh } from "./lib/exec.ts";
const e = await createEnvContext({ profile: "plain" });
const r = await runZsh(["-c", "print -r -- ok", "zsh"], { cwd: process.cwd(), env: e.env, timeoutMs: 5000 });
console.log(r);
await e.cleanup();
'
```

Проверка утечек temp:

```bash
find /tmp -maxdepth 1 \( -name 'pi-zsh-*' -o -name 'pi-zpty-*' \) | wc -l   # 0
```

PTY smoke:

```bash
pi -p --no-session --tools zpty \
  'Call zpty with steps exactly: [{"send":"print -r -- STEP-OK","expect":"STEP-OK"}]
Report ptyBackend, probe, step status, and exit code.'
```

## Что ещё не сделано

- PTY-бэкенды `python3`/`script` и деградация без PTY.
- `zpty`: fixture `.zshrc` через `zsh -d -i`.
- `zsh_completion`.
- Кастомный рендер.
- Permission-интеграция.
- macOS-тесты.
- Полный вывод при truncation (сейчас head+tail).

## Что не делать

- Не тащить `zsh` в обычные shell-команды.
- Не добавлять отдельный `envMode`, пока об этом не попросят: host env — текущий дефолт.
- Не наследовать `FPATH`: он удаляется из env. Скрипт должен сам выставлять `fpath`, если нужны completion-каталоги.
- Не делать sandbox: это отдельный продукт.
- Не менять скилл, пока об этом не попросят.
- Не считать `exit 0` доказательством успеха, если stderr содержит ошибку.

## Среда

- Fedora/Bazzite, `/usr/bin/zsh`, Node 22.
- `zpty` на Linux обычно работает, на macOS может отсутствовать/зависать — нужен probe и fallback.
- `node-pty` в pi не поставляется.
- Путь к zsh берётся из настройки расширения `zshPath`. Если она задана, но не указывает на исполняемый zsh — ошибка `[zshPath]`, без тихого fallback. Если не задана/пустая — auto-detect: `$SHELL`, системные пути, Homebrew/Linuxbrew, `~/.local/bin`. `shellPath` Pi не используется, чтобы не конфликтовать с bash-тулом.
- Env: host env наследуется; `HOME` — host, `ZDOTDIR`/`TMPDIR` — temp, `HISTFILE=/dev/null`, host `FPATH` удаляется, zsh выставляет системный. Профиль `plain` ставит `TERM=dumb`, `NO_COLOR=1`, `LC_ALL=C`; `tty` — цветной TERM и удаляет `NO_COLOR`.
- Расширение загружается через `settings.extensions`: `/home/bazzite/oss/pi.zsh`.
- В текущей сессии после изменений нужен `/reload` или новая сессия.
