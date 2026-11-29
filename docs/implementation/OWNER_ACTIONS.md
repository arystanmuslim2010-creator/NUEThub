# Действия владельца NUEThub

Для приёмки M0–M5 открытых действий владельца нет.

## M1 · T07 · Восстановление пароля и связывание входов

Закрыто 29 ноября 2026. Владелец сменил пароль по письму и вошёл через Email и Google с одним адресом. Проверка NUEThub-staging подтвердила один Auth UUID, один активный профиль и две идентичности. [Проверочная вкладка](http://127.0.0.1:55173/#workspace) · [Настройки redirect URLs](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/auth/url-configuration)

Для повторного прогона используйте `http://127.0.0.1:55173` в том же браузере для запроса письма и перехода по ссылке. Staging-сборка принимает этот origin.

## M6

Откройте [проверочный Profile](http://127.0.0.1:55179/workspace/profile) в обычном браузере, войдите как `billing@nuet.test` и нажмите **Manage payment method**. Подтвердите, что видны подписка и управление способом оплаты. Автоматизированный Chromium открыл ссылку TEST, затем Vercel вернул код проверки браузера 21.

Пароль открывается локальным окном Windows под тем же профилем, который запустил Codex.

```powershell
powershell.exe -NoProfile -File C:\NUEThub\coverage\uat-access\Show-UatPassword.ps1 -Role billing
```

Ручной Replay можно использовать для повторной приёмки. Автоматический повтор от Dodo TEST уже подтверждён. В **Test Mode → Developer → Webhooks → Logs** найдите доставленное `payment.succeeded` для `billing@nuet.test` на endpoint NUEThub-staging, откройте попытку и нажмите **Replay**. [Официальная инструкция Replay](https://docs.dodopayments.com/developer-resources/webhooks#replaying-and-recovering-messages)

В Dodo **Test Mode** откройте детали единственного платежа `refund@nuet.test` на 5000 KZT. В нём должен быть подтверждённый возврат 1000 KZT. Если **Initiate Refund → Partial refund** показывает остаток ровно 4000 KZT и нет незавершённого возврата, попробуйте вернуть этот остаток. Сообщите итоговый статус или текст ошибки. В случае отказа передайте поддержке Dodo идентификатор этого тестового платежа и время запроса через официальный канал поддержки. [Правила Dodo для возвратов](https://docs.dodopayments.com/features/transactions/refunds)

Для подтверждения спора нужен сценарий со стороны Dodo для тестовой карточной подписки в KZT. В открытой документации спор для KZT-карты не описан. Опубликованные примеры через ACH и SEPA используют другие валюты, а ACH требует разового платежа. Перед закрытием этого пункта запросите в поддержке Dodo способ инициировать спор по согласованному TEST-продукту. [Тестовые сценарии Dodo](https://docs.dodopayments.com/miscellaneous/testing-process)

Webhook Dodo Payments TEST настроен через официальный API. Для повторной настройки или ротации ключа используйте следующие шаги.

1. В [Dodo Payments Dashboard](https://app.dodopayments.com) переключитесь в **Test Mode**. Откройте **Developer → Webhooks → Add endpoint**.
2. Укажите `https://zugrtquwhgtmksbcmnzd.supabase.co/functions/v1/billing-dodo-webhook`. Выберите события из [списка M6](M6_BILLING_ARCHITECTURE.md#события-webhook) и сохраните endpoint.
3. В **Overview** нового endpoint скопируйте signing secret и вставьте его только в [Edge Function Secrets проекта NUEThub-staging](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/functions/secrets) под именем `DODO_PAYMENTS_WEBHOOK_KEY`. Сообщите в чате только о готовности.
4. В TEST Products проверьте NUEThub Premium и условия цены. Для проверки checkout используйте [официальные тестовые карты](https://docs.dodopayments.com/miscellaneous/testing-process). Пароль и ключ подписи должны оставаться в защищённом хранилище.

Live activation требует отдельного разрешения и сверки [чек-листа](M6_LIVE_ACTIVATION_RUNBOOK.md).
