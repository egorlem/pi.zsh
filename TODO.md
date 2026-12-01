# TODO — zsh extension

## Сделано

- [x] Каркас расширения в `~/oss/pi.zsh/`
- [x] Структура: `index.ts` — только регистрация, `lib/` — инфраструктура, `tools/zsh.ts`, `tools/zpty.ts`, `tools/zsh-completion.ts` — инструменты
- [x] `execute` разбит на `validateInput`, `resolveCwd`, `resolveEnv`, `buildArgv`, `runCommand`, `buildToolResult`
- [x] Ошибки с секциями: `[input]`, `[cwd]`, `[home]`, `[zdotdir]`, `[env]`, `[file]`, `[zsh]`
- [x] Поиск zsh: настройка расширения `zshPath` (строгая: если задана, но не zsh — ошибка), иначе `SHELL`, системные пути, Homebrew, Linuxbrew, `~/.local/bin`
- [x] Тул `zsh` (неинтерактивный исполнитель)
- [x] Env-модель B: host env как у bash, `HOME` host, `ZDOTDIR`/`TMPDIR` временные, `HISTFILE=/dev/null`, host `FPATH` удаляется (zsh выставляет системный)
- [x] Системный `/etc/zshenv` остаётся, пользовательские `.zshenv`/`.zshrc` не читаются
- [x] Профили `plain` и `tty`
- [x] `script` / `file`, `args`, `cwd`, `timeoutMs`, `env`, `home`, `zdotdir`, `path`
- [x] `spawn` без bash-обёртки, закрытый stdin
- [x] Timeout, SIGTERM → SIGKILL, kill process group
- [x] Лимит вывода 128 КиБ на поток, head + tail с маркером truncation
- [x] Результат: `exitCode`, `stdout`, `stderr`, `killed`, `truncated`, `durationMs`
- [x] `isError` на ненулевой exit code и `killed`
- [x] Очистка временных каталогов в `finally`
- [x] Проверены: `script`, `file`, args, cwd, timeout, truncation, pre-abort, `tty`-профиль, cleanup
- [x] Проверена загрузка через `settings.extensions` с `pi -p`
- [x] `zpty`: `setup`, `steps[]`, `send`/`waitMs`/`expect`/`reject`, сырой ANSI
- [x] `zpty`: smoke-probe zpty через реальный `print READY`
- [x] `zpty`: контрольные файлы для ввода, без интерполяции пользовательских строк в shell
- [x] `zpty`: `startup: "clean" | "zdotdir"`, `zsh -f -i` / `zsh -d -i`, fixture `.zshrc`, `startupOutput`
- [x] `zpty`: `keys` для сырого ввода без Enter
- [x] `zsh_completion`: `list`, `register`, `tab`
- [x] `zsh_completion tab`: строка + два TAB, raw output + `lines`, `expect`/`reject`

## Ближайшее

- [ ] Деградация: без PTY — `ptyBackend: "none"`, `L3 skipped`, без вранья
- [ ] Кастомный рендер: exit code, duration, `truncated`/`killed`, stderr
- [ ] Permission-интеграция: `zsh` и `zpty` должны попадать под те же правила, что `bash`
- [ ] Документация для пользователя: когда `zsh`, когда `zpty`, когда `bash`

## Решения, которые уже зафиксированы

- Bash — дефолт. `zsh` — для zsh-only синтаксиса, `.zsh`-файлов, veil, тем, prompt, hooks, plugins, completion-тестов.
- `zpty` — только для того, что требует TTY: ZLE, `bindkey`, `precmd`/`preexec`, старт `.zshrc`, `exec zsh`.
- Fallback не делаем: только `zsh/zpty`. Если модуля нет — ошибка `zpty is not available on this system`.
- Не передавать `-f`/`-d` по умолчанию: временный `ZDOTDIR` убирает пользовательские rc, а системный `zshenv` должен остаться. `HOME` при этом host.
- Host env наследуется, как у bash. `ZDOTDIR`/`TMPDIR` временные, `HOME` host, host `FPATH` удаляется (zsh выставляет системный). `env`-параметр — точечные правки.
- Не запускать zsh через `bash -c`.
- Не делать persistent shell: каждый вызов — новый процесс.
- `spawn`, а не `pi.exec`: нужен контроль над `env`, закрытый stdin и контроль над kill.
- `truncated` — не ошибка; `isError` только на ненулевой exit code и `killed`.
- Скилл `gwz-zsh-completions` пока не трогать.

## Открытые вопросы

- [ ] Нужен ли `stdin`-параметр, или всегда закрывать stdin и требовать heredoc в `script`?
- [ ] Нужен ли `file`-режим в `zpty`, или только `setup`/`steps`?
- [ ] Есть ли доступ к Mac для реальных тестов, или помечаем macOS-бэкенды как непроверенные?
- [ ] Нужен ли `defaultActive: false`/`deferred` для `zpty`, чтобы не шуметь в промпте?
- [ ] Где хранить полный вывод при truncation: temp-файл на сессию или только head+tail?

## Проверка

Быстрый smoke через extension:

```bash
cd ~/oss/pi.zsh
pi -p --no-session --no-extensions -e ./index.ts --tools zsh \
  'Use the zsh tool with script exactly: print -r -- smoke-ok
Report stdout and exit code.'
```

Env:

```bash
pi -p --no-session --tools zsh \
  'Use the zsh tool with script exactly: print -r -- "HOME=$HOME ZDOTDIR=$ZDOTDIR"
Report stdout exactly.'
```

Ожидаемо: `HOME` — реальный домашний каталог, `ZDOTDIR` — `/tmp/pi-zsh-.../zdotdir`.

Проверка временных каталогов:

```bash
find /tmp -maxdepth 1 \( -name 'pi-zsh-*' -o -name 'pi-zpty-*' \) | wc -l   # 0
```

Прямые тесты `lib/env.ts`/`lib/exec.ts`:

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

## Известные ограничения

- `zpty` работает только через `zsh/zpty`; fallback нет.
- `zsh_completion tab` требует активный `zpty`; точный массив кандидатов не парсится, только `output`/`lines`/`expect`/`reject`.
- Нет кастомного рендера.
- Нет permission-интеграции.
- Нет macOS-тестов.
- Нет автоматического `fpath`/`ZDOTDIR` из хоста: всё задаётся явно.
- `file`-режим запускает `zsh file args`, поэтому `$0` — путь к файлу, а не `zsh`.
