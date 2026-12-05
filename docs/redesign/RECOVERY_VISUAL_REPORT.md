# Визуальные доказательства Recovery

Снимки для владельца находятся в `docs/redesign/evidence/owner/`. Публикация оригинальных материалов handoff и кадров с WebP владельца исключена.

| Серия | Файлы |
| --- | --- |
| Первичные интерактивные референсы | `recovery-ref/` |
| Landing V2, Auth, light/dark, 390 и 1440, reduced motion и кандидат | `recovery-app/`, файлы `after-landing-*` и `after-auth-*` |
| Запись движения | `recovery-app/diamonds-motion.webm`, тёмная тема, pointer ripple, Pause/Resume и переход к Route Map. |
| 15 сопоставленных маршрутов | `recovery-matrix/index.json`, `*-ref.png`, `*-app.png` и `*-compare.jpg`. |
| Контактные листы | `recovery-matrix/student-1440-comparisons.jpg`, `student-390-comparisons.jpg`, `admin-1440-comparisons.jpg` и `admin-390-comparisons.jpg`. |
| Рабочие сценарии браузера | `coverage/m2`–`coverage/m5` и `coverage/workspace-routing`. |

Выполнено 60 основных съёмок REF/APP. Подтверждённых визуальных PASS по полному критерию Recovery Master пока 0. Основные пары требуют проверки наполнения и композиции. Строки с MFA, пустыми или неравноценными состояниями в APP не заменяют populated evidence. Для остальных внутренних состояний действуют ограничения из матрицы. Мобильный APP снят с собственными responsive правилами, а REF показывает фактическую адаптацию HTML.

Landing проверяется через инструментирование `drawArrays` в Chromium с WebGL2. При Pause число вызовов перестаёт расти, при Resume отрисовка возобновляется. Отдельная запись позволяет проверить характер движения.
