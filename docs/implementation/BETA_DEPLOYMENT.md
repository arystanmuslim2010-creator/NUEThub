# Beta Deployment · NUEThub

Cloudflare Pages публикует интерфейс из GitHub `main`. Бэкенд beta использует существующий отдельный проект `NUEThub-staging` (`zugrtquwhgtmksbcmnzd`). Доступ к учебным данным ограничен Supabase Auth и RLS. Публичная Beta закрывает TEST-биллинг. Последнее утверждённое обновление описано в [чеклисте Beta Hardening](BETA_HARDENING_CHECKLIST.md).

## GitHub и Cloudflare Pages

1. Сверить исправления с [UAT‑01–05](UAT_FIXES.md). Проверить typecheck, Vitest, production build, актуальные pgTAP, браузерную приёмку, secret scan и CI на точной ревизии [PR №2](https://github.com/arystanmuslim2010-creator/NUEThub/pull/2). После merge проверить workflow и SHA на `main`.
2. В Cloudflare открыть **Workers & Pages → Create application → Pages → Import an existing Git repository**. Если сервис запрашивает подключение GitHub, установить **Cloudflare Workers and Pages** с доступом только к `arystanmuslim2010-creator/NUEThub` в нужном аккаунте Cloudflare.
3. Использовать бесплатный Pages. Запросить имя `nuethub`, если оно занято, `nuet`. Перенести фактический HTTPS-адрес из настроек проекта.
4. Указать production branch `main`, корень репозитория и выходную папку `dist`. Build command — `npm run build`. Использовать образ v3 и `NODE_VERSION=24.22.3`. Включить автоматический production deployment, для первоначального beta оставить автоматические preview deployment выключенными.
5. В Production variables добавить следующие значения. Применяются при следующей сборке.

| Переменная | Значение |
|---|---|
| `VITE_SUPABASE_URL` | `https://zugrtquwhgtmksbcmnzd.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key проекта `NUEThub-staging` из **Project Settings → API Keys** |
| `VITE_PUBLIC_APP_URL` | Точный HTTPS origin Pages без пути |
| `NODE_VERSION` | `24.22.3` |

В Pages сборку передаётся только publishable key. Приложение использует SPA fallback Pages для `/workspace/…` и `/workspace/auth/callback`.

## Supabase Auth и Google

1. В [NUEThub-staging → Authentication → URL Configuration](https://supabase.com/dashboard/project/zugrtquwhgtmksbcmnzd/auth/url-configuration) установить **Site URL** на фактический HTTPS origin Pages.
2. Сохранить существующие явно разрешённые redirect URLs. Добавить точные `<origin>/workspace/auth/callback` и `<origin>/workspace/auth/callback?flow=recovery`.
3. В Google Auth Platform открыть действующий OAuth Web client для NUEThub. Добавить origin Pages в **Authorized JavaScript origins**, если он отсутствует. Callback Google остаётся `https://zugrtquwhgtmksbcmnzd.supabase.co/auth/v1/callback`. При режиме Testing проверить список разрешённых тестировщиков.

## Проверка опубликованной версии

- Cloudflare показывает успешный Production deployment и точный SHA `main`. Корень, прямые разделы, Auth callback и hard refresh возвращают ожидаемый интерфейс. Проверить Back/Forward.
- Пройти вход Email, подтверждение почты, восстановление и Google OAuth с разрешённым тестовым адресом. Проверять PKCE по фактическому callback. Пароли фикстур хранятся в локальном Windows DPAPI. Для ручной регистрации Admin/Owner используют частный QR в **Settings → Security**.
- Под Free подтвердить ограничения Premium, под Premium — учебные сценарии и возобновление сохранённых сессий. Проверить отклонение чужой ссылки и Student-доступа к Admin. Под Admin проверить чтение Students и обычную публикацию, под Owner — запрет изменения доступа без recent MFA и успешное изменение с ним. Публикации и ручные гранты выполнять на выделенных тестовых записях.
- Убедиться, что production bundle содержит только публичную конфигурацию, а TEST checkout выключен. Сохранить URL, идентификатор deployment, SHA, результаты и незакрытые проверки в отчёте beta.
