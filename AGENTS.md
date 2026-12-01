# AGENTS.md — zsh extension

## Что это

Pi extension с одним тулом `zsh` — нативный неинтерактивный запуск zsh-кода для zsh-специфичных задач. Не заменяет `bash`, а дополняет его.

Основная задача: убрать bash-слой, кавычки и потерю семантики при запуске `.zsh`-скриптов, veil-модулей, тем, prompt’ов, hooks и completion-файлов.

Тулы `zpty` и `zsh_completion` из активного extension удалены. Их код остался в git-истории (`08276f1`), но в загрузке они не участвуют.

## С чего начать

1. Прочитай `.tmp/TODO.md`, если он есть локально (`.tmp/` не входит в git).
2. Посмотри `index.ts`, `lib/`, `tools/zsh.ts`.
3. Не меняй `gwz-zsh-completions` skill без явной просьбы.
4. Не добавляй внешние зависимости: всё на Node builtins и host-provided `typebox`.

## Жёсткие правила

- **Bash — дефолт.** `zsh` — только для zsh-only синтаксиса, `.zsh`-файлов и zsh-heavy задач.
- **Не запускать zsh через `bash -c`.** Только прямой `spawn` с argv.
- **Host env наследуется**, как у bash. `ZDOTDIR` и `TMPDIR` временные; `HOME` — host; `HISTFILE=/dev/null`.
- **Host `FPATH` удаляется.** Скрипт сам выставляет `fpath`, если нужны completion-каталоги.
- **Не читать пользовательский `.zshrc`.** `ZDOTDIR` временный; системный `/etc/zshenv` остаётся.
- **Не передавать `-f`/`-d`.** Это убивает системный `zshenv`.
- **Не делать persistent shell.** Каждый вызов — новый процесс.
- **`spawn`, а не `pi.exec`.** Контроль env, закрытый stdin, kill process group, head+tail.
- **`truncated` — не ошибка.** `isError` только на ненулевой exit code и `killed`.
- **Ошибки маркировать секцией:** `[input]`, `[cwd]`, `[home]`, `[zdotdir]`, `[env]`, `[file]`, `[zsh]`.
- **Не добавлять PTY или completion-тулы без явной просьбы.** Сначала стабилизируем `zsh`.

## Структура

```text
~/oss/pi.zsh/
├── index.ts          # регистрация только zsh
├── lib/
│   ├── env.ts        # host env + temp ZDOTDIR/TMPDIR, профили plain/tty
│   ├── exec.ts       # spawn, timeout, kill, head+tail, лимит вывода
│   ├── paths.ts      # проверка/резолв путей и сообщения об ошибках
│   ├── permissions.ts # permission-gate для опасных zsh-команд
│   ├── settings.ts   # чтение zshPath из settings
│   └── tool-env.ts   # общий резолв cwd/env
├── tools/zsh.ts      # неинтерактивный zsh
├── .gitignore        # .tmp/ локально
└── AGENTS.md
```

## Контракт `zsh`

- `script` XOR `file`;
- `args`, `cwd`, `timeoutMs`, `profile`, `env`, `home`, `zdotdir`, `path`;
- stdin закрыт;
- timeout по умолчанию 30 с; лимит 128 КиБ на поток;
- профиль `plain`: `TERM=dumb`, `NO_COLOR=1`, `LC_ALL=C`, `COLUMNS=200`;
- профиль `tty`: `TERM=xterm-256color`, `COLORTERM=truecolor`, `COLUMNS=80`, без `NO_COLOR`;
- `$0=zsh` в script-режиме, `$0=file` в file-режиме;
- временные каталоги удаляются в `finally`.

## Permission

- тул `zsh` помечен `readOnlyHint: false`, `destructiveHint: true`, `openWorldHint: true`;
- `lib/permissions.ts` слушает `tool_call` для `zsh`;
- проверяются `script`, `file` (до 128 КиБ) и `args`;
- опасные паттерны: `rm -rf`, `sudo`/`doas`, `mkfs`, `dd of=`, `chmod/chown 777`, `shutdown`/`reboot`, `systemctl start|stop|restart|...`, запись в `/dev/sd*`;
- при совпадении: в TUI — `ctx.ui.confirm`, в non-UI — блок без выполнения;
- отключается настройкой расширения `"zshPermissionGate": false`;
- это не sandbox: права, файловая система и сеть остаются правами Pi.

## Как тестировать

```bash
cd ~/oss/pi.zsh
pi -p --no-session --no-extensions -e ./index.ts --tools zsh \
  'Use the zsh tool with script exactly: print -r -- smoke-ok
Report stdout and exit code.'
```

Загрузка через `settings.extensions`:

```bash
cd /tmp
pi -p --no-session --tools zsh \
  'Use the zsh tool with script exactly: print -r -- settings-ok
Report stdout and exit code.'
```

Env:

```bash
pi -p --no-session --tools zsh \
  'Use the zsh tool with script exactly: print -r -- "HOME=$HOME ZDOTDIR=$ZDOTDIR"
Report stdout exactly.'
```

Ожидаемо: `HOME` — реальный домашний каталог, `ZDOTDIR` — `/tmp/pi-zsh-.../zdotdir`, `FPATH` — системный.

Проверка temp:

```bash
find /tmp -maxdepth 1 -name 'pi-zsh-*' | wc -l   # 0
```

## Что ещё не сделано

- Кастомный рендер.
- macOS-тесты.
- Полный вывод при truncation (сейчас head+tail).

## Что не делать

- Не тащить `zsh` в обычные shell-команды.
- Не добавлять `envMode`, пока об этом не попросят.
- Не наследовать `FPATH`.
- Не делать sandbox.
- Не менять скилл без просьбы.
- Не возвращать `zpty`/`zsh_completion` без отдельного решения.
