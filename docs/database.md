# База данных AquaPool

Схема создания и обновления таблиц находится в [schema.sql](../src/model/schema.sql). Для локальной разработки приложение использует PGlite, а при заданном `DATABASE_URL` подключается к PostgreSQL через `pg`.

## ER-диаграмма

![Связи таблиц AquaPool](er-diagram.svg)

### Исходная схема Mermaid

```mermaid
erDiagram
    POOLS o|--o{ SERVICES : "площадка"
    SERVICES ||--o{ SLOTS : "доступное время"
    SLOTS ||--o{ BOOKINGS : "брони сеанса"
    USERS ||--o{ BOOKINGS : "история клиента"
    USERS ||--o{ SESSIONS : "входы"

    POOLS {
        integer id PK
        text slug UK
        text name
        text district
        text address
        text website
    }
    SERVICES {
        integer id PK
        integer pool_id FK "может быть NULL"
        text name
        text description
        text format
        integer price
        integer duration
        text image
        boolean active
    }
    SLOTS {
        integer id PK
        integer service_id FK
        timestamptz start
        integer capacity
        boolean active
    }
    BOOKINGS {
        integer id PK
        text code UK
        integer user_id FK
        integer slot_id FK
        timestamptz start
        text service
        integer quantity
        integer duration
        integer total
        text status
        text pool_name
        text pool_address
    }
    USERS {
        integer id PK
        text email UK
        text name
        text password "хеш"
        text address
        text role
    }
    SESSIONS {
        text token PK "хеш"
        integer user_id FK
        bigint expires
    }
    SETTINGS {
        text key PK
    }
```

| Таблица | Содержимое и ограничения |
| --- | --- |
| `pools` | Площадки Алматы с адресом и уникальным идентификатором `slug`. |
| `services` | Привязка к бассейну, формат занятия, цена в тенге, длительность в минутах. Пустая привязка допустима для старых данных. |
| `slots` | Начало сеанса хранится с часовым поясом. Пара `(service_id, start)` уникальна. Вместимость от 1 до 500. |
| `bookings` | Уникальный номер, клиент, сеанс, число посетителей от 1 до 20 и статус. Время начала, длительность в минутах, название услуги, итоговая сумма и адрес площадки сохраняются на момент оформления. |
| `users` | Уникальный email, хеш пароля, адрес и роль `client` или `admin`. |
| `sessions` | Хеш токена, пользователь и срок действия сессии. |
| `settings` | Отметки о заполнении демонстрационного расписания. |

## Запись и конкурирующие запросы

Сначала транзакция блокирует строку владельца, чтобы параллельные запросы одного аккаунта не создали две пересекающиеся записи на разные сеансы. Затем она читает услугу и бассейн с блокировкой `FOR SHARE`, а сеанс блокирует через `FOR UPDATE`. Сравнение условий с данными из окна подтверждения и расчёт занятых мест происходят внутри этой транзакции. При нехватке мест или изменении условий API возвращает 409. Клиенту нужно проверить обновлённое расписание и заново выбрать время.

У каждого аккаунта интервалы подтверждённых визитов не пересекаются. Начало следующего визита может совпасть с окончанием предыдущего. Сохранённая длительность не меняется при редактировании услуги. При первом обновлении прежней БД значение для старых билетов заполняется по текущей услуге, поскольку историческая длительность раньше не сохранялась. Перенос из SQLite использует такое же правило.

Частичный уникальный индекс `bookings_active_user_slot` на паре `(user_id, slot_id)` действует только для статуса `confirmed`. Отмена сохраняет историю, освобождает интервал и возвращает места. При расчёте загрузки суммируется количество посетителей в подтверждённых заявках.
