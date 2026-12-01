# M6 · Dodo Payments TEST

## Данные и доступ

Используются существующие `billing_offers`, `provider_customers`, `checkout_attempts`, `subscriptions`, `billing_events`, `payment_records`, `entitlement_grants` и `audit_logs`. Отдельные таблицы нужны для возвратов и споров по платежу и для списка допущенных TEST-аккаунтов. Тестовые внешние идентификаторы ограничены уникальными индексами. RLS отделяет роль Dodo от старого синтетического драйвера. Для Dodo действует отдельный тип entitlement. Ручные гранты и учебная история остаются независимыми.

При создании checkout Edge Function проверяет JWT через Supabase Auth и активный аккаунт, затем получает продукт и итоговую цену у Dodo. Единственная открытая заявка на аккаунт защищена блокировкой и уникальным индексом. При неоднозначном ответе заявка остаётся на проверке. Сервис не повторяет POST, пока есть риск создать второй checkout. Если провайдер ещё не присвоил платёж и не подтвердил завершение сессии, интерфейс предлагает продолжить сохранённый checkout. Ссылка возвращает пользователя в Profile, где интерфейс читает серверное состояние.

Webhook проверяет Standard Webhooks на исходном теле с допуском 300 секунд. Ожидаемый business определяется из отдельного TEST-ключа и закреплённого продукта. Подписанное событие подтверждается после записи идентификатора, хеша и ссылки на ресурс. Очередь выдаёт lease с токеном и повторяет ошибки с задержкой. Worker запрашивает авторитетные подписки и платежи, сверяет Auth UUID, checkout, бизнес, продукт, сумму и валюту, затем обновляет журнал, транзакции и доступ в одной транзакции.

Оплаченный период берётся из `service_periods` подтверждённого платежа. Валюта подписки у Dodo фиксируется после первой успешной оплаты. Для выполнения условий оффера проверяются сумма и валюта каждого подтверждённого платежа. Ошибка продления и плановая отмена оставляют текущий оплаченный период. Подтверждённый полный возврат либо незакрытый или проигранный спор блокируют соответствующий оплаченный период. Частичный возврат сохраняет доступ. Выигранный или отменённый спор позволяет восстановить доступ до исходной даты. Эта TEST-политика подлежит утверждению перед Live. Сервис использует календарь провайдера и только штатное автопродление Dodo. [Документация Dodo по подпискам](https://docs.dodopayments.com/developer-resources/subscription-integration-guide#key-things-to-know-about-subscription-billing)

Dodo может создать нулевую авторизацию при смене способа оплаты. Worker сверяет явный признак авторизации и отсутствие оплаченного периода в ответе Dodo API. Подтверждённая авторизация остаётся в техническом журнале. Она не появляется как списание в истории и не выдаёт Premium.

## События webhook

Endpoint TEST `https://zugrtquwhgtmksbcmnzd.supabase.co/functions/v1/billing-dodo-webhook`

| Группа | События |
| --- | --- |
| Payment | `payment.succeeded`, `payment.failed`, `payment.processing`, `payment.cancelled` |
| Subscription | `subscription.active`, `subscription.updated`, `subscription.past_due`, `subscription.on_hold`, `subscription.paused`, `subscription.unpaused`, `subscription.renewed`, `subscription.plan_changed`, `subscription.update_payment_method`, `subscription.cancelled`, `subscription.failed`, `subscription.expired` |
| Refund | `refund.succeeded`, `refund.failed` |
| Dispute | `dispute.opened`, `dispute.challenged`, `dispute.accepted`, `dispute.cancelled`, `dispute.expired`, `dispute.won`, `dispute.lost` |

[Webhooks](https://docs.dodopayments.com/developer-resources/webhooks) · [Каталог событий](https://docs.dodopayments.com/developer-resources/webhooks/intents/webhook-events-guide) · [Checkout](https://docs.dodopayments.com/api-reference/checkout-sessions/create)

Dodo TEST по ответу поддержки не генерирует карточный dispute webhook для KZT-подписки. Для проверки используется изолированная симуляция с локальным ключом и отдельными данными PostgreSQL. `dodo wh trigger` генерирует неподписанные примеры. Настройки staging требуют действительную подпись Dodo для всех событий. [Проверки M6](M6_TEST_REPORT.md#изолированная-симуляция-dispute)

## Переменные среды

| Переменная | Назначение |
| --- | --- |
| `DODO_PAYMENTS_API_KEY` | Только ключ TEST в Edge Secrets |
| `DODO_PAYMENTS_PRODUCT_ID` | `pdt_0Nszpl7eew4DAKOUbfZ3J` |
| `DODO_PAYMENTS_ENVIRONMENT` | `test_mode` |
| `DODO_PAYMENTS_WEBHOOK_KEY` | Standard Webhooks signing secret TEST endpoint |
| `NUETHUB_DODO_MODE` | `local` либо `staging`, с проверкой Supabase URL |
| `NUETHUB_DODO_APP_ORIGIN` | Проверочный origin `http://127.0.0.1:55179` |
| `NUETHUB_DODO_RECONCILE_KEY` | Случайный ключ задания reconciliation, передаваемый в `x-nuet-reconcile-key` |

Функции `billing-dodo`, `billing-dodo-webhook` и `billing-dodo-reconcile` используют встроенные Supabase secrets. В NUEThub-staging задание `nuethub-dodo-test-reconcile` вызывает защищённый endpoint каждые пять минут через `pg_cron` и `pg_net`. Токен читается из Vault по имени `nuethub_m6_dodo_reconcile`. При ротации обновите запись Vault и `NUETHUB_DODO_RECONCILE_KEY` в Edge Secrets. Клиент видит только публичный Supabase ключ, разрешённые hosted URLs и собственные статусы.

## Миграции

- `20261129204000_m6_dodo_foundation.sql` — модель, RLS, оффер и отдельный TEST entitlement.
- `20261129205000_m6_dodo_billing_api.sql` — резервирование checkout, надёжная очередь и разрешённые проекции.
- `20261129210000_m6_dodo_reconciliation.sql` — атомарное согласование статуса и доступа.
- `20261129211000_m6_billing_management.sql` — reconciliation, платёж без подписки, Owner MFA и аудит.
- `20261129212000_m6_card_authorizations.sql` — отдельная классификация нулевых авторизаций и обработка их записей без удаления данных.
- `20261129213000_m6_paid_through_projection.sql` — Profile и Admin показывают дату действующего Dodo entitlement после полного возврата более позднего платежа. Миграция применена и проверена в NUEThub-staging.
