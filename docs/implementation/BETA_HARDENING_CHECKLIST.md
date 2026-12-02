# NUEThub · Приёмка обновления Beta

Результаты Production Hardening и локальные цели производительности утверждены владельцем 2 декабря 2026. Обновление касается существующей [Beta](https://nuethub.pages.dev) и отдельного проекта `NUEThub-staging` (`zugrtquwhgtmksbcmnzd`). Условия коммерческого запуска ведутся отдельно.

## Допуск и сохранность staging

- [x] [PR №4](https://github.com/arystanmuslim2010-creator/NUEThub/pull/4) прошёл frontend и database CI на `670b96bf105b11e5a479ba50368ad429ec742bea`. [CI PR](https://github.com/arystanmuslim2010-creator/NUEThub/actions/runs/46814627095)
- [x] Dry-run показал ровно одну миграцию `20261202001000_production_performance.sql`. Подтверждены PostgreSQL 17.12, действующее членство роли миграций и отсутствие конфликтующего ожидания перед применением.
- [x] Схема и данные staging сохранены двумя логическими копиями. Зафиксированы SHA-256, проверено дешифрование. Архив закрыт ACL и Windows DPAPI для текущего пользователя. В дамп входят состояние Auth, приложение, метаданные Storage и ledger. В staging числилось 0 объектов Storage. Копирование файлов для среды с непустым bucket остаётся отдельным шагом. [Резервные копии Supabase](https://supabase.com/docs/guides/platform/backups)
- [x] Снимок восстановлен в автономную PostgreSQL без сервисов Auth, почты, cron и платёжных интеграций. Совпали все проверенные количества и контрольные суммы. Репетиция миграции заняла около 200 мс после восстановления. В откатываемой локальной транзакции архивирование сократило агрегат с 23 до 22 и сохранило точное соответствие исходной выборке.
- [x] На staging применена одна миграция без seed и изменений Vault. В ledger 40 версий. Все 3 группы и 23 опубликованных вопроса Bank совпали с каноническим запросом. Включены RLS и три триггера, оба индекса валидны. Прямой доступ к агрегатам запрещён `anon` и `authenticated`.
- [x] Сохранились 42 аккаунта, 41 профиль, 182 вопроса, 184 ключа, 19 слов, 28 попыток Practice, 9 секций Mock, 236 событий Vocabulary и 7 платежей TEST. Проверенные до и после отпечатки совпали. Существующие учебные и тестовые данные сохранены.
- [x] Старый frontend совместим с обновлённой базой. Для Free и Premium совпали элементы каталога, фасеты, курсор и сверяемая история Practice, Mock и Vocabulary. Анонимный и прямой приватный доступ, попытка изменить роль и недопустимый часовой пояс отклонены.
- [x] PR слит в `main` после подтверждения staging. Merge SHA `04c0e477c19a94fb3af840cc98994de82009292b`.

## Beta после выкладки

- [x] Frontend и database CI на merge SHA прошли. Канонический Cloudflare deployment `fa69119c-6a21-48a1-a948-87b30a561e07` подтверждён по точному SHA. При включённых настройках Git-интеграции автоочередь не появилась. Штатная Git-сборка `main` запущена через API после зелёного CI. Настройки Cloudflare сохранены. [CI main](https://github.com/arystanmuslim2010-creator/NUEThub/actions/runs/46816453171)
- [x] HTTPS, Profile, Admin Students и оба Auth callback отвечают `200` с применяемой CSP. Действительный Supabase origin разрешён. В каждом из девяти сочетаний Chromium/Firefox/WebKit и 390/768/1440 px заблокирован проверочный inline-скрипт. Сканированы 21 опубликованный JS-чанк, приватных маркеров не обнаружено.
- [x] Email-вход проверен существующими аккаунтами Free, Premium, Owner и участником TEST. Прошли 7 маршрутов Student и 8 Admin, прямые ссылки, reload, Back/Forward и отказ Student в Admin. Google передаёт точный HTTPS callback и PKCE S256. Полный вход через Google отложен до контрольного прохода владельца.
- [x] Free/Premium вернули те же 23 Bank-вопроса, фасеты, курсоры и историю. Student получил `PERMISSION_DENIED`, Owner без recent MFA — `MFA_REQUIRED` на вызов защищённой операции без целевого аккаунта. На публичной Beta у допущенного ученика и Owner нет TEST-платёжного интерфейса и запросов к нему. Checkout получил `403`, неподписанный webhook получил `401 INVALID_SIGNATURE`.
- [x] Пробы HTTPS и Supabase Auth отвечают `200`. Агрегаты мониторинга staging обработаны, при проверке сигналов не было. Нагрузка на staging и публичную Beta не подавалась.

## Что остаётся у владельца

- [ ] Ручной контроль на iPhone/iPad Safari с VoiceOver, полный Google вход по новому Beta-коммиту и при необходимости контроль доставки Email/recovery на рабочий адрес.
- [ ] Решения по будущему лицензированному коммерческому каталогу, политике данных и трём юридическим текстам. Текущие UAT-данные остаются доступны для тестов.
- [ ] Подтверждение отдельной production-среды, домена, SMTP, Google credentials, переносимого зашифрованного хранения и канала внешнего дежурного. Отдельная команда на коммерческий запуск и Dodo Live требуется после приёмки.

[Пошаговые действия владельца](OWNER_ACTIONS.md) · [Настройка окружений](PRODUCTION_CONFIGURATION.md) · [Результаты нагрузки в изоляции](PERFORMANCE_HARDENING.md)

Локальные доказательства в `coverage/readiness/` включают `staging-backup-proof.json`, `staging-rollout-local-restore.json`, `staging-rollout-rehearsal.json`, `staging-rollout-confirmed.json`, `hardening-beta-merge.json`, `hardening-beta-deployment.json`, `beta-rollout-browser.json`, `beta-rollout-security.json`, `beta-rollout-bundle.json`, `beta-rollout-api.txt`, `beta-rollout-mfa.json` и `beta-rollout-health.json`. Зашифрованная копия хранится отдельно от Git. Временная расшифрованная локальная база удалена после сверки.
