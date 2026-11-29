# Действия владельца NUEThub

Для приёмки M0–M5 открытых действий владельца нет.

## M1 · T07 · Восстановление пароля и связывание входов

Закрыто 29 ноября 2026. Владелец сменил пароль по письму и вошёл через Email и Google с одним адресом. Проверка NUEThub-staging подтвердила один Auth UUID, один активный профиль и две идентичности. [Проверочная вкладка](http://127.0.0.1:55173/#workspace) · [Настройки redirect URLs](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/auth/url-configuration)

Для повторного прогона используйте `http://127.0.0.1:55173` в том же браузере для запроса письма и перехода по ссылке. Staging-сборка принимает этот origin.

## M6

Владелец подтвердил открытие Customer Portal для `billing@nuet.test` в обычном браузере. При повторной проверке откройте [Profile](http://127.0.0.1:55179/workspace/profile) и нажмите **Manage payment method**.

Пароль открывается локальным окном Windows под тем же профилем, который запустил Codex.

```powershell
powershell.exe -NoProfile -File C:\NUEThub\coverage\uat-access\Show-UatPassword.ps1 -Role billing
```

Ручной Replay можно использовать для повторной приёмки. Автоматический повтор от Dodo TEST уже подтверждён. В **Test Mode → Developer → Webhooks → Logs** найдите доставленное `payment.succeeded` для `billing@nuet.test` на endpoint NUEThub-staging, откройте попытку и нажмите **Replay**. [Официальная инструкция Replay](https://docs.dodopayments.com/developer-resources/webhooks#replaying-and-recovering-messages)

Возврат остатка 4000 KZT через TEST Dashboard подтверждён подписанным webhook и сверкой staging. Для валюты портала передайте поддержке Dodo, что `Subscription.currency` равна `USD`, а `Payment.currency` первого платежа и штатного продления равна `KZT`, при явно заданной `billing_currency=KZT` в checkout. Идентификаторы TEST-подписки и платежа можно передать через официальный канал поддержки. [Отчёт о сверке](M6_TEST_REPORT.md)

Для подтверждения спора нужен сценарий со стороны Dodo для тестовой карточной подписки в KZT. В открытой документации спор для KZT-карты не описан. Опубликованные примеры через ACH и SEPA используют другие валюты, а ACH требует разового платежа. Перед закрытием этого пункта запросите в поддержке Dodo способ инициировать спор по согласованному TEST-продукту. [Тестовые сценарии Dodo](https://docs.dodopayments.com/miscellaneous/testing-process)

Webhook Dodo Payments TEST настроен через официальный API. Для повторной настройки или ротации ключа используйте следующие шаги.

1. В [Dodo Payments Dashboard](https://app.dodopayments.com) переключитесь в **Test Mode**. Откройте **Developer → Webhooks → Add endpoint**.
2. Укажите `https://zugrtquwhgtmksbcmnzd.supabase.co/functions/v1/billing-dodo-webhook`. Выберите события из [списка M6](M6_BILLING_ARCHITECTURE.md#события-webhook) и сохраните endpoint.
3. В **Overview** нового endpoint скопируйте signing secret и вставьте его только в [Edge Function Secrets проекта NUEThub-staging](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/functions/secrets) под именем `DODO_PAYMENTS_WEBHOOK_KEY`. Сообщите в чате только о готовности.
4. В TEST Products проверьте NUEThub Premium и условия цены. Для проверки checkout используйте [официальные тестовые карты](https://docs.dodopayments.com/miscellaneous/testing-process). Пароль и ключ подписи должны оставаться в защищённом хранилище.

Live activation требует отдельного разрешения и сверки [чек-листа](M6_LIVE_ACTIVATION_RUNBOOK.md).
