# NUEThub · Настройка окружений и эксплуатация

Документ применяется к кандидату выпуска. Существующая Beta остаётся на NUEThub-staging. Production-проект, коммерческие ключи и внешний получатель оповещений ждут разрешения владельца.

## Разделение окружений

| Настройка | Local | Существующие Beta и staging | Production после разрешения |
| --- | --- | --- | --- |
| Frontend | `http://127.0.0.1:5173` | `https://nuethub.pages.dev` | Утверждённый HTTPS origin |
| Supabase | `http://127.0.0.1:55421` | `https://zugrtquwhgtmksbcmnzd.supabase.co` | Отдельный project ref и утверждённый регион |
| Данные | Генерируемые QA | UAT и TEST в существующем проекте | Только утверждённые версии контента и реальные разрешённые аккаунты |
| Google | Ручная проверка по необходимости | Текущий staging OAuth client | Выделенный OAuth Web client |
| Email | Mailpit | Текущие тестовые лимиты | Утверждённый домен отправителя и отдельные SMTP credentials |
| Billing | Имитация | Dodo TEST доступен только с loopback для допущенных пользователей | Выключен до отдельного разрешения и отдельной приёмки |

Pages build использует Node 24.22.3, `npm ci`, `npm run build`, папку `dist` и только три публичных значения `VITE_PUBLIC_APP_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`. `dist/_headers` формируется из точного Supabase origin. Продукционные ключи Auth, SMTP, Дodo, scheduler signing и права базы хранятся у соответствующих операторов. Автоматическая выкладка меняет только frontend. Перед выкладкой операторы сверяют обязательные CI, миграции, CSP и SHA. Откат frontend выполняется выбором предыдущего совместимого Pages deployment.

## SMTP и Auth

1. Получить доступ к согласованному отправителю и проверить SPF/DKIM/DMARC у владельца домена. В Supabase → Authentication → Emails → SMTP Settings заполнить sender name/address, host/port/TLS и учётные данные из хранилища. Выключить переписывание ссылок и tracking для подтверждения и recovery. Установить лимиты только после теста поставщика и оценки ожидаемых регистраций. [Supabase Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) · [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits)
2. Задать точный Site URL и redirect allowlist для `/workspace/auth/callback` и `/workspace/auth/callback?flow=recovery` под тем же HTTPS origin. В production исключить loopback, wildcard, preview и URL staging. Проверить отправляемый redirect PKCE и защиту от перехода на другой origin. [Supabase Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
3. В выделенном OAuth Web client добавить production origin и `https://<production-project-ref>.supabase.co/auth/v1/callback`. Проверить публичные сведения приложения и разрешённые аудитории. Confirm email и TOTP оставить включёнными. Установить ограничения Google и Email для целевых пользователей.
4. На авторизованном тестовом адресе проверить доставку, повторное письмо, истёкшую ссылку, recovery, повторный вход, а затем выбор Google с тем же проверенным адресом. Сверить один Auth UUID и отдельные идентичности. Проверить запрет Owner-операции без recent MFA и успешное выполнение после проверки TOTP.

## Резервное восстановление

1. Зарегистрировать интервал и конечную точку резервных копий с ответственным владельцем. Отдельно копировать содержимое приватных Storage buckets и манифест `bucket/object → SHA-256`. Метаданные объекта в PostgreSQL не заменяют файл. Хранить SQL-снимки и файлы зашифрованно, с журналом доступа. [Supabase Database Backups](https://supabase.com/docs/guides/platform/backups)
2. Восстановить готовый snapshot только в выделенную среду с отключёнными cron, почтой и исходящими webhook. Сверить версию DB, расширения, миграции, роли, `SECURITY DEFINER`, RLS, ACL и владельцев. Восстановить Storage отдельно, сравнить SHA-256 и проверить отказ анонимному клиенту.
3. Сверить учебный прогресс и снимок обработки оплат. Применить журнал удалений после точки snapshot, чтобы восстановление не вернуло удалённого пользователя. Подтвердить права Student/Admin/Owner и пройти реальный TEST replay для согласованного платёжного стенда. Замерить операторские RPO/RTO и задокументировать извлекаемый интервал.

## Мониторинг и оповещение

`readiness-probe.mjs` проверяет HTTPS и Auth. `readiness-health.sql` собирает служебные агрегаты. Из read-only окружения сохраняйте их в файлы `probe.json` и `health.json`. Запускайте обработчик после записи обеих проб даже если HTTPS-проба вернула 1.

```text
node scripts/readiness-alert.mjs health.json probe.json
```

Для внешней доставки оператор задаёт `NUETHUB_ALERT_ENV`, `NUETHUB_ALERT_ENDPOINT` и `NUETHUB_ALERT_TOKEN` в хранилище дежурного. Получатель принимает JSON `{environment, signals, sampledAt}` и отвечает 2xx после принятия. Автоматизация регистрирует только агрегаты, коды и статус доставки. Локальный тест воспроизводит `503 → 204` без отправки вовне. При подключении реального канала оператор проверяет получение и подтверждение тестовых сообщений от ответственного.

Перед коммерческой выкладкой исполнить [`release-catalog.sql`](../../scripts/release-catalog.sql) в read-only режиме в целевой базе. Любой найденный маркер или неподтверждённое право останавливает выкладку. Отдельно сверить каждую опубликованную версию с подписанным manifest. Пустой прод-каталог также не проходит приёмку.
