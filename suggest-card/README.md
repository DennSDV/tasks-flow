# @local/suggest-card

Локальный UI-бандл DSH: регистрирует ключ `suggest_next_steps` в слоте
`tool.call.toolview` и рисует в чате карточку со всеми шестью полями каждой
рекомендации (`intro`, `prompt`, `reason`, `gain`, `cost`, `priority`) без обрезки.

Данные читаются только из аргументов записанного вызова (`argsRaw`): результат
инструмента `suggest_next_steps` обрезается самим плагином, а аргументы — нет.

Установка: `Plugins` → **Add plugin** → каталог с этой папкой (у нас —
`D:\AI\DSH_Plugins\suggest-card`), либо `plugin_manager install_bundle` с этим
путём.

## Состав бандла

| Файл | Назначение |
|---|---|
| `package.json` | манифест бандла (`@local/suggest-card`), `exports` и `files` |
| `index.js` | хост-половина (заглушка: вся логика — в клиенте) |
| `client.js` | клиент-половина: регистрация слота и рендер карточки |
| `cordis.patch.yml` | патч профиля: регистрация бандла |
| `locale/en.json`, `locale/ru.json` | метаданные для страницы бандла в Plugin Manager |
| `icon.svg` | иконка бандла |
| `README.md` | этот файл |
| `AGENTS.md` | правила агента для работы с доской задач (в поставку бандла не входит) |
