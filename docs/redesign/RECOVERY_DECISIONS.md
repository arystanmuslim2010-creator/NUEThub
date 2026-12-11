# Решения Recovery

| Поверхность | Источник | Статус |
| --- | --- | --- |
| Landing hero | `NUEThub_Diamonds_V2.html` | Согласованная исходная композиция. |
| Поле Diamonds | `NUEThub_Diamonds_Live_Preview.html`, оригинальный GLSL из handoff | Фрагмент перенесён побайтно. React управляет нативным WebGL2 с исходными цветами, 3 px Bayer, Shape 3 и до десяти волн. Анимация приостанавливается вне экрана, в скрытой вкладке, в reduced motion и по кнопке. |
| Вторая сцена | Route Map из интегрированного прототипа и Practice Path A | Кандидат. Используется реальный переход в рабочий раздел. |
| Auth | `NUEThub_Auth_Design_Comparison.html`, B Quiet field | Мягкое поле, один столбец входа, без копирования логики демонстрационного Auth. |
| Оболочка | `NUEThub_Admin_Complete_Review.html`, compact + Soft Editorial | Основной rail 86 px, мобильный drawer до 720 px. |
| Student | Варианты B/A согласно Recovery Master, интегрированный HTML и именные исторические референсы | Степень проверки по экрану указана в матрице. |
| Admin | Overview A и семь каталогов из интегрированного HTML | Выбранные примеры задают визуальную структуру. Действия доступны в пределах реальных серверных контрактов. |
| Цвет, шрифт | Токены интегрированного HTML, Poppins WOFF 400/600 из handoff | Рабочее решение. Inter и системный стек покрывают отсутствующие в handoff-бинарниках кириллические и казахские символы. Точный gold и языковой вид относятся к визуальной приёмке. |
| Логотип | `assets/nuethub-owner-logo.webp` из handoff | Локальный opt-in. Для публичной сборки доступен текстовый знак. Права на распространение WebP не подтверждены. |

Исходник Bayer соответствует авторскому репозиторию на ревизии `3db1d5fb94bb2270ca7d88aec9e55605d6845810`. MIT notice включён согласно условиям downloadable demos Codrops, в статье исключений нет. [Документация лицензии](https://tympanus.net/codrops/licensing/) · [Статья](https://tympanus.net/codrops/2025/07/30/interactive-webgl-backgrounds-a-quick-guide-to-bayer-dithering/) · [Исходный репозиторий](https://github.com/zavalit/bayer-dithering-webgl-demo)

В поставленных WOFF метаданные указывают SIL Open Font License. Сопроводительный OFL сохранён рядом с оригинальными файлами. [Poppins](https://github.com/itfoundry/Poppins)
