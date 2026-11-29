# Итоговый отчёт NUEThub M0–M5

29 ноября 2026. **M0–M5 приняты.** Проверенный код находится в локальной ветке `codex/m5`. [Журнал задач и критериев](STATUS.md) · [Действия владельца](OWNER_ACTIONS.md)

## Приёмка по этапам

| Этап | Результат | Коммит реализации |
|---|---|---|
| M0 | Аудит архитектуры, порядок миграций, локальное окружение и GitHub Actions | `7364aba` |
| M1 | Auth, роли, RLS, Freemium, квоты, recent MFA, leases и TEST-биллинг. Последняя ручная проверка T07 закрыта. | `bba40e2`, закрытие T07 — `3a9061e` |
| M2 | Банк вопросов, права редактора, версии, импорт, публикация, защищённые медиа и история попыток | `135797b` |
| M3 | Fixed и Adaptive Path, индивидуальные пороги, продолжение сессии и серверный прогресс | `624bce0` |
| M4 | Полный Mock 2 × 30, серверный дедлайн, восстановление на втором устройстве, raw score и выдача ключей после завершения | `f3adc36` |
| M5 | Версии словаря, серверные recall/context, сессии Free и Premium, Dashboard и Analytics из проверенных событий | `b814482` |

## T07 и redirect URLs

Владелец подтвердил получение письма восстановления, смену пароля и успешный вход через Email и Google с тем же адресом. На NUEThub-staging обе идентичности ссылаются на один Auth UUID. Тот же UUID связан с единственным активным профилем NUEThub, дубликатов адреса в Auth нет. Сервер также подтвердил проверенный Google-адрес и OAuth-сессию. В отчёт не включены адрес и UUID. [Проверка общего UUID](../../coverage/final/staging-shared-uuid.json)

Канонический адрес staging preview — `http://127.0.0.1:55173`. Supabase вернул redirect на `/workspace/auth/callback` и `/workspace/auth/callback?flow=recovery` под этим origin. При открытии `http://localhost:55173` клиентская проверка точного `VITE_PUBLIC_APP_URL` останавливает Auth-запрос. Chromium воспроизвёл различие. Текущий Site URL Supabase — `http://localhost:3000`. Внешний redirect из контрольного запроса вернулся к этому Site URL. Настройки оставлены действующими, подтверждение Email включено. [Ответы Auth и сравнение origins](../../coverage/final/staging-redirects.json) · [Документация Supabase](https://supabase.com/docs/guides/auth/redirect-urls)

## Финальная регрессия

| Проверка | Результат |
|---|---|
| Окружение | Docker Engine 29.8.0, Node 24.22.3, Supabase CLI 3.4.0. Чистый reset локальной базы на порту 55422 применил 29 миграций. [Журнал reset](../../coverage/final/local-reset.txt) |
| SQL | 332/332 pgTAP в 11 файлах. Проверены права, квоты, владение, дедлайны, конкурентный доступ, идемпотентность, оценки и аналитика. [Результаты SQL](../../coverage/final/pgTAP.txt) |
| Фронтенд | 28/28 Vitest в 7 файлах, typecheck и production build прошли. [Vitest](../../coverage/final/test.txt) · [Сборка](../../coverage/final/build.txt) |
| Лендинг | Chromium на 1440, 768 и 390 px прошёл пять сцен и обратную прокрутку без обращения к Supabase. При reduced motion все пять сцен доступны в статичной последовательности. Исходники лендинга, CSS и визуальные референсы совпадают с M0. [Результаты](../../coverage/final/landing.json) |
| M1 | Локальные email signup/recovery с Mailpit, PKCE, отзыв токена при выходе, TOTP и гонки записей прошли. TEST-биллинг проверил подпись, повтор и порядок событий, начисление и отзыв доступа после возврата. Флаг TEST-биллинга выключен после проверки. [Auth и TEST-биллинг](../../coverage/final/auth.txt) |
| M2 | Chromium проверил импорт, публикацию после MFA, Free/Premium и возобновление ответа. API проверил защищённые медиа, время жизни ссылки, запрет прямого доступа к Storage и конкурентный повтор. [Банк](../../coverage/final/content.txt) · [Медиа](../../coverage/final/media.txt) |
| M3 | Chromium проверил Fixed, Adaptive, Free/Premium, меньший пул и второе устройство. После прогона банка тест повторён на чистом локальном каталоге, поскольку числовое ожидание зависит от его наполнения. [Practice Path](../../coverage/final/path.txt) |
| M4 | Chromium прошёл полный 60-вопросный Mock с 2/60, тем же дедлайном на втором устройстве, конкурентной записью, повторной отправкой и действующим lease после истечения Premium. Приёмка на staging ранее дала 1/60. [Финальный Mock](../../coverage/final/exam.txt) · [Staging Mock](../../coverage/m4/staging-exam.json) |
| M5 | Chromium проверил черновик, импорт и публикацию слова, Free/Premium, прогресс, тёмную тему и возобновление на другом устройстве. Staging ранее подтвердил одну оценку для двух одновременных запросов и сохранение выданной сессии после downgrade. [Финальный Vocabulary](../../coverage/final/vocabulary.txt) · [Staging Vocabulary](../../coverage/m5/staging-vocabulary.json) |
| Безопасность | Gitleaks не нашёл секретов в истории и отслеживаемых файлах. Проверка bundle прошла. npm audit сообщил 0 известных уязвимостей. [История](../../coverage/final/gitleaks-history.txt) · [Рабочее дерево](../../coverage/final/gitleaks-tree.txt) · [Зависимости](../../coverage/final/npm-audit.json) |

## Состояние GitHub и Supabase

На `NUEThub-staging` (`zugrtquwhgtmksbcmnzd`) совпадают все 29 версий миграций. SHA-256 SQL в рабочем дереве совпадают с файлами, использованными для staging. RLS включён на всех приватных таблицах. Анонимный доступ к Dashboard и старту Vocabulary закрыт. У клиентской роли нет прямого доступа к ключам словаря и планировщику экзаменов. Тестовые слова заархивированы, временные права отозваны. [Реестр миграций и SHA-256](../../coverage/final/staging-migration-ledger.json) · [Проверка прав](../../coverage/final/staging-grants.json)

Ветка `codex/m5` опубликована, открыт PR в `main`. В CI добавлены чистое развёртывание локального Supabase, pgTAP, проверка зависимостей и проверка production bundle. Ранее финальная регрессия была выполнена на локальном checkout и проверенном staging. [PR №2](https://github.com/arystanmuslim2010-creator/NUEThub/pull/2) · [Проверки PR](https://github.com/arystanmuslim2010-creator/NUEThub/pull/2/checks) · [Список изменённых файлов](../../coverage/final/files-M0-M5.txt)

## Ручная приёмка

В NUEThub-staging подготовлены три подтверждённых аккаунта: Student Free, Student Premium и Admin. Premium выдан вручную на 30 дней для приёмки. Публикация через Admin требует recent MFA. На staging размещены 22 Bank-вопроса, два Fixed-этапа, полный 60-вопросный Mock, 30-вопросная секция Mathematics и 14 слов. Контент специально создан для приёмки. Доступы хранятся локально в зашифрованном виде. [Чеклист ручной приёмки](MANUAL_ACCEPTANCE.md) · [Staging preview](http://127.0.0.1:55173/#workspace)

## Готовность к M6

По M0–M5 открытых действий владельца нет. Для начала M6 требуется отдельное разрешение. Коммерческий запуск, рабочий SMTP, провайдер платежей и проверки выпуска входят в последующий этап.
