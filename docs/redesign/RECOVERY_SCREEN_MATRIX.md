# Матрица экранов Recovery

Основные случаи сняты в Chromium на 1440 × 900 и 390 × 844, Light и Dark. Артефакты содержат четыре строки на маршрут в `evidence/owner/fidelity-reviewed/index.json`, отдельные оригиналы REF и APP и сравнения. Дополнительные пары и подтверждённые замеры перечислены в [визуальном отчёте](RECOVERY_VISUAL_REPORT.md). Локальный каталог исключён из Git. Полная приёмка требует совпадения наполнения и проверки зависимых вариантов.

| ID | Выбранный REF | Маршрут APP | Подтверждённый сценарий и пробел |
| --- | --- | --- | --- |
| L01–02 | Diamonds V2, Live Preview | `/` | Поле Bayer совпало попиксельно в четырёх проверенных областях. Требуется визуальная приёмка перехода к кандидату Route Map и запись на физическом устройстве. |
| AU01 | Quiet field B | `/workspace/question-bank` без сеанса | Геометрия Sign in совпала в четырёх парах. Проверены переключатель пароля, регистрация и ссылка восстановления. Матрица callback, Google и recovery неполная. |
| SH01–02 | Compact rail | `/workspace/*` | Семь и восемь разделов, browser history и запрет Student на staff routes проверены. |
| S01 | Study Desk B | `/workspace/dashboard` | Дневная цель, серверный resume и разные метрики. Нужны четыре варианта активной учебной истории и сравнение наполненного референса. |
| S02 | Route Map A | `/workspace/practice-path` | Выбор этапа, threshold, retry, premium gate, серверный зачёт и Adaptive resume проверены на чистом каталоге. |
| S03 | Number Index A | `/workspace/question-bank` | Реальные номера, фильтры, попытка, feedback, reload и raw result. Добавлен запуск явно выбранных номеров с тем же Bank RPC. Проверить групповой выбор на нескольких страницах. |
| S04 | Exam Desk A | `/workspace/mock-tests` | Инициация Full, обе секции, флаги, результат, cross-tab, pinned deadline. Отдельно сверить visuals sectional/custom/expiry. |
| S05 | Daily Deck A, Filtered | `/workspace/vocabulary` | Free/Premium, фильтры прогресса, quiz после deck. Дополнить визуальные пары front/reveal/quiz/result. |
| S06 | Accuracy Story A | `/workspace/analytics` | Реальные evidence, линия прерывается при отсутствии наблюдений. Длинные диапазоны, разбивка и ошибки требуют сравнения наполненных REF/APP. |
| S07 | Account Studio A | `/workspace/profile` | Profile, preferences, privacy и действующий Dodo TEST gate. Независимые proof для Google account management и invoices отсутствуют. |
| A01 | Content Studio A | `/workspace/admin/overview` | Действительные counts, очередь, ссылки в редакторы, Recent activity и серверная сводка студентов с проверкой MFA и роли. Геометрия главных карточек совпала на desktop и отличается на 1 px на mobile. |
| A02 | Bank catalogue/editor | `/workspace/admin/question-bank` | Реальные импорт, draft и publish прошли в Chromium. Требуется parity списка, history и валидации. |
| A03 | Stage Editor | `/workspace/admin/practice-path` | Текущие владение, выбор и публикация. Требуется editor/owned questions/import/review REF/APP. |
| A04 | Mock Builder | `/workspace/admin/mock-tests` | Импорт 60 вопросов и публикация проверены. Нужны parity tabs, validation и type-change states. |
| A05 | Vocabulary Editor | `/workspace/admin/vocabulary` | Draft, контекст, preview, import и публикация используют текущие API. Сверка всех вкладок и статусов открыта. |
| A06 | Students | `/workspace/admin/students` | SQL подтверждает раздельные effective access и provider state. Браузерные grant/revoke/suspend и платёжные варианты требуют дополнительных снимков. |
| A07 | Archive | `/workspace/admin/archive` | Bank, Stage, Mock и Vocabulary восстанавливаются в неопубликованные черновики. Доступны отмена, slug редактора, проверка версии и MFA. Открыта полная визуальная сверка деталей истории. |
| A08 | Settings | `/workspace/admin/settings` | Версии Free с diff, причиной, проверкой диапазонов, stale/replay и owner MFA. Категории и страницы аудита, Security и Dodo TEST сохраняют существующие права. |

Прогоны без внешнего провайдера используют только тестовые данные локального стека. Непроверенные обязательные состояния остаются `NOT_RUN`. Снятый экран сам по себе не проходит визуальное принятие.
