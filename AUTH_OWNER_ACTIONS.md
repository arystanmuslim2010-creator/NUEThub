# NUEThub Auth · действия владельца

## Проверочный стенд

Текущий публичный адрес Beta — `https://nuethub.pages.dev`. Он использует `zugrtquwhgtmksbcmnzd`. Настройки Auth и шаблоны действуют сразу на весь проект Supabase. Для безопасной проверки этой ветки выделите отдельный проект Supabase и закрытый HTTPS origin либо отдельно согласуйте время и порядок переключения общего проекта после выпуска совместимой сборки. Отправку через Brevo и Google нужно проверять с выделенными тестовыми адресами. [Матрица окружений](docs/implementation/AUTH_INTEGRATION.md)

## Brevo и Supabase

1. В Brevo откройте **Settings → Senders, Domains & Dedicated IPs**. Добавьте домен NUEThub, внесите выданные Brevo DNS-записи и дождитесь подтверждения. Добавьте выделенный адрес отправителя и завершите его проверку. Сохраните настроенную политику DMARC домена. [Документация Brevo](https://help.brevo.com/hc/en-us/articles/12163873383186-Authenticate-your-domain-with-Brevo)
2. Откройте **Settings → SMTP & API → SMTP → Generate a new SMTP key**. Создайте отдельный ключ для стенда NUEThub. Сохраните ключ в своём хранилище. Скопируйте **SMTP login**, показанный в этой вкладке. [Создание SMTP-ключа](https://help.brevo.com/hc/en-us/articles/7959631848850-Create-and-manage-your-SMTP-keys)
3. В выделенном проекте Supabase откройте **Authentication → Emails → SMTP Settings** и включите custom SMTP. Введите подтверждённый адрес, имя `NUEThub`, хост `smtp-relay.brevo.com`, порт `587` с STARTTLS, SMTP login и созданный SMTP key как пароль. Проверьте ограничения отправителя и текущий лимит email. Отключите переписывание ссылок в транзакционных письмах и оставьте обязательное подтверждение email и подтверждение изменения адреса через оба ящика. [Brevo SMTP](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP) · [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
4. После развёртывания совместимой сборки на стенде проверьте `/workspace/auth/confirm`, точный Site URL и HTTPS-адрес `/auth-assets/nuethub-logo.png`. Откройте **Authentication → Emails → Templates**. Сохраните предыдущие темы и тела. Вставьте четыре файла из [каталога шаблонов](supabase/templates/). При откате сначала восстановите старые шаблоны. Переиздайте ссылки, выданные для новой страницы подтверждения.

## Google Cloud

1. Откройте **Google Auth Platform → Branding / Audience**. Используйте настройки NUEThub, адрес поддержки и тестовую аудиторию. Для режима Testing добавьте разрешённый Google-адрес владельца или тестировщика.
2. В **Clients → Create client → Web application** создайте отдельный клиент NUEThub. В **Authorized JavaScript origins** введите точный origin тестируемой сборки. В **Authorized redirect URIs** введите `https://<ref-проверочного-проекта>.supabase.co/auth/v1/callback`. Для существующего NUEThub-staging точный provider URI — `https://zugrtquwhgtmksbcmnzd.supabase.co/auth/v1/callback`. В Supabase отдельно укажите URL приложения из матрицы окружений. [Настройка Google в Supabase](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
3. В **Supabase → Authentication → Sign In / Providers → Google** включите провайдер и вставьте Client ID и Client Secret. Сохраните настройку проверки email провайдера. Client Secret и SMTP key передаются только через консоли или согласованное хранилище.

## Что подтвердить для приёмки

- Сообщите URL закрытой сборки, идентификатор выделенного проекта и готовность отправителя и Google-клиента. Для production отдельно согласуйте URL приложения, проект и отправителя.
- На разрешённом адресе пройдите регистрацию с паролем, повторную отправку, подтверждение и восстановление. Убедитесь, что письма приходят в реальный ящик и кнопки открывают ожидаемый origin. Для recovery используйте тот же браузер, в котором запросили письмо.
- После входа сохраните профиль и выполните учебный шаг. Выйдите и войдите через Google тем же подтверждённым адресом. В Supabase **Authentication → Users** сверяйте тот же UUID и Email/Google identities. В приложении проверьте тот же профиль и сохранённый учебный шаг. Повторите вход паролем и обновление страницы. Выполняйте сверку на синтетическом аккаунте.
