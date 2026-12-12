# Проверки перед коммитом

Пути к файлам в этом документе указаны относительно каталога `tasks-flow-web/packages/dsh-tasks-flow/`, если не сказано иное.
Подробный контракт этой возможности; краткая выжимка и ссылка на этот файл — в корневом `AGENTS.md`.

```sh
pnpm --filter @local/dsh-tasks-flow typecheck
pnpm --filter @local/dsh-tasks-flow test
pnpm --filter @local/dsh-tasks-flow build
pnpm test:standards
pnpm docs:check
```
