# Действия владельца

| Действие | Что нужно для закрытия |
| --- | --- |
| Подтвердить права на логотип | Подтвердите, что разрешено публиковать предоставленный WebP в публичном GitHub и веб-сборках. До этого он хранится локально вне Git. Для локального просмотра скопируйте файл как `src/assets/nuethub-owner-logo.webp` и запустите Vite с `VITE_NUETHUB_OWNER_BRAND=1`. Публичная ветка использует текстовый знак. |
| Согласовать рабочую типографику и цвет | Просмотрите Poppins 400/600 и fallback для кириллицы и казахского, а также gold в обеих темах. Происхождение и лицензии зафиксированы в [RECOVERY_DECISIONS.md](RECOVERY_DECISIONS.md). |
| Согласовать вторую сцену | В локальном preview откройте `/` и нажмите Explore the approach. Route Map показана как кандидат. |
| Закрыть внешние проверки | Для Google OAuth и привязки аккаунта нужен разрешённый закрытый Google client с локальным callback. Для Dodo TEST нужен разрешённый TEST origin и существующая тестовая интеграция. На iOS проверьте VoiceOver, drawer, таймер mock и Vocabulary. Секреты передавать в чат не требуется. |
| Утвердить публичные юридические материалы и политику | Подтвердите тексты Terms, Privacy и Refund и контакт поддержки. Для коммерческого запуска отдельно утвердите лицензионный manifest каталога, целевое окружение, SMTP и дежурство. Детали в [существующем списке владельца](../implementation/OWNER_ACTIONS.md). |
| Разрешить выпуск отдельной командой | После закрытой приёмки отдельно подтвердите применение миграций и merge. Для Live требуется своё разрешение. |

## Локальный просмотр

Используйте отдельный локальный Supabase проекта. Если порт 5173 уже используется, можно выбрать 55173, который внесён в конфигурацию callback.

```powershell
Set-Location C:/NUEThub
npx supabase start
npx supabase migration up --local
$localNuet = npx supabase status --output json | ConvertFrom-Json
if ($localNuet.linked_project -or ([uri]$localNuet.API_URL).Host -ne '127.0.0.1') { throw 'Select a local stack' }
$env:VITE_SUPABASE_URL = $localNuet.API_URL
$env:VITE_SUPABASE_PUBLISHABLE_KEY = $localNuet.PUBLISHABLE_KEY
$env:VITE_NUETHUB_OWNER_BRAND = '1'
npm run dev -- --port 55173 --strictPort
```

Откройте [локальную витрину](http://127.0.0.1:55173/) или [Vocabulary](http://127.0.0.1:55173/workspace/vocabulary). Для входа используйте свой локальный тестовый аккаунт. Подтверждения почты доступны в [локальном Mailpit](http://127.0.0.1:55424/). Без файла `src/assets/nuethub-owner-logo.webp` используется текстовый знак. Список незакрытой инженерной работы находится в матрице и статусе, а не в действиях владельца.
