# Действия владельца NUEThub

Для приёмки M0–M5 открытых действий владельца нет.

## M1 · T07 · Восстановление пароля и связывание входов

Закрыто 29 ноября 2026. Владелец сменил пароль по письму и вошёл через Email и Google с одним адресом. Проверка NUEThub-staging подтвердила один Auth UUID, один активный профиль и две идентичности. [Проверочная вкладка](http://127.0.0.1:55173/#workspace) · [Настройки redirect URLs](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/auth/url-configuration)

Для повторного прогона используйте `http://127.0.0.1:55173` в том же браузере для запроса письма и перехода по ссылке. Staging-сборка принимает этот origin.

## M6

Webhook Dodo Payments TEST настроен через официальный API. Для повторной настройки или ротации ключа используйте следующие шаги.

1. В [Dodo Payments Dashboard](https://app.dodopayments.com) переключитесь в **Test Mode**. Откройте **Developer → Webhooks → Add endpoint**.
2. Укажите `https://zugrtquwhgtmksbcmnzd.supabase.co/functions/v1/billing-dodo-webhook`. Выберите события из [списка M6](M6_BILLING_ARCHITECTURE.md#события-webhook) и сохраните endpoint.
3. В **Overview** нового endpoint скопируйте signing secret и вставьте его только в [Edge Function Secrets проекта NUEThub-staging](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/functions/secrets) под именем `DODO_PAYMENTS_WEBHOOK_KEY`. Сообщите в чате только о готовности.
4. В TEST Products проверьте NUEThub Premium и условия цены. Для проверки checkout используйте [официальные тестовые карты](https://docs.dodopayments.com/miscellaneous/testing-process). Пароль и ключ подписи должны оставаться в защищённом хранилище.

Live activation требует отдельного разрешения и сверки [чек-листа](M6_LIVE_ACTIVATION_RUNBOOK.md).
