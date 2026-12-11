# Карта интеграции

База `04c0e47` содержит рабочие интеграции M0–M6 TEST и оптимизацию production readiness. Описание демонстрационного состояния в README историческое. Вход production-сборки проходит через `src/main.tsx`, `Root`, `WorkspaceEntry` и `App`. Архив прототипов, данные из `src/data/demo.ts` и переключатели ролей прототипов не участвуют в этом маршруте.

| Поверхность | Действующие компоненты и контракты | Инвариант и проверка |
| --- | --- | --- |
| `/`, `/#workspace`, `/workspace/auth/callback` | Landing V2, DiamondField, WorkspaceEntry, AuthEntry, account_bootstrap, Supabase Auth PKCE | Изолированная витрина, безопасный return, OAuth/email/recovery. Vitest auth-entry, landing, workspace-routes. Browser проверяет WebGL2 и остановку отрисовки. |
| Dashboard / Analytics | Dashboard, Analytics, get_dashboard/get_analytics | Идентификаторы resume, актуальное доказательство и raw mock history. SQL progress и vocabulary, без клиентского подсчёта квот. Дедупликация Analytics по вопросу и семантической эпохе предшествует ограничению по дате. |
| Practice Path / Question Bank | PathWorkspace, BankWorkspace, BankView, PracticeView, typed path/practice | Независимый fixed/adaptive, общий бюджет, серверные блокировки и pinned sessions. SQL practice/bank/path. |
| Mock Tests | MockWorkspace, ExamPlayer, typed exam | Зарезервированные full/section, custom, серверный таймер, флаги, ключи после финализации, сырые результаты. SQL exam и local script. |
| Vocabulary | Vocabulary, typed vocabulary | Два этапа Premium, Free recall, separate due, pinned revisions, SQL UAT vocab. Категории Practice — текущее состояние слова, не расписание review и не подтверждённое mastery. |
| Profile | ProfilePage, update_profile, request_export/request_delete; Dodo TEST BillingControls | Ревизия профиля, фактический план и дата доступа, существующие TEST origin gates. SQL accounts, Vitest dodo-billing. |
| Admin Overview | AdminStudio, admin_content_overview, admin_content_activity, StaffBankWorkspace, admin_reports/admin_report_resolve | Глобальные counts, до 16 свежих черновиков с deep links, отчёты и до 20 разрешённых событий редакторского журнала после серверного MFA. pgTAP 015. |
| Admin Bank / Archive | StaffBankWorkspace, QuestionDraftEditor, typed editorial/publication | Стабильные ID, права, private media, атомарный import draft, review/publish/archive, восстановление и аудит с прежними RPC. SQL 003–007. |
| Admin Path / Mock / Vocabulary | StaffPathWorkspace, StaffMockWorkspace, StaffVocabulary | Свои владельцы вопросов, серверные наборы, черновики, валидация, версии. SQL 009–012. |
| Admin Archive | AdminArchive, admin_catalog_archive, admin_change_archive_draft и существующий Bank review | Чтение с пагинацией, восстановление и отмена во всех семействах. Исторические ревизии отделены от рабочего черновика. |
| Admin Students / Settings | StaffStudents, AdminSettings, AdminSecurity, StaffBilling, admin_access_policy, admin_publish_free_policy, typed studentSupport/mfa | Доступ ученика, состояние провайдера и версия политики читаются из соответствующих контрактов. Публикация тарифной политики требует роли владельца и MFA. SQL 002, 013–016. |

Миграция `20261205090000_vocab_practice_filters.sql` добавляет два RPC для фильтрации Practice. Старый `start_vocab` сохраняет сигнатуру, идемпотентность и правила доступа. Отбор происходит до сортировки, квоты и формирования pinned-сессии. Новая колода Flashcards выполняет только recall, включая Premium. Миграция `20261205091000_analytics_daily_accuracy.sql` добавляет к дневному прогрессу число первых попыток и правильных первых попыток после дедупликации. Таблицы, RLS, существующие пины и checkout используют прежние контракты.

`20261206090000_admin_student_summary.sql` добавляет агрегат total/Premium для Content Studio и Students. Тот же staff owner и проверка учётной записи, роли и MFA, что у Student Support. Сводка не включает поля профиля, идентификаторы, адреса, историю и детали платежей. Существующий поиск студентов и требование указать причину сохранены.

## Recovery · версионирование и восстановление

| Экран | Контракт | Защита и состояние |
| --- | --- | --- |
| Settings → Access & limits | `admin_access_policy`, `admin_publish_free_policy` | Проверка прав владельца, recent MFA, ожидаемая версия и request ID. Создание версии Free с прежними группами квот, сохранение Premium, договоров и выдач для ранее начатых сессий. |
| Settings → Audit log | `admin_editorial_audit_page` | Доступ admin/owner и recent MFA. Пагинация по (время, ID), категории редакторского контента и конфигурации. Изменения лимитов возвращают безопасные числовые значения, причины доступны для разрешённых действий. |
| Archive → Stage, Mock, Vocabulary | `admin_catalog_archive`, `admin_change_archive_draft` | Сохранение ссылки на архивную версию и дочерних привязок, копирование в новый черновик, revision check, MFA и аудит. Отмена снимает ссылку на рабочий черновик. |
| Archive → Bank | `admin_review_publish`, `admin_restore`, `admin_discard_restored_bank_draft` | Существующее восстановление с review token. Отмена оставляет исходные номера, версии и историю. |
