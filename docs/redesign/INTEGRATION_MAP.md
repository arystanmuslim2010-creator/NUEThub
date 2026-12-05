# Карта интеграции

База `04c0e47` содержит рабочие интеграции M0–M6 TEST и оптимизацию production readiness. Описание демонстрационного состояния в README историческое. Вход production-сборки проходит через `src/main.tsx`, `Root`, `WorkspaceEntry` и `App`. Архив прототипов, данные из `src/data/demo.ts` и переключатели ролей прототипов не участвуют в этом маршруте.

| Поверхность | Действующие компоненты и контракты | Инвариант и проверка |
| --- | --- | --- |
| `/`, `/#workspace`, `/workspace/auth/callback` | Landing, WorkspaceEntry, AuthEntry, account_bootstrap, Supabase Auth PKCE | Изолированная витрина, безопасный return, OAuth/email/recovery, отсутствие навигации без сеанса. Vitest auth-entry, landing, motion, workspace-routes. |
| Dashboard / Analytics | Dashboard, Analytics, get_dashboard/get_analytics | Идентификаторы resume, актуальное доказательство и raw mock history. SQL progress и vocabulary, без клиентского подсчёта квот. Дедупликация Analytics по вопросу и семантической эпохе предшествует ограничению по дате. |
| Practice Path / Question Bank | PathWorkspace, BankWorkspace, BankView, PracticeView, typed path/practice | Независимый fixed/adaptive, общий бюджет, серверные блокировки и pinned sessions. SQL practice/bank/path. |
| Mock Tests | MockWorkspace, ExamPlayer, typed exam | Зарезервированные full/section, custom, серверный таймер, флаги, ключи после финализации, сырые результаты. SQL exam и local script. |
| Vocabulary | Vocabulary, typed vocabulary | Два этапа Premium, Free recall, separate due, pinned revisions, SQL UAT vocab. Категории Practice — текущее состояние слова, не расписание review и не подтверждённое mastery. |
| Profile | ProfilePage, update_profile, request_export/request_delete; Dodo TEST BillingControls | Ревизия профиля, фактический план и дата доступа, существующие TEST origin gates. SQL accounts, Vitest dodo-billing. |
| Admin Overview | App v1 Content Studio, StaffBankWorkspace, admin_reports/admin_report_resolve | Страница открывается staff, отчёты и разрешение доступны admin/owner после серверного MFA, как и в Bank. Существуют только данные недавно загруженной страницы отчётов, глобальных итогов нет. |
| Admin Bank / Archive | StaffBankWorkspace, QuestionDraftEditor, typed editorial/publication | Стабильные ID, права, private media, атомарный import draft, review/publish/archive, восстановление и аудит с прежними RPC. SQL 003–007. |
| Admin Path / Mock / Vocabulary | StaffPathWorkspace, StaffMockWorkspace, StaffVocabulary | Свои владельцы вопросов, серверные наборы, черновики, валидация, версии. SQL 009–012. |
| Admin Students / Settings | StaffStudents, AdminSecurity, StaffBilling, typed studentSupport/mfa | Раздельные effective access и provider state, роль и свежий MFA для привилегий. Settings не является редактором всех коммерческих лимитов. SQL 002, 013, 014. |

Миграция `20261205090000_vocab_practice_filters.sql` добавляет два RPC для фильтрации Practice. Старый `start_vocab` сохраняет сигнатуру, идемпотентность и правила доступа. Отбор происходит до сортировки, квоты и формирования pinned-сессии. Новая колода Flashcards выполняет только recall, включая Premium. Миграция `20261205091000_analytics_daily_accuracy.sql` добавляет к дневному прогрессу число первых попыток и правильных первых попыток после дедупликации. Таблицы, RLS, существующие пины и checkout используют прежние контракты.
