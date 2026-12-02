# Implementation Status · NUEThub v1.0

29 ноября 2026 · M0–M5 приняты. T07 закрыт после проверки восстановления пароля и связывания Email и Google на staging. M6 разрешён в TEST-режиме. [Итоговый отчёт и доказательства](FINAL_REPORT_M0_M5.md) · [Действия владельца](OWNER_ACTIONS.md)

Порядок и архитектурные решения описаны в [аудите M0](M0_ARCHITECTURE.md). Критерии определены в [Implementation Roadmap](../backend/IMPLEMENTATION_PLAN.md) и [Acceptance Matrix](../backend/QA_ACCEPTANCE.md).

Для ручной приёмки опубликована ветка `codex/m5` и открыт [PR №2](https://github.com/arystanmuslim2010-creator/NUEThub/pull/2). [Чеклист Student и Admin](MANUAL_ACCEPTANCE.md) · [Адрес тестовой платформы](http://127.0.0.1:55173/#workspace)

Исправления UAT‑01–05, миграции и инструкция повторной регистрации MFA описаны в [UAT_FIXES.md](UAT_FIXES.md). Порядок выкладки приведён в [BETA_DEPLOYMENT.md](BETA_DEPLOYMENT.md).

## M0 · Architecture & Baseline Audit

| ID | Задача | Критерий приёмки | Статус / доказательство |
|---|---|---|---|
| T01 | Исходный baseline | Чистый npm ci, typecheck, 19 тестов, build. Chromium 1440/768/390, сравнение с reference, пять сцен, обратный скролл | Команды пройдены в чистой копии на Node 24.22.3. Chromium baseline пройден на всех трёх ширинах |
| T02 | Инвентаризация AXIOM | Проверенная ревизия, пути, RPC, зависимости/ограничения, review grants | Выполнено статически на 8bc181e. Изолированная DB-валидация адаптированных SQL запланирована в соответствующих этапах |
| T03 | Порядок migrations и DTO | Новая последовательность без legacy course/lesson, приватные ключи, роли, quota/leases и покрытия тестами | План 001–013 утверждён |
| T04 | Ledger и repeatable local/CI scaffolding | Журнал, безопасный .env.example, воспроизводимый dev, локальный Supabase и CI checks без production secrets | Пройдено локально и на GitHub Actions. Коммит M0 `7364aba` |
| T05 | Границы beta и launch | D01–D10 сохранены, P01–P21 конфигурируемые, L01–L08 обозначены, платежи по отдельному разрешению | Утверждены диапазон 1–10000 bps, lifetime mock preview на аккаунт, free Vocabulary 5 минут и Premium 5/10. Для M1 заданы TEST billing и начальный recent MFA 10 минут |

Правило перехода M0 → M1 — пройти T04. Для staging разрешён существующий отдельный проект NUEThub в Supabase после проверки его идентификатора. Готовность коммерческого запуска оценивается отдельно по L01–L08.

## Доказательства baseline

- Node 24.22.3 / npm 11.9.0. Чистый `npm ci --offline --cache <local npm cache>`, `npm run typecheck`, `npm test` (19/19) и `npm run build` прошли на архиве tracked-файлов 002b1d6. `npm ls --depth=0` чистый.
- В корне точный clean install блокируют загруженные нативные файлы Windows. Частичную npm-установку восстановили из чистой копии с тем же lockfile, без остановки чужих процессов. Терминальный Node 25 не подходит под engines Vitest/jsdom.
- Повторный прогон в корне после очистки временной копии подтвердил typecheck, 19/19 и build. Сравнение сборок выявило один дополнительный неиспользуемый CSS-класс `.contents`: Tailwind обнаруживает ключ `contents` в конфигурации GitHub Actions. Содержимое JS и исходники UI совпадают с baseline. TOML и YAML проверены синтаксически. Ограниченный локальный поиск распространённых сигнатур credentials совпадений не дал.
- Chromium 158.0.8127.37 через Playwright, production bundle, viewport 1440×1000, 768×900, 390×844. Пять активных сцен совпали с HTML на всех ширинах. Обратный native scroll с 78% до 7% прошёл через промежуточные положения и достиг 7% с погрешностью до 0,4 п.п. Проверены reduced-motion layout, 7 student / 8 admin пунктов, dark Profile, отсутствие document overflow на проверенных видах и JS page errors. Сравнение снимков охватывало desktop hero, mobile Mock и структуру Dashboard на трёх ширинах. Таймер в кадре и вертикальные отступы различаются, зелёная палитра/бренд workspace утверждены отдельно от старого HTML. Полный pixel diff не проводился. Числа и 48 PNG сохранены локально в `coverage/m0/`.
- Для backend QA фиксировать среду, коммит, synthetic fixture IDs, команду, ожидание/факт и артефакт. Изолированные staging OAuth и Email, production grants, DB гонки и проверка провайдера относятся к своим этапам.

## T04 · локальное окружение и CI

- Docker Desktop context `desktop-linux`, Docker Engine 29.8.0, Linux backend. Проверка Docker из обычной песочницы вернула permission denied. Команды Docker прошли после разрешения на локальный вызов. Стек привязан к project ID `nuethub-local`. Первый запуск выявил занятый стандартный порт Analytics 54327. После переноса Vector продолжал перезапускаться из-за недоступного Docker log listener. Локальный сбор Docker-логов выключен. Конфиг NUEThub использует отдельные порты DB 55422, Studio 55423, Mailpit 55424 и Edge inspector 58083. Существующие локальные стеки не останавливались.
- Node `24.22.3` в `.node-version`, Supabase CLI `3.4.0` в `devDependencies` и lockfile, Postgres major `17` в локальном конфиге. Версии и метаданные исходных пакетов сохранены. CLI использует собственный локальный каталог состояния и отключённую телеметрию для проверок T04.
- Финальный конфиг запустил локальные DB, Auth, Storage, Realtime, Kong, Mailpit и Studio. Два последовательных `db reset --no-seed` с явно заданной рабочей папкой сообщили цель `local 127.0.0.1:55422`. В каждом прогоне контрольная таблица с записью 42 исчезла, `auth.users` и `storage.buckets` восстановились, число пользователей и таблиц `public` вернулось к нулю. PostgreSQL 17.12. После проверки остановлен только `nuethub-local`. Удалённых reset не было.
- Чистый Windows x64 `npm ci` по окончательному lockfile установил 94 пакета и воспроизвёл CLI 3.4.0. Финальный `typecheck`, `npm test` (19/19) и `npm run build` прошли. Имена CSS/JS артефактов совпали с корневым M0 baseline. Исходники фронтенда и тестов совпадают с базовой ревизией.
- `actionlint 1.7.12` проверил `.github/workflows/frontend-baseline.yml`. `Gitleaks 8.30.1` проверил историю и локальный набор файлов. Контрольный архив с синтетическим токеном завершился кодом 1 и скрытым значением. Проверены контрольные суммы бинарников Windows и Linux-архива Gitleaks для CI. Workflow выполняет redacted scan истории и снапшота перед чистой установкой, typecheck, тестами и сборкой.
- Hosted GitHub Actions для `7364aba936d808bd63261024b202b1225b7d0ff0` прошёл полностью. Secret scan, npm ci, typecheck, тесты и production build завершились успешно. [PR #1](https://github.com/arystanmuslim2010-creator/NUEThub/pull/1) · [Прогон 46170604565](https://github.com/arystanmuslim2010-creator/NUEThub/actions/runs/46170604565)

Воспроизведение локального запуска из PowerShell после переключения на Node 24.22.3 и включения Docker Desktop:

```powershell
Set-Location C:\NUEThub
npm ci
$env:SUPABASE_HOME = Join-Path $PWD 'coverage/nuethub-supabase-home'
$env:SUPABASE_TELEMETRY_DISABLED = '1'
npm exec -- supabase --version
npm exec -- supabase start
npm exec -- supabase db reset --no-seed
```

Последняя команда очищает локальный стек, выбранный в рабочем каталоге NUEThub. CLI v3 работает локально по умолчанию. [Supabase CLI v3](https://supabase.com/changelog/supabase-cli-v3)

Файлы T04 — `.node-version`, `package.json`, `package-lock.json`, `README.md`, `.gitignore`, `.github/workflows/frontend-baseline.yml`, `supabase/config.toml` и этот журнал. Публичные env placeholders находятся в `.env.example`. SQL-миграции начнутся в T06.

Для staging подтверждён единственный проект с точным именем `NUEThub-staging` и ref `zugrtquwhgtmksbcmnzd` (eu-west-1, ACTIVE_HEALTHY) через read-only inventory авторизованного Supabase CLI. Операции M1 сначала проверяются локально.

## M1 — Foundation, Auth, Freemium (T06–T13)

| ID | Задача | Критерий приёмки | Статус |
|---|---|---|---|
| T06 | Dev DB schemas, accounts, profiles, roles, consent, status | Clean migration reset, verified user bootstrap idempotent, RLS/grants tests anon/A/B/staff; no role escalation | Чистый reset, 17/17 pgTAP, анонимный отказ и bootstrap через локальное HTTP API прошли |
| T07 | Supabase Google OAuth via configured staging client, email signup/password verification/reset | Full redirect/login/account linking test on real isolated staging; invalid callback/reset, signout/expired JWT; no production branding unless approved | Пройдено. Владелец подтвердил восстановление и оба входа на staging через `127.0.0.1:55173`. SQL подтвердил одну запись Auth и один профиль NUEThub для обеих идентичностей. |
| T08 | Auth guard, session/account caches, profile UI, real role switching | Direct protected route blocked; verified login restores data; admin nav only staff; logout clears private cache; landing public during outage | Локальный Chromium и HTTP-проверки прошли, анонимный RPC на staging отклонён |
| T09 | Plan features/offers, quota counters, grant/lease helpers | Free vs premium verified on DB clock, paid expiry, feature gating, atomically reserved quota concurrency test | Локально прошли expiry, lifetime mock, сервисный день и гонка PostgreSQL: 1 успех на 12 запросов при одном доступном слоте |
| T10 | Typed API adapter and error/async framework | Tests for idempotency, expected revision, 401/403/429, actor change, proper loading/retry/empty; no fallback demo data | Прошли контракт ответа, 401/403/429, смена actor, optimistic revision, повтор request ID и сборочный scan |
| T11 | Billing provider abstraction + verified sandbox driver, checkout/event/state DB | Synthetic signed/duplicate/invalid/out-of-order events tested; checkout pending no access; provider not assumed; test driver impossible prod | Локальный Edge-тест прошёл через подпись, association, повтор, порядок событий, выдачу и возврат TEST доступа |
| T12 | Upgrade/paywall + billing/profile/settings views styled consistently | User sees usage/reset/lock; plan flow in TEST not actual charges; no fake pricing; expiry retains history | Локальный Profile проверен в Chromium, серверный TEST checkout и статус в Edge-тесте. Публичные предложения staging пусты |
| T13 | Admin restricted grant, audit, account export/delete request skeleton | Owner/MFA required for privilege or manual grant, audited; export/deletion worker gated on approved policy | pgTAP и настоящая TOTP-челлендж проверка локально прошли. 10 минут по серверной записи, AAL1 и устаревшая AAL2 отклонены, проверены last owner, audit и retention |

**Gate M1 пройден.** Проверены изоляция аккаунтов и прав, конкурентная квота, Google OAuth, регистрация с подтверждением Email, восстановление пароля и связывание подтверждённых способов входа на NUEThub-staging.

### Доказательства M1

- `nuethub-local`, PostgreSQL 17.12. Чистый reset применил пять миграций 20261128173500–20261128181500. `supabase test db` — 45/45 pgTAP. Генерируемые типы обновлены из `nuet_api`.
- `npm run test:auth` использует только локальные 55421/55424 и проверенный контейнер 55422. Прошли регистрация с подтверждением, PKCE, bootstrap, logout и password recovery. Из двух одновременных profile patch один прошёл. Из 12 параллельных попыток занять последний слот квоты прошла одна. Режим `NUETHUB_TEST_LOCAL_MFA=1` проверил настоящий Auth TOTP и grant/revoke через RPC. `NUETHUB_TEST_PUBLISHABLE_KEY` передаётся только процессу теста.
- Edge Functions проверены с одноразовым локальным HMAC через `supabase functions serve --env-file` и `NUETHUB_TEST_BILLING_MODE=local`. Тест покрыл pending, неподписанное событие, неподходящую сумму, параллельный повтор, конфликт тела, более старое событие, выдачу и возврат доступа. TEST разрешение в базе после прогона выключено. В staging функции и TEST fixture не развёртывались.
- Node 24.22.3, typecheck, 23/23 Vitest и production build прошли. Скан bundle не обнаружил demo storage, demo admin или серверных ключей. Chromium 158.0.8127.37 на 1440 и 390 px проверил вход с локальной почтой, семь вкладок студента, отсутствие admin для студента, сохранение профиля между браузерными сессиями, тёмную тему и очистку данных при выходе. Скриншоты в `coverage/m1/screenshots.zip`.
- Staging `zugrtquwhgtmksbcmnzd` получил пять миграций через проверенный dry run и push без seed/reset. Настроены только `nuet_api` и loopback callbacks `http://127.0.0.1:55173/workspace/auth/callback` и вариант recovery. Google authorize вернул 302 к Google с точным Supabase callback. HTTP smoke подтвердил `public_offers` → 200 с пустым списком, анонимные `get_me` и `test_billing_offer` → 401, приватная схема → 406.
- Реальный Google OAuth на staging прошёл после входа владельца в проверочной вкладке. PKCE callback вернул на `/#workspace`, видны семь student-вкладок, профиль Free, кнопка выхода и отсутствие Admin. Сессия восстановилась после reload. Read-only PostgreSQL подтвердил один профиль с подтверждённой почтой, Google identity и активной ролью student, пять присутствующих M1-миграций, ноль приватных таблиц без RLS и отсутствие прямых прав anon/authenticated.
- Реальный Email signup на staging прошёл после подтверждения письма владельцем. Вернулся защищённый Dashboard. В базе подтверждён один активный профиль с Email identity и один с Google identity, из них связанных — ноль перед отдельной проверкой связывания. Персональные данные в доказательствах не сохранены.
- 28 ноября 2026, время Asia/Qyzylorda. Владелец получил `email rate limit exceeded` при запросе восстановления. В панели staging проверено, что Custom SMTP выключен, а настройка лимита Email недоступна для редактирования. Штатный SMTP Supabase допускает два письма за час суммарно на весь проект. Read-only запрос к Auth на момент проверки показал два timestamp запроса подтверждения за последний час, последний в 23:37:34, и ни одного timestamp запроса восстановления. Подтверждение почты оставлено включённым, настройки SMTP и лимит сохранены. Повторить реальное восстановление можно после освобождения квоты. [Лимиты Supabase Auth](https://supabase.com/docs/guides/auth/rate-limits) · [Hosted Email QA](https://supabase.com/docs/guides/auth/testing-auth-flows)
- 29 ноября 2026 в 02:43 (Asia/Qyzylorda) read-only проверка NUEThub-staging показала ноль отметок отправки писем за последний час, ноль подтверждённых аккаунтов вне QA с отметкой восстановления и ноль профилей вне QA с обеими идентичностями. Проверочная страница вернула HTTP 200. Отсутствие отметок позволяет повторить ручную проверку. Доставку письма и связывание входов ещё предстоит подтвердить. Агрегированное доказательство сохранено в `coverage/m1-smtp-check/latest-auth-gate.json`.
- Проверочный адрес `127.0.0.1:55173` обновлён до сборки `4419577` с Dashboard, Analytics и Vocabulary из M5. Подтверждены HTTP 200 для обычного и recovery callback, один запрос с PKCE S256 и сообщение о лимите для двух форматов ответа Auth 429 в Chromium при 1440 и 390 px. Ответы 429 перехвачены браузерным тестом, письма при прогоне не отправлялись. В 10:55 повторный агрегированный запрос также не нашёл восстановления или связанных идентичностей. Доказательства в `coverage/m5/staging-owner-preview.json` и `coverage/m1-smtp-check/latest-auth-gate.json`.
- AUTH-02, сценарий недействительной ссылки. Реальный Auth на NUEThub-staging вернул HTTP 303 на разрешённый recovery callback без кода или токена сессии. Chromium 390 px показал сообщение об ошибке, очистил URL и оставил форму входа. Письмо при этой проверке не запрашивалось. Доказательство в `coverage/m1-smtp-check/staging-invalid-recovery.json`.
- Форма регистрации и восстановления показывает понятное сообщение для `over_email_send_rate_limit`. Vitest и Chromium на 1440 и 390 px воспроизвели ответ 429 без отправки писем. Форма сделала ровно один запрос и не показала статус отправки. Горизонтального переполнения и ошибок JavaScript не было. Снимки и результаты в `coverage/m1/email-rate-limit.zip`.
- Повтор `supabase test db` на локальной базе с данными выявил, что тест аудита считал записи всего проекта. Проверка теперь сверяет действия только тестовых акторов. Повтор без reset прошёл 45/45.
- 29 ноября 2026 владелец подтвердил восстановление по письму и вход новым паролем, затем Google с тем же подтверждённым адресом. Read-only проверка обнаружила ровно один активный профиль, две идентичности с этим адресом, одинаковый Auth UUID и одну запись Auth для адреса. Google подтвердил адрес, OAuth сессия записана в 11:37 (Asia/Qyzylorda). Успешная смена пароля подтверждена владельцем, а совпадение UUID подтверждено базой. [Identity Linking в Supabase](https://supabase.com/docs/guides/auth/auth-identity-linking)
- Проверенный адрес приложения `http://127.0.0.1:55173`. Реальные пробы Auth вернули разрешённые обычный и recovery callback по этому адресу. Проба внешнего адреса вернулась на текущий Site URL `http://localhost:3000`. Chromium воспроизвёл причину ошибки на `http://localhost:55173`: клиент сравнил origin с `VITE_PUBLIC_APP_URL` и остановил запрос ещё до Supabase. Политика точного origin и настройки staging сохранены. Результаты в `coverage/final/staging-shared-uuid.json` и `coverage/final/staging-redirects.json`. [Redirect URLs в Supabase](https://supabase.com/docs/guides/auth/redirect-urls)

## M2 — Content & Question Bank (T14–T21)

| ID | Задача | Критерий приёмки | Статус |
|---|---|---|---|
| T14 | Exam sections/subjects/topics + question ownership/version/key schema | Bank/stage/mock ownership invariants, number concurrency/never reuse, safe MCQ validation | Пройдено локально. 32 pgTAP для content core. 24 параллельных клиента получили 24 разных номера, следующий номер больше всех номеров из откаченных транзакций |
| T15 | Staff authoring + private media | Create/copy/edit, safe renderer math/image/table, reject invalid file, signed asset authorization; no learner key | SQL, Storage и renderer проверены локально. Подписанная ссылка ученика ограничена его сессией, ключом элемента и назначением изображения |
| T16 | Publish/review/version/archive/restore/corrections | Revision pinning and reviewed manifests, reject stale, unchanged active/historical grades, audit correction | Пройдено локально для Practice. Коррекция сохраняет исходное событие и ключ, обновляет эффективный результат. Экзаменационная проекция запланирована в M4 |
| T17 | CSV/JSON structured bank import | Preview per-row errors, rights/duplicate checks, commit all-or-nothing drafts, replay idempotent | Пройдено локально и на staging. Реальный повтор commit зафиксировал одну пачку |
| T18 | Numbered bank catalog/filter/facets | Paged number/status metadata; inaccessible text/assets not leaking; 10k synthetic data indexes | Пройдено на 10 000 синтетических вопросов. Лимит страницы, стабильный cursor, facets и скрытие Premium-поиска подтверждены |
| T19 | Practice session start/resume/save/check/finish | Server grade, item refs, results, idempotency, cross-tab conflict, no full key payload | Пройдено локально и на staging. Два параллельных сохранения дали один успех и один конфликт. Повтор оценки записал одно событие |
| T20 | Bookmark/report/moderation | Owner scope, correct revision, idempotent set/remove irrespective stale local state | Пройдено локально в SQL. Проверены idempotent remove, привязка к версии, доступ модератора при свежем MFA и stale revision |
| T21 | Frontend integration + bundle security | Bank & practice rendered using existing layout; free shared quota on disclosure, user-specific status; prod workspace no demo answer key or demo admin | Пройдено в Chromium на 1440 и 390 px. Frontend использует реальные API Bank, Practice, редактора и Archive. Скан production bundle прошёл |

**Gate M2:** student can register, see bank, solve question, close/relogin, resume/see real history. Unauthorized call cannot get protected prompt or any unattempted key. Editor can't publish. Import and publish real staging test and visual QA.

### Доказательства M2

- T14. `20261128182500_content_core.sql` применена на `nuethub-local:55422`. `supabase test db` прошёл 77/77, из них 32 проверки новой схемы. Проверены две секции v1 по 30 вопросов и 3600 секунд, неизменяемая связь предмета с секцией, FK и циклы тем, отдельные области Bank/Stage/Mock, привязка ключа к варианту, типизированные блоки и RLS. Код секции вопроса Mock закрепляется при создании. M4 добавит проверку принадлежности к точной версии секции.
- T14. 24 параллельных клиента PostgreSQL выделили 24 разных номера Bank. Все синтетические строки откачены. Следующее выделение выдало номер больше максимума из откаченных транзакций. Результат в `coverage/m2/t14-bank-number-concurrency.json`. Критерий сохранения номера через подтверждённый Archive/Restore относится к T16.
- T15. Чистый локальный reset применил `20261128183500_question_authoring.sql` и `20261128184500_question_media.sql`. 20 pgTAP проверили роль, draft replay, stale revision, отдельное копирование и отзыв прав. HTTP-тест `scripts/test-question-media-local.mjs` подтвердил авторизацию, отклонение поддельных и превышающих лимит файлов, удаление метаданных, один asset при конкурентном повторе и закрытие публичного/прямого пути к объекту. Начальный формат загрузки — статический PNG с лимитами 5 МиБ и 4096 px. Подписанная ссылка действует 60 секунд. Доказательство `coverage/m2/t15-media.json`.
- T16. `20261128185500_question_publication.sql` и 25 pgTAP проверили отказ редактору и AAL1, проверку хеша, устаревший и одноразовый review, повтор публикации, сохранение версии и семантической эпохи, Archive и Restore с прежним номером Bank. Восстановление создаёт редактируемый черновик. Общий pgTAP после чистого локального reset — 122/122, `coverage/m2/pgTAP-current.txt`.
- T17–T20. Полный локальный прогон 193/193 pgTAP. Проверены import preview и атомарный commit, чужая сессия и подписанная ссылка, отклонение устаревшей записи ответа, проверка одного элемента, отложенная выдача объяснений, отмена закладки, модерация, пересчёт эффективного raw score и неизменяемые исходные события. Выборка первой страницы из 10 000 синтетических вопросов заняла 270,5 мс в одном локальном замере. При замере не имитировалась нагрузка 50 пользователей. Результат в `coverage/m2/pgTAP-current.txt`.
- T21. Node 24.22.3, 28/28 Vitest и production build. Chromium 158 на 1440 и 390 px прошёл импорт и публикацию с настоящим локальным TOTP, открытие Question Bank, ограничения Free, сохранение ответа, новый браузерный контекст, отзыв после проверки и raw result. HTTP API проверил Premium и конкурентные записи. Скриншоты и `browser.json` находятся в `coverage/m2/`. Использованы существующие CSS и React-разметка Bank/Practice. KaTeX 0.19.1 добавлен для LaTeX и загружается отдельно.
- Изолированный `NUEThub-staging` (`zugrtquwhgtmksbcmnzd`) получил 10 миграций M2 после dry run. Read-only проверка обнаружила 10 применённых миграций, 0 приватных таблиц без RLS, 0 приватных таблиц с прямым SELECT для anon/authenticated и один закрытый бакет. Настроен loopback origin проверочной сборки для единственной Edge Function `question-assets`. Staging вернул 204 для preflight и 401 без Bearer.
- Реальный staging smoke прошёл с синтетическими учётными записями. Подтверждены import replay, запрет публикации редактором и администратором с AAL1, публикация после TOTP, изоляция пользователей, отказ anon, raw result и собственная история в новой сессии. Синтетический опубликованный вопрос архивирован, выданные на время QA роли отозваны. Доказательства в `coverage/m2/staging-content.json`, `staging-db-security.txt` и `staging-media-smoke.json`.

**Gate M2 пройден.** Ручная проверка M1 впоследствии завершена на NUEThub-staging.

## M3 — Hybrid Practice Path (T22–T26)

| ID | Задача | Критерий приёмки | Статус |
|---|---|---|---|
| T22 | Staff path/stage editor; stage-owned content, version pin and reorder | Explicit per-stage threshold mandatory, no bank dependency, publish consistency, archive/restore | Пройдено локально. Редактор закрепляет опубликованные версии вопросов этапа. Изменение порядка и возврат архивного этапа требуют нового подтверждения |
| T23 | Server fixed progression and completion | All checked + threshold, correct prereqs, no bypass/duplicate concurrent finish, completed stage remains after edit | Пройдены пороги 60%, 85% и 100%, запрет прямого запуска будущего этапа и параллельное завершение с одним событием прогресса |
| T24 | Adaptive evidence + deterministic selector | Reproducible eligible unique selection, weak/unseen/wrong/spaced buckets, no mock questions, enforce bank quota, handle insufficient pool | Пройдено локально. Повтор сохраняет выданную выборку. Free подтверждает меньший объём и использует общий счётчик Bank. Premium получает допустимые Premium-вопросы |
| T25 | Toggle, recommendations, resume and daily goals | ON/OFF persists and does not overwrite fixed progress; test independent subjects, in-flight switch, cross-device | Пройдено локально. Активная сессия продолжает прежний режим, прогресс этапа виден с другого устройства, дневная цель считает уникальные вопросы |
| T26 | Integration/regression | Full fixed/failed/retry/next-stage/adaptive/free/premium scenario and 390/1440 comparison | Локальные регрессии и Chromium на 1440 и 390 px прошли |

**Gate M3:** both modes real data, settings and completion server-owned; no arbitrary unlock.

- Чистая локальная установка 17 миграций и 225/225 pgTAP. В том числе 32 проверки M3, повторная проверка каталога на 10 000 вопросов, изоляция и совместимость с запуском практики M2. Результат в `coverage/m3/pgTAP.txt`.
- Node 24.22.3, typecheck, 28/28 Vitest для рабочего дерева и production build. Исключён каталог `coverage` из поиска тестов, чтобы сохранённые копии репозитория не удваивали результат.
- Chromium 158.0.8127.37 на 1440 и 390 px. Desktop прошёл попытку с провалом порога и повтор. Из двух конкурентных завершений одного этапа прошло одно. Mobile подтвердил ранее записанный прогресс, выбор трёх доступных вопросов, переключение режима и возобновление текущей сессии. Сняты экраны `coverage/m3/1440-fixed.png` и `coverage/m3/390-adaptive.png`. Результат в `coverage/m3/browser.json`.
- На подтверждённом `NUEThub-staging` после dry run применены две миграции M3. Проверка показала активный RLS у всех приватных таблиц, отсутствие анонимного доступа к `get_path` и отсутствие прямого SELECT прогресса у authenticated. Артефакты `coverage/m3/staging-migration.txt` и `coverage/m3/staging-db-security.txt`.

**Результат M3:** критерии пройдены. Независимая ручная проверка Email из M1 остаётся открытой.

## M4 — Exam Engine (T27–T34)

| ID | Задача | Критерий приёмки | Статус |
|---|---|---|---|
| T27 | Versioned exam formats/papers/sections and reserved question ownership | Official-style full 2×30/3600s as config, one-section modes, draft/preview/publish | Пройдено. Формат v1 и отдельное владение вопросами проверены SQL и на staging. |
| T28 | Manual mock builder and import | Add/edit/reorder sections and questions, validate order/count/classification; invalid manifests rejected, no mock questions in Bank | Пройдено. Проверены ручной редактор, импорт 60 строк, повтор импорта и MFA при публикации. |
| T29 | Start full/section/custom attempt | Pin all, current-section only, entitlement/preview lifetime quota atomic, one active; custom premium Bank-only | Пройдено. Проверены Free Preview, доступ Premium, область Bank и закрепление версий. |
| T30 | Server timing and reconciliation | DB time, deadline, bounded between/auto-start, no offline grace, disconnected expiry logic, immutable completed sections | Пройдено. SQL подтвердил закрытие без клиента. В NUEThub-staging минутный запуск планировщика завершился успешно и недоступен клиентской роли. |
| T31 | Autosave selection/clear/flag/position and resume | Revision conflict and idempotency, lost response, cross-tab, reconnect, no keys/correctness | Пройдено. Дедлайн и подтверждённые данные сохраняются на втором устройстве. Конкурентная запись проверена. |
| T32 | Submit/finish/result/review | Atomic duplicate/race handling, raw per section, blank incorrect, only complete release, abandoned no keys, correction audit | Пройдено. Повторное завершение возвращает один результат. До завершения ключи закрыты. |
| T33 | Frontend timers, lock/unsaved states and history | Existing Mock screens preserved; user sees real pending/saved, countdown from server, review/filter, raw score | Пройдено в Chromium при 1440/390 px. |
| T34 | Integration and performance | 60-item full two-section accelerated test (config fixture), real 120 min config validated, timestamp boundaries, paid expiry lease, 390/1440 UI | Пройдено. Локальный итог 2/60, staging 1/60. Активная сессия переживает истечение Premium в рамках lease. |

**Gate M4 пройден.** Полный тест на изолированном staging дал 1/60. Перезагрузка и второй клиент сохранили дедлайн, ключи открылись только в завершённом обзоре.

- Семь миграций M4 применены только к `NUEThub-staging` (`zugrtquwhgtmksbcmnzd`). Функция `question-assets` проверяет область текущей секции или завершённого обзора. Тестовая работа заархивирована, временные права отозваны.
- Node 24.22.3. SQL 268/268, Vitest 28/28, typecheck и production build прошли. Доказательства сохранены локально в `coverage/m4` (`pgTAP-cron.txt`, `browser.json`, `staging-exam.json`, `staging-migration.txt`, `staging-cron.txt` и снимки экранов). Скрипты повторения входят в репозиторий.

## M5 — Vocabulary, Dashboard, Analytics (T35–T40)

| ID | Задача | Критерий приёмки | Статус |
|---|---|---|---|
| T35 | Staff word/context authoring versions/import/archive | Validation, source/rights, separate private keys, no unapproved content | Пройдено. Локальные SQL и Chromium проверили редактор и импорт. Staging подтвердил разделение editor/admin, реальный TOTP, публикацию и архивирование. |
| T36 | Due selector + 5/10 minute sessions | Free one 5-min session, word scope; resume deadline, due-first selection, no offline | Пройдено. Free получает одну сессию на 5 минут, Premium — также 10 минут. Проверены порядок due, серверный дедлайн, изоляция аккаунтов, продолжение по действующему lease и отказ после истечения времени. |
| T37 | Recall/context separate events + review schedule | Known alone not mastered; repeated clicks no duplicate/schedule inflation; progress synced | Пройдено. SQL подтвердил интервалы 3 → 7 → 14 → 30 дней. Два одновременных клиента на staging получили одну оценку. |
| T38 | Analytics and score correction projections | Correct distinct/first-epoch metrics with null empty, mock kind separation, date/timing, verified event source | Пройдено. SQL проверил пустую точность, 31 попытку одного вопроса в двух семантических эпохах и пересчёт после коррекции. Staging подтвердил фильтры Premium и возврат к базовой аналитике после downgrade. |
| T39 | Dashboard/Profile integration | Resume/daily goal/recommendation/actual progress, raw target goal, plan usage, theme | Пройдено. Dashboard получает серверные счётчики и возобновляет активную сессию. Тёмная тема восстановилась в новом браузерном контексте. |
| T40 | End-to-end student/admin journeys | Cross-device and cross-account, free vs paid, mobile dark mode, no synthetic production stats | Chromium прошёл на 1440, 768 и 390 px. Auth/API smoke на NUEThub-staging прошёл. Синтетические слова заархивированы, временные роли и грант отозваны. |

**Gate M5 пройден.** Приёмка M1 закрыта. Работы по M6 разрешены в TEST-режиме.

### Реализация и доказательства M5

- Миграции M5: `20261128212500_vocabulary_content.sql`, `20261128213500_vocabulary_sessions.sql`, `20261128214500_vocabulary_events.sql`, `20261128215500_progress_dashboard.sql`, `20261128220500_vocabulary_import.sql`. Чистый reset только `nuethub-local:55422` применил все 29 миграций проекта. Пять миграций M5 применены после dry run к `NUEThub-staging` (`zugrtquwhgtmksbcmnzd`) без seed.
- Vocabulary закрепляет версию слова и упражнения, проверяет действия по серверным часам и сохраняет отдельные события recall и context. Опубликованный словарь и ответы доступны в пределах доступа и текущего упражнения. Проверка интервалов использует контролируемые даты в SQL-фикстурах.
- Dashboard и Analytics получают данные из проверенных событий. Точность первой попытки считается по паре вопрос и семантическая эпоха. Оценки mocks группируются по формату, виду и знаменателю. Время ответа показывается как ограниченная серверная оценка.
- Node 24.22.3. pgTAP 332/332, включая 64 дополнительные проверки M5. Проверены границы сервисного дня, raw score после коррекции, метка ретейка и сравнение результатов только внутри группы формата, вида и знаменателя. Vitest 28/28. Typecheck, production build, локальные Auth/PKCE/Password recovery с Mailpit и TOTP прошли. `npm audit` сообщил 0 advisories. Secret scanning и проверка обеих сборок прошли.
- Изменённые экраны: `src/app/App.tsx`, `src/features/PathWorkspace.tsx`, `src/features/StaffVocabulary.tsx`, `src/features/vocabulary.tsx`, `src/pages/Dashboard.tsx`, `src/pages/Analytics.tsx`. API и импорт: `src/services/questionImport.ts`, `src/services/supabase/database.ts`, `progress.ts`, `vocabulary.ts`, `vocabularyEditorial.ts` в каталоге адаптеров Supabase.
- Проверки: `supabase/tests/010_exam_engine.test.sql`, `supabase/tests/011_vocabulary_progress.test.sql`, `tests/question-import.test.ts`, `tests/workspace.test.tsx`, `scripts/staging-qa.mjs`, `scripts/test-vocabulary-local.mjs`, `scripts/test-vocabulary-staging.mjs`. Локальные артефакты в `coverage/m5`: `pgTAP.txt`, `auth-local.txt`, `browser.json`, `reset.txt`, `staging-migration.txt`, отчёт аудита, secret scan и снимки экранов.
- Staging доказательства в `coverage/m5/staging-vocabulary.json` и `coverage/m5/staging-grants.json`. Проверены 29 миграций, RLS всех приватных таблиц, закрытые ключи словаря и недоступность Dashboard и старта Vocabulary анонимной роли. Активных временных прав и опубликованных тестовых слов — 0.
- На GitHub по проверенному `origin` есть `main` (`002b1d6`) и `codex/t04` (`7364aba`). Коммиты реализаций M1–M5 локальные. [Hosted GitHub Actions для T04](https://github.com/arystanmuslim2010-creator/NUEThub/actions/runs/46170604565)

## Приёмочные исправления UAT‑01–03

| ID | Изменение | Проверка |
|---|---|---|
| UAT‑01 | Последовательные фазы Vocabulary, статусы, повторение и сохранение прогресса | Локальные Chromium и pgTAP. Staging подтвердил Free и Premium после повторного входа и все четыре результата Premium. |
| UAT‑02 | Источник и лицензия в редакторе и групповом импорте | Vitest, Chromium и staging. Сервер отклоняет неподтверждённые права. |
| UAT‑03 | Стандартный Publish, настройки MFA, усиленная проверка чувствительных действий | Chromium, pgTAP и staging. Старый тестовый фактор удалён, три сессии отозваны. Владелец регистрирует новый фактор в настройках. |

Локально прошли typecheck, Vitest (30), pgTAP (374) и production build. На staging применены две UAT-миграции. Детали, доказательства и инструкция повторной регистрации MFA приведены в [UAT_FIXES.md](UAT_FIXES.md).

Дополнение к UAT‑03. Диалог Publish отдельно сообщает о первом подтверждении сессии и о свежей проверке чувствительных действий. Браузерный сценарий проверяет подсказку до MFA и несколько публикаций после одной проверки в Settings.

### T13 · Students

- Admin и Owner получают постраничный каталог учеников и выбранный профиль после подтверждения MFA-сессии. Поиск работает по имени и email, фильтр использует действующий серверный тариф. Для просмотра обязательна цель поддержки. Аудит сохраняет цель и действие без копии профиля или строки поиска.
- В карточке видны агрегаты практики, Fixed Path, Mock Tests и Vocabulary. Доступ к этому просмотру закрыт для Student, Editor и анонимных запросов. Удалённые записи и действующие аккаунты сотрудников исключены из каталога.
- Owner выдаёт ограниченный по времени Premium и отзывает конкретный ручной грант с причиной и recent MFA. Операции меняют доступ и сохраняют историю обучения. Подписочные права управляются своим источником. Настройки MFA остаются в Settings → Security.
- Миграция `20261129203000_t13_student_support.sql`. Регрессии в `013_student_support.test.sql` и `scripts/test-students.mjs`. Порядок ручной проверки указан в [MANUAL_ACCEPTANCE.md](MANUAL_ACCEPTANCE.md), локальные доказательства в `coverage/t13-students/`.
- Локально прошли typecheck, 30 тестов Vitest, 406 pgTAP и production build. Для ручной приёмки на staging создан подтверждённый `owner@nuet.test`. Пароль доступен локально через Windows DPAPI, первый TOTP регистрируется в Settings → Security.

### URL-маршрутизация Workspace

- Семь разделов Student и восемь разделов Admin получили постоянные URL. Основная страница и прежний вход `/#workspace` сохранены. Неизвестный маршрут или недоступная роль получают соответствующую страницу.
- Ссылки на Practice, Mock и Vocabulary содержат идентификатор серверной сессии. При обновлении и навигации браузера загружается актуальное состояние с проверкой владельца. Выбранная дисциплина Practice Path также сохраняется в URL.
- Прямые ссылки сохраняются при входе. Для Google OAuth и почтовых переходов используется прежний callback и одноразовое восстановление сохранённого маршрута.
- Регрессии маршрутизации в `tests/workspace-routes.test.ts`, `scripts/test-routing-local.mjs` и браузерных сценариях Practice, Mock и Vocabulary. Доказательства в `coverage/workspace-routing/`.

## M6 — Commercial integration, release readiness (T41–T48)

**M6 Dodo Payments TEST принят владельцем 2 декабря 2026 года.** NUEThub Premium стоит 5000 KZT в календарный месяц с налогом, без пробного периода и с отменой в конце оплаченного периода. Шесть миграций и три Edge Functions применены в NUEThub-staging (`zugrtquwhgtmksbcmnzd`). Первый платёж и штатное продление подтверждены на 5000 KZT. Endpoint webhook принимает 25 типов событий. [Архитектура M6](M6_BILLING_ARCHITECTURE.md) · [Итоговый отчёт](M6_TEST_REPORT.md) · [Действия владельца](OWNER_ACTIONS.md)

Подтверждена повторная доставка Dodo TEST после `503`. После полного возврата подписанный webhook перевёл `refund@nuet.test` на Free и сохранил записи Vocabulary. Владелец подтвердил работу Customer Portal. Поддержка Dodo подтвердила фиксированное списание 5000 KZT с налогом и справочный характер USD в портале. Карточный Dispute для KZT-подписки недоступен в Dodo TEST. Реализованный цикл Dispute покрыт изолированной симуляцией. [PR №3](https://github.com/arystanmuslim2010-creator/NUEThub/pull/3)

| Подэтап TEST | Проверено | Осталось |
| --- | --- | --- |
| M6.1 · Billing architecture | Закреплённый оффер, TEST allowlist, отдельный источник Premium, RLS, шесть миграций на staging | — |
| M6.2 · Checkout | TEST-оплата и отказ на 5000 KZT, возврат на Profile, возобновление checkout, параллельные запросы, отклонение подмены оффера и UUID. Текущая проверочная сборка обслуживается локально с NUEThub-staging | — |
| M6.3 · Webhooks | Подписанные события Dodo, сохранение в очереди, защищённый cron, отклонение неподписанного запроса, локальная идемпотентность, реальная повторная доставка Dodo после `503` | — |
| M6.4 · Lifecycle | Выдача Premium, продления, отказ, отмена, возвраты, Free после полного возврата и сохранение истории. Dispute проверен в изоляции | Ограничение Dodo TEST зафиксировано |
| M6.5 · Student и Admin | Платежи и доступ ученика, история под Admin и Owner, права и MFA, ручное открытие Customer Portal, разъяснение поддержки о USD | — |
| M6.6 · Tests | Регрессия M0–M5, frontend, SQL, Deno, проверка подписи staging и CI | Принято 2 декабря 2026 |

| ID | Задача | Критерий приёмки | Статус |
|---|---|---|---|
| T41 | Owner-approved provider offer/price/currency/interval, payment/cancel/refund policy, test merchant | Confirm local recurring support, verified external provider documentation/account; do not activate before authorization | Условия согласованы. Оплата и продление Dodo TEST подтверждены |
| T42 | Implement approved provider adapter + sandbox signed webhooks, checkout, reconciliation | All QA billing tests including out-of-order events and idempotency; no card data; monitored failure/retry; no real charges yet | Сценарии оплаты и возврата проверены через Dodo TEST, Dispute — в изолированной симуляции. Принято владельцем |
| T43 | Content readiness and owner audit | Authentic licensed question corpus, staff review and approved access flags; no synthetic content in prod catalog; source rights documented | Инвентаризация выполнена. Нужны доказательства прав и утверждённый manifest |
| T44 | Privacy/terms/retention/support + auth production config | Owner/qualified review incl youth; validated export/delete, policy versions; verified Google/SMTP/domain/callback settings | Локальный Auth и staging Beta Email проверены. Политики, обработка privacy-заявок и целевой production Auth открыты |
| T45 | Full security, load and accessibility/visual QA | DB actual role/grant tests on staging, no unsafe public API/Storage/bundle keys, performance target measurement, 390/768/1440/Safari/Firefox/Chrome as supported | Аудит и browser smoke пройдены в проверенном объёме. Цели p95 не пройдены, целевой CSP и мобильная доступность открыты |
| T46 | Backups and recovery rehearsal, observability | Restore new isolated DB+storage, compare row/asset/key counts & RLS, ledger, reconcile deleted accounts and billing; documented RPO/RTO/incident runbook | Синтетическая DB + Storage восстановлены локально. Мониторинг staging проверен вручную. Hosted recovery и доставка алертов открыты |
| T47 | CI/CD + deployment plan | Cloudflare Pages separate env local/staging/prod, required VITE_SUPABASE_URL + publishable key/public app URL only, secrets server-side; exact redirects, immutable commit/digests, migration ledger staging matches, prod rollout/rollback owner-approved | PR №3 и Beta развернуты после зелёного CI. Раздельная production-выкладка и её приёмка ожидают решения владельца |
| T48 | Release and acceptance | Owner authorizes go-live including payments; staging sandbox green, production smoke with approved test accounts and no unsanctioned purchases; monitor outage, verify entitlement, remove tests; report exact limitations | Ожидает |

**Final GO gate:** functional QA all critical tests PASS, no Sev0/Sev1; real staging Auth/RLS/billing sandbox and restore verified; approved licensed content/terms/provider/pricing; current official format checked; no production changes until written owner approval. Public paid launch unavailable until T41/T42/T44/T46. Public free beta may be independently approved with billing disabled and appropriate privacy/auth/content/recovery verified.

Доказательства, остаточные риски и порядок дальнейшей выкладки собраны в [Production Readiness Report](PRODUCTION_READINESS_REPORT.md). Действия, требующие участия владельца, перечислены в [OWNER_ACTIONS.md](OWNER_ACTIONS.md).

**Кандидат Performance & Production Hardening.** Локальные цели при 50 клиентах и 10 000 вопросах пройдены. p95 347 мс для каталога и 223 мс для записи профиля. CSP для Pages, контраст в workspace, диагностика 10–200 клиентов, алерт и повторное восстановление проверяются как состав отдельного PR. Целевая production-инфраструктура, внешняя доставка и лицензированный каталог остаются открытыми. [Измерения и результаты кандидата](PERFORMANCE_HARDENING.md)

**Обновление Beta Hardening принято и развёрнуто.** Восстановлена защищённая копия staging и успешно проведена репетиция миграции. На действующем staging применена `20261202001000`, проверены все агрегаты и сохранность данных. [PR №4](https://github.com/arystanmuslim2010-creator/NUEThub/pull/4) слит после зелёного CI. Канонический SHA Beta — `04c0e477c19a94fb3af840cc98994de82009292b`. Браузерная и API-регрессия прошли в описанном объёме. [Финальный чеклист Beta](BETA_HARDENING_CHECKLIST.md)
