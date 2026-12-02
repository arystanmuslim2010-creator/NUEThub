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

Возврат остатка 4000 KZT через TEST Dashboard подтверждён подписанным webhook и сверкой staging. Поддержка Dodo подтвердила справочный характер USD в Customer Portal, отсутствие настройки валюты отображения и фиксированное списание 5000 KZT с налогами. [Отчёт о сверке](M6_TEST_REPORT.md)

Поддержка Dodo подтвердила ограничение TEST для карточного Dispute в KZT. Цикл проверен в изолированной симуляции. На staging проверка подписи включена. Владелец принял результаты M6 TEST и ограничение по Dispute 2 декабря 2026 года. Изменения доступны в [PR №3](https://github.com/arystanmuslim2010-creator/NUEThub/pull/3). [Тестовые сценарии Dodo](https://docs.dodopayments.com/miscellaneous/testing-process)

Webhook Dodo Payments TEST настроен через официальный API. Для повторной настройки или ротации ключа используйте следующие шаги.

1. В [Dodo Payments Dashboard](https://app.dodopayments.com) переключитесь в **Test Mode**. Откройте **Developer → Webhooks → Add endpoint**.
2. Укажите `https://zugrtquwhgtmksbcmnzd.supabase.co/functions/v1/billing-dodo-webhook`. Выберите события из [списка M6](M6_BILLING_ARCHITECTURE.md#события-webhook) и сохраните endpoint.
3. В **Overview** нового endpoint скопируйте signing secret и вставьте его только в [Edge Function Secrets проекта NUEThub-staging](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/functions/secrets) под именем `DODO_PAYMENTS_WEBHOOK_KEY`. Сообщите в чате только о готовности.
4. В TEST Products проверьте NUEThub Premium и условия цены. Для проверки checkout используйте [официальные тестовые карты](https://docs.dodopayments.com/miscellaneous/testing-process). Пароль и ключ подписи должны оставаться в защищённом хранилище.

Live activation требует отдельного разрешения и сверки [чек-листа](M6_LIVE_ACTIVATION_RUNBOOK.md).

## Production readiness · открытые решения владельца

Приёмка M6 TEST закрыта 2 декабря 2026. [Единый отчёт о готовности](PRODUCTION_READINESS_REPORT.md)

1. **Контент.** Передайте редактору подтверждённый список версий Question Bank, Practice Path, Mock Tests и Vocabulary. Для публикации нужны источник, правообладатель, основание использования, тариф и назначенный проверяющий. Утвердите manifest после проверки. Существующие UAT-версии сохраняются в staging.
2. **Правовые условия и обращения.** Назначьте ответственного за privacy, обращения и поддержку. Согласуйте версии Terms/Privacy, правила для несовершеннолетних, сроки хранения и удаления, безопасную выдачу экспорта и порядок рассмотрения возвратов. Укажите контакты поддержки и внутренние сроки ответа. После согласования необходим контрольный экспорт и удаление тестового пользователя в изолированном окружении.
3. **Окружение и домен.** Сообщите утверждённый production HTTPS origin и допустимый бюджет. Для утверждённого отдельного проекта предоставьте роль, достаточную для настройки Pages/Supabase, доступа к метаданным, размещения серверных секретов и согласованного rehearsal. Если требуется коммерческий ресурс, отдельно утвердите его до создания. Продолжайте бесплатную Beta по текущему адресу.
4. **Google и Email.** После выбора production домена откройте Google Auth Platform, выберите выделенный Web Client, добавьте точный HTTPS origin и Supabase callback production. В Supabase → Authentication → URL Configuration укажите Site URL и два точных приложения callback, включая вариант `?flow=recovery`. Включите подтверждение Email и TOTP. Выделите подписанный SMTP sender с SPF/DKIM/DMARC, настройте SMTP в Supabase Secrets/Authentication и согласуйте лимиты. В финале один разрешённый адрес должен завершить подтверждение Email, recovery и Google, после чего оператор сверит один Auth UUID. Передавайте ключи только через хранилище соответствующего сервиса.
5. **Дежурство и резервные копии.** Назначьте основной и резервный контакт для ошибок, webhook, очереди и недоступности. Укажите разрешённый канал доставки и согласуйте RPO/RTO. Разрешите контрольный вывод зашифрованного бэкапа и изолированное восстановление DB и Storage с временными read-only доступами. Для проверки уведомлений согласуйте тестовый канал и подтвердите получение. [Процедура и пороги](PRODUCTION_READINESS_REPORT.md#t46--backup-восстановление-и-мониторинг)
6. **Мобильная приёмка.** Если доступен iPhone/iPad, пройдите в Safari вход, прямой Profile, перезагрузку, экранную клавиатуру, мок и Vocabulary. Включите VoiceOver и проверьте подписи, фокус и диалоги. Результаты укажите с версией iOS и Safari. Playwright WebKit уже прошёл общие публичные сценарии.
7. **Решение о запуске.** После повторного прохождения ворот T43–T47 подтвердите применение production-конфигурации отдельной командой. Разрешение на Live Mode и реальные платежи требуется отдельно. [Условия Live activation](M6_LIVE_ACTIVATION_RUNBOOK.md)

## Обновление Production Hardening

- Передайте черновики Terms of Service, Privacy Policy и Refund Policy на юридическую проверку и заполните отмеченные поля. В частности, подтвердите реквизиты, процесс для несовершеннолетних, местонахождение и передачу данных, сроки хранения, условия возврата и контакты. [Черновики](LEGAL_DRAFTS.md)
- Для коммерческого каталога утвердите manifest. На действующей Beta защищённые пользовательские маршруты обслуживают учебные UAT-фикстуры, включая вопросы, этапы, пробники и Vocabulary. Существующие записи сохраняются до отдельного решения о переносе или архивировании. [Проверка каталога](../../scripts/release-catalog.sql)
- Для финальной приёмки утвердите отдельный целевой проект и домен, выделенный SMTP, учётные данные Google, хранилище зашифрованных копий и канал дежурного. Для канала требуется HTTPS endpoint с защищённым токеном и ответственный за подтверждение тестовой доставки. Не передавайте секреты в чат. [Настройка Auth, SMTP, backup и alerts](PRODUCTION_CONFIGURATION.md)
