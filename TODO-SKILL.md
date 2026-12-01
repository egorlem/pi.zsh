# TODO — gwz-zsh-completions skill

Скилл: `~/.pi/agent/skills/gwz-zsh-completions/`

Пока не трогать. Этот список — на потом, после стабилизации `zsh`/`zpty` extension.

## P0 — обязательное

- [ ] `SKILL.md`: добавить раздел «Runtime».
  - [ ] Все zsh-скрипты скилла запускать через `zsh`-tool, не через `bash -c`.
  - [ ] Явно перечислить: `preflight.zsh`, `probe-help.zsh`, `check-completion.zsh`, `test-completion.zsh`, `self-check.zsh`.
  - [ ] Написать, что `zsh`-tool стартует без пользовательских rc, с временными `HOME`/`ZDOTDIR`; `fpath` надо выставлять явно.
  - [ ] Написать, что каждый вызов stateless: `cd`, переменные и функции не сохраняются.
  - [ ] Если доступен `zsh_completion` — использовать его для L1/L2/L3; если нет — `test-completion.zsh` через `zsh`.
- [ ] `SKILL.md`: добавить условие про доступность тула.
  - [ ] «Если `zsh` есть в активных тулах — использовать его для всех zsh-скриптов скилла.»
  - [ ] «Если `zsh` нет — не запускать zsh-скрипты через `bash`; остановиться и сообщить пользователю.»
- [ ] `references/template.md`: исправить минимальный скелет.
  - [ ] Верхний уровень: `'(-): :->command'` и `'(-)*:: :->args'`, а не `'1:command'` / `'*::arg'`.
  - [ ] Вложенные диспетчеры: та же схема или явное объяснение, почему `1:` допустим.
  - [ ] Файл оформлять как функцию `_cmd() { ... }` + `_cmd "$@"`, а не как top-level скрипт.
  - [ ] Добавить предупреждение: top-level `_arguments` + агрессивный matcher = список команд после `-` и двойной вызов.
- [ ] `scripts/check-completion.zsh`: добавить регрессионные проверки.
  - [ ] FAIL, если на верхнем уровне стоит `'1:command:->command'`.
  - [ ] FAIL, если файл не обёрнут в функцию (top-level `_arguments`).
  - [ ] WARN, если нет `'(-)*:: :->args'`.
  - [ ] Проверять, что `#compdef` и имя функции совпадают.
- [ ] `references/anti-patterns.md`: добавить два анти-паттерна.
  - [ ] «`1:command` + агрессивный `matcher-list` → после `-` показываются команды с дефисом».
  - [ ] «Скрипт вместо функции → completion вызывается дважды, группа `option` дублируется».

## P1 — важное

- [ ] `SKILL.md`: обновить Verification.
  - [ ] L3 гонять под тремя matcher’ами: без matcher, `m:{a-z}={A-Z}`, агрессивный `r:|[-._]=*` + `r:|=*`.
  - [ ] Обязательный кейс: `cmd -<TAB>` → только опции, без команд.
  - [ ] Обязательный кейс: `cmd --help <TAB>` → полный список команд, одна группа опций.
  - [ ] Если PTY недоступен — писать `L3 skipped`, не выдавать L3 за пройденный.
- [ ] `scripts/test-completion.zsh`: PTY-бэкенды.
  - [ ] Probe `zpty`, `python3`, `script`; не полагаться только на `zmodload`.
  - [ ] Exit 77, если PTY нет.
  - [ ] Флаг `--matcher` для проверки агрессивного matcher’а.
  - [ ] Нормализация `\r\n` и ANSI не должна ломать `--expect`.
- [ ] `scripts/preflight.zsh`: расширить отчёт.
  - [ ] `zsh_path`, `zsh_version`.
  - [ ] `pty_backend`, `pty_probe`.
  - [ ] `matcher` / предупреждение, если matcher агрессивный.
- [ ] `scripts/self-check.zsh`: добавить регрессию.
  - [ ] Фикстура `_demo` с `1:command` должна падать на линтере.
  - [ ] Фикстура с `(-): :->command` должна проходить.
  - [ ] Проверка, что `zsh`-tool не обязателен для статической части, но обязателен для L3.

## P2 — полезное

- [ ] `SKILL.md`: добавить «When to use zsh vs bash».
  - [ ] Bash — обычные команды, git, docker, файлы.
  - [ ] Zsh — completion, veil, темы, prompt, hooks, ZLE, `zstyle`, `autoload`, `zmodload`.
- [ ] `SKILL.md`: добавить «Known limitations».
  - [ ] zpty на macOS может отсутствовать/зависать.
  - [ ] Без PTY L3 недоступен.
  - [ ] `zsh`-tool не подставляет хозяйский `fpath`/`ZDOTDIR`.
- [ ] `references/help-parsing.md`: упомянуть запуск `probe-help.zsh` через `zsh`-tool.
- [ ] `references/zsh-patterns.md`: добавить паттерн `(-)` и объяснение, почему он обязателен.
- [ ] `AGENTS.md` скилла, если появится: правило «не запускать zsh через bash -c».
- [ ] Опционально: `tool_call` hook на `bash`, который блокирует zsh-маркеры (`#!/usr/bin/env zsh`, `.zsh`, `compinit`, `zmodload`, `zpty`, `${(`) с причиной «Use the zsh tool».

## Открытые вопросы

- [ ] Скилл должен требовать `zsh`-tool или оставаться standalone?
- [ ] Нужно ли добавлять `zsh_completion` в зависимости скилла, или достаточно `test-completion.zsh`?
- [x] Решено: скилл не может детектить тул. Скилл — markdown, он не исполняется и не имеет API к pi. Модель видит активные tools в системном промпте; в `SKILL.md` нужна условная инструкция, а при отсутствии `zsh` — остановиться, не гонять zsh через bash.
- [ ] Нужен ли отдельный `--matcher` профиль в `test-completion.zsh`, или matcher задаётся снаружи?
- [ ] Что делать на macOS без PTY: `script`-бэкенд или честный `L3 skipped`?

## Критерии готовности

- [ ] Ни один скрипт скилла не запускается через `bash -c`.
- [ ] `check-completion.zsh` ловит `1:command` и top-level `_arguments`.
- [ ] `SKILL.md` требует `(-): :->command` в шаблоне.
- [ ] L3 включает кейс `cmd -<TAB>` под агрессивным matcher’ом.
- [ ] `test-completion.zsh` умеет `L3 skipped` при отсутствии PTY.
- [ ] Self-check проходит на Linux с PTY и корректно деградирует без PTY.
