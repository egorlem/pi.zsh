# pi.zsh

Pi extension с одним инструментом `zsh` — нативный неинтерактивный запуск zsh-кода для zsh-специфичных задач.

## Что это

`pi.zsh` добавляет в Pi тул `zsh`, который запускает zsh напрямую, без обёртки через bash. Он нужен для задач, где важна именно zsh-семантика:

- `.zsh`-скрипты и функции;
- veil-модули;
- темы и prompt-код;
- hooks;
- completion-файлы;
- zsh-идиомы вроде `${(f)...}`, `${(q-)...}`, `typeset -A`, `setopt`, `zmodload`, `zstyle`.

Инструмент не заменяет `bash`. Обычные shell-команды, git, docker и внешние программы по-прежнему лучше запускать через bash.

## Какую проблему решает

Запуск zsh через bash выглядит так:

```bash
bash -c 'zsh -c "..."'
```

У этого три проблемы:

1. **Двойной парсинг.** Bash съедает один слой `$`, `\`, кавычек и табов, поэтому zsh видит уже изменённую строку.
2. **Лишний процесс.** Появляется дерево `pi → bash → zsh → команда`, что меняет `$PPID`, process group и обработку сигналов.
3. **Протекание окружения и startup.** Zsh получает host env и может прочитать пользовательский `.zshrc` и всё, что из него загружается.

`pi.zsh` запускает zsh напрямую:

```text
pi → zsh → команда
```

Код передаётся в argv, а не в строку, которую парсит bash. `ZDOTDIR` подменяется на временный, поэтому пользовательский `.zshrc` не читается, а host env наследуется так же, как у bash.

## Установка и загрузка

Расширение лежит в `~/oss/pi.zsh` и подключается через `settings.extensions`:

```json
{
  "extensions": ["/home/bazzite/oss/pi.zsh"]
}
```

Для быстрой проверки без изменения настроек:

```bash
pi -e ~/oss/pi.zsh/index.ts
```

После изменения файлов в текущей сессии нужен `/reload` или новая сессия.

## Использование

Основной режим — `script`:

```json
{
  "script": "print -r -- \"hello from $ZSH_VERSION\""
}
```

Файл:

```json
{
  "file": "/home/bazzite/.zsh/veil/init.zsh"
}
```

Аргументы и рабочий каталог:

```json
{
  "script": "print -r -- \"$1 in $PWD\"",
  "args": ["value"],
  "cwd": "/tmp"
}
```

### Параметры

| Параметр | Назначение |
|---|---|
| `script` | zsh-код; взаимоисключающий с `file` |
| `file` | путь к `.zsh`-файлу; взаимоисключающий с `script` |
| `args` | позиционные аргументы `$1...` |
| `cwd` | рабочий каталог; по умолчанию `ctx.cwd` |
| `timeoutMs` | таймаут, по умолчанию 30 000 мс |
| `profile` | `plain` (по умолчанию) или `tty` |
| `env` | явные дополнения/переопределения env |
| `home` | переопределить `HOME` |
| `zdotdir` | переопределить `ZDOTDIR` |
| `path` | переопределить `PATH` |

### Профили

- `plain`: `TERM=dumb`, `NO_COLOR=1`, `LC_ALL=C`, `COLUMNS=200` — для скриптов и парсинга.
- `tty`: `TERM=xterm-256color`, `COLORTERM=truecolor`, `COLUMNS=80`, без `NO_COLOR` — для тем и prompt-кода.

## Окружение

- host env наследуется, как у bash;
- `HOME` остаётся реальным домашним каталогом;
- `ZDOTDIR` и `TMPDIR` временные и удаляются после вызова;
- `HISTFILE=/dev/null`;
- `SHELL` выставляется в путь к zsh;
- host `FPATH` удаляется, zsh выставляет системный;
- системный `/etc/zshenv` остаётся, пользовательский `.zshrc` не читается.

Если скрипту нужен нестандартный `fpath`, его надо выставить явно:

```zsh
fpath=(/path/to/functions $fpath)
```

## Путь к zsh

По умолчанию расширение ищет zsh в `$SHELL`, `/usr/bin/zsh`, `/bin/zsh`, `/usr/local/bin/zsh`, Homebrew/Linuxbrew и `~/.local/bin`.

Можно задать явно в `settings.json`:

```json
{
  "zshPath": "/usr/bin/zsh"
}
```

Если `zshPath` задан, но указывает не на исполняемый zsh, тул возвращает ошибку `[zshPath]`, а не делает тихий fallback.

## Permission

Тул помечен как:

```text
readOnlyHint: false
destructiveHint: true
openWorldHint: true
```

Встроенный permission gate проверяет `script`, `file` и `args` на опасные конструкции:

- `rm -rf`;
- `sudo`/`doas`;
- `mkfs`;
- `dd ... of=`;
- `chmod/chown ... 777`;
- `shutdown`/`reboot`;
- `systemctl start|stop|restart|...`;
- запись в `/dev/sd*`.

В TUI он просит подтверждение, в non-UI режимах блокирует выполнение. Отключается настройкой:

```json
{
  "zshPermissionGate": false
}
```

Это не sandbox: права, файловая система и сеть остаются правами Pi.

## Результат

Тул возвращает:

- `exitCode`;
- `stdout`;
- `stderr`;
- `killed`;
- `truncated`;
- `durationMs`;
- `signal`;
- `cwd`;
- `profile`;
- `zshPath`.

Вывод ограничен 128 КиБ на поток: сохраняются начало и конец, середина заменяется маркером.

## Тесты

Тесты не требуют зависимостей: используется встроенный `node:test`, а Node 22.18+ сам снимает TypeScript-типы.

```bash
npm test
npm run test:coverage
```

`test/env.test.ts` покрывает `lib/env.ts`:

- профили `plain` и `tty`;
- наследование host env и приоритет `extra`;
- удаление host `FPATH` и `NO_COLOR` в `tty`;
- fallback для `HOME`, `PATH`, `SHELL`;
- пользовательские `home`/`zdotdir` и их сохранность после cleanup;
- удаление сгенерированного temp root;
- ошибки `[home]`/`[zdotdir]` без утечки временных каталогов.

CI: `.github/workflows/test.yml` запускает `npm test` на push и pull request.

## Ограничения

- Только неинтерактивный zsh. PTY, ZLE и интерактивные completion-тесты в активную версию не входят.
- Нет кастомного рендера.
- Нет macOS-тестов.
- Нет полного вывода при truncation.
- Permission gate — эвристика по паттернам, а не sandbox.
