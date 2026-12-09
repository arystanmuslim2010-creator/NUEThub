# AUTH Integration · NUEThub

## Аудит до изменений

Первоначальная рабочая копия `C:/Projects/AXIOM-ACTIVE` стоит на `8bc181e` от 28 ноября. Более свежая локальная ветка `C:/Projects/AXIOM-NARYQ` стоит на `9b0a9c1` от 5 декабря, её локальный `origin/main` — `2d1cc78` от 30 ноября. `8bc181e` является предком актуальной рабочей ветки. `C:/Projects/AXIOM` старше, а `AXIOM-AUDIT-EXPORT` представляет собой экспорт без ревизии Git.

| Область | Что найдено в AXIOM-NARYQ | Как используется в NUEThub |
| --- | --- | --- |
| Google, callback, PKCE | `src/app/auth.tsx` использует Supabase Auth, выбор Google-аккаунта, фиксированный callback приложения, PKCE и проверку адреса возврата. | Текущий SDK NUEThub передаёт S256 для OAuth, обрабатывает одноразовый код и восстанавливает разрешённый маршрут. |
| Подтверждение, resend, recovery | `supabase/templates/confirmation.html` открывает страницу с одноразовым токеном во фрагменте. Подтверждение начинает пользователь. Recovery использует PKCE и связывается с идентификатором сессии, включая reload. | То же явное подтверждение и отдельное восстановление. Изменение пароля использует bearer конкретной recovery-сессии. |
| Сессия и защищённые маршруты | Контекст Auth подписан на события SDK и изолирует сессии по аккаунтам. Защищённые запросы проверяются сервером. | Сохраняются собственный `account_bootstrap`, серверные RLS и Admin MFA. |
| SMTP, staging и production | `docs/release/AUTH_LOGIN_UX.md`, `PRODUCTION_ROLLOUT_APPROVAL.md`, `RUNBOOK.md` и `scripts/verify-staging-auth.mjs` описывают локальный Mailpit, Brevo STARTTLS, isolated staging, точные редиректы и проверку провайдера. | Общая архитектура применяется с отдельными проектом, отправителем и учётными данными NUEThub. Правила приглашений и роли AXIOM в NUEThub не переносятся. |
| Связывание | В AXIOM вход используется через GoTrue с Google. Связывание подтверждённого одинакового адреса выполняет Supabase Auth. | Клиентский код NUEThub не сливает профили. M1 уже зафиксировал исторический реальный результат на NUEThub-staging — один UUID, два способа входа, один активный профиль. Повторная квалификация этой ревизии выполняется отдельным прогоном. |

Источники по настройкам и поведению провайдера. [Google OAuth](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) · [Автоматическое связывание](https://supabase.com/docs/guides/auth/auth-identity-linking) · [Прежняя приёмка M1](STATUS.md)

## Окружения и точные URL

| | Local | Существующие staging / Beta | Production, после утверждения |
| --- | --- | --- | --- |
| Origin приложения / Site URL | `http://127.0.0.1:5173` | `https://nuethub.pages.dev` — публичный origin. Историческое значение Site URL в записи M1 отличается. Перед изменением перепроверьте панель и используйте origin совместимой закрытой сборки на выделенном QA-проекте. | Утверждённый HTTPS origin, ещё не выбран |
| Supabase URL | `http://127.0.0.1:55421` | `https://zugrtquwhgtmksbcmnzd.supabase.co` | `https://<production-project-ref>.supabase.co` |
| Google JavaScript origin | `http://127.0.0.1:5173`, если отдельный локальный клиент разрешён. Для локальной сборки, подключённой к staging, используйте `http://127.0.0.1:55173`. | `https://nuethub.pages.dev`. Для нового закрытого стенда добавьте его точный HTTPS origin в выделенный Google-клиент. | Утверждённый production origin |
| Google redirect URI / Supabase callback | `http://127.0.0.1:55421/auth/v1/callback` при использовании локального Supabase. При подключении к staging используйте callback этого проекта. | `https://zugrtquwhgtmksbcmnzd.supabase.co/auth/v1/callback` | `https://<production-project-ref>.supabase.co/auth/v1/callback` |
| Supabase redirect allowlist приложения | `http://127.0.0.1:5173/workspace/auth/callback` и `http://127.0.0.1:5173/workspace/auth/callback?flow=recovery`. Локальный конфиг также разрешает две точные записи на 55173. | `https://nuethub.pages.dev/workspace/auth/callback` и `https://nuethub.pages.dev/workspace/auth/callback?flow=recovery`. Для существующей разрешённой loopback-проверки используются эти же суффиксы под `http://127.0.0.1:55173`. | Две записи под утверждённым HTTPS origin, с суффиксами `/workspace/auth/callback` и `/workspace/auth/callback?flow=recovery` |
| Email | Mailpit `http://127.0.0.1:55424` | Настройка выделенного стенда в [AUTH_OWNER_ACTIONS.md](../../AUTH_OWNER_ACTIONS.md). Общий Beta-проект сохраняет действующий контур. | Свой подтверждённый отправитель и SMTP key |

`VITE_PUBLIC_APP_URL` в каждой сборке соответствует её origin. Email templates `confirmation`, `invite` и `email_change` открывают фиксированную `/workspace/auth/confirm` от `SiteURL` и расходуют токен после нажатия. Recovery сохраняет `ConfirmationURL` и PKCE verifier исходного браузера. Прежние PKCE-письма продолжают обрабатываться существующим callback, если их код ещё действителен. Публичные preview wildcard не нужны. [Шаблоны Supabase](https://supabase.com/docs/guides/auth/auth-email-templates) · [Точные redirects](https://supabase.com/docs/guides/auth/redirect-urls)

Шаблоны используют оригинальный логотип PNG по постоянному адресу `/auth-assets/nuethub-logo.png` под `SiteURL`. Для локального теста экспортируйте предоставленный WebP в PNG в игнорируемый каталог `public/auth-assets`. Для размещения оригинала на HTTPS используйте отдельно одобренный источник изображения. Текстовое имя в alt доступно в клиентах, блокирующих внешние изображения.

## Локальное повторение

Для браузерного теста используется одноразовая копия конфигурации и миграций в `coverage/nuethub-auth-qa/supabase`. В её `config.toml` установите `project_id = "nuethub-auth-qa"`, порты API/DB/shadow/Studio/Mailpit `55821/55822/55820/55823/55824` и inspector `58088`. Замените origin `http://127.0.0.1:5173` на `http://127.0.0.1:55208` в Site URL и allowlist. Скопируйте `migrations` и `templates` вместе с конфигурацией. Для теста resend установите `auth.email.max_frequency = "3s"`. После запуска локального Supabase передайте только его URL и publishable key в Vite и запустите сервер на 55208.

В тестовом процессе укажите `NUETHUB_QA_ISOLATE=auth` и передайте локальные `NUETHUB_TEST_PUBLISHABLE_KEY` и `NUETHUB_TEST_SECRET_KEY` из состояния этой копии Supabase. Команда `node scripts/test-auth-browser-local.mjs` проверяет Browser → Auth → Mailpit → Browser и серверное сохранение прогресса. Для дополнительной серверной проверки используйте `NUETHUB_TEST_LOCAL_MFA=1` и `npm run test:auth`. Скрипт браузера проверяет параметры исходного Google-запроса. Проверку пользовательского входа и связывания через реальный Google проводите по [списку приёмки](../../AUTH_OWNER_ACTIONS.md#что-подтвердить-для-приёмки).

## Результат проверки · 9 декабря 2026

- Chrome и одноразовый Supabase подтвердили регистрацию и resend через Mailpit, отсутствие сессии до проверки email, явное подтверждение, возврат на Analytics, повторный вход, сохранение сессии и отказ при повторном использовании почтовой ссылки.
- Recovery прошёл с реальным PKCE, предыдущий пароль отклонён. Форма восстановления пережила reload. После входа с новым паролем проверены тот же Auth UUID, одна строка Profile, сохранённое имя и ранее проверенный ответ на вопрос.
- Приглашение позволило установить пароль. Смена адреса потребовала подтверждения из двух ящиков и сохранила тот же UUID. Профиль оставался под исходным адресом после первого подтверждения.
- Проверены четыре шаблона и загрузка оригинального логотипа в локальном Chromium на 320, 390 и 1440 px. Контроль сборки подтвердил отсутствие локального логотипа в публичном артефакте.
- Серверные тесты подтвердили отказ анонимного RPC, действующую проверку Admin MFA (AAL1 отклонён, недавний AAL2 с реальным TOTP принят), отзыв доступа и конкурентные изменения профиля и квоты.
- В браузере проверены точный Google callback приложения и S256. Реальная доставка Brevo и повторная квалификация Google и связывания на этой ревизии ожидают настройки провайдеров и закрытого стенда.
