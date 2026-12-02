---
title: Configuration settings
lede: Management functions are what you do to run the database. Configuration settings are how PostgreSQL itself behaves. Eight real parameters, and what each one changes.
quiz:
  - q: What is the difference between a management function and a configuration setting?
    options:
      - There is none. They are two names for the same thing
      - A management function is a job you do to run the database. A setting controls how PostgreSQL behaves
      - Settings exist only on managed cloud services
    answer: 1
    why: A backup is a job. max_connections is a value that PostgreSQL reads and obeys.
  - q: work_mem is 256MB. 100 connections each run a query with 2 sorts. How much memory can the sorts ask for?
    options:
      - 256 MB in total
      - About 25 GB
      - About 51 GB
    answer: 2
    why: work_mem is a limit for each sort or hash operation, not for the server. 100 × 2 × 256MB is about 51 GB.
  - q: You change max_connections from 100 to 200 and reload the configuration. What happens?
    options:
      - Nothing yet. This setting needs a restart of the server
      - The new limit is active at once
      - The 100 open connections are closed
    answer: 0
    why: Its context is postmaster, so PostgreSQL reads it only when the server starts. The log says that it cannot be changed without a restart.
  - q: A report query has run for 40 minutes at the lunch peak. Which setting would have stopped it?
    options:
      - log_min_duration_statement
      - statement_timeout
      - shared_buffers
    answer: 1
    why: statement_timeout cancels the statement. log_min_duration_statement only writes it to the log.
  - q: Why does a table need autovacuum when rows are updated often?
    options:
      - An UPDATE leaves the old row version in the table, and something must free that space
      - Without it the indexes are deleted
      - It makes the backups
    answer: 0
    why: PostgreSQL does not overwrite a row. It adds a new version. Autovacuum frees the space of the versions that nobody can see any more.
---

# Configuration Settings

The [last lesson](01-database-management-functions.md) was about the jobs you
do to run a database. This lesson is about something different.

- **Management functions** describe *what you do* to operate the database.
- **Configuration settings** describe *how PostgreSQL itself behaves*.

A backup is a job. `max_connections` is a value that PostgreSQL reads and
obeys.

PostgreSQL has some hundreds of configuration parameters. Eight of them give
you a good first map. They are real PostgreSQL parameters: they have the same
names on your laptop, on your own server and on every managed service.

![A map of a PostgreSQL server that shows where each of the eight settings acts.](cfg-1-map.svg)

| Setting | What it controls | In the food-ordering app | Default |
|---|---|---|---|
| `max_connections` | The largest number of connections at one time | Allow a known number of connections from the app servers. | `100` |
| `shared_buffers` | Memory that PostgreSQL uses to cache data pages | Keep the restaurant and listing data that is read most in memory. | `128MB` |
| `work_mem` | Memory for one sort or one hash operation | Make the sorts in reporting queries faster. | `4MB` |
| `maintenance_work_mem` | Memory for maintenance operations | Make index creation and vacuum faster. | `64MB` |
| `log_min_duration_statement` | Logs each statement that runs longer than a given time | Log every query that takes more than 500 ms. | `-1` (off) |
| `statement_timeout` | The longest time one statement may run | Stop a runaway query. | `0` (no limit) |
| `autovacuum` | Cleans up old row versions automatically | Keep the tables healthy while orders and listings change all day. | `on` |
| `wal_level` | How much information goes into the write-ahead log | Write enough for replication. | `replica` |

## See a setting, change a setting

Every setting is a row in the view `pg_settings`.

```sql
SHOW work_mem;

SELECT name, setting, unit, context
FROM pg_settings
WHERE name IN ('max_connections', 'shared_buffers', 'work_mem', 'wal_level');
```

The column `context` is the important one. It tells you *when a change takes
effect*.

![Three settings need a restart, two need a reload, and three can be set for one session.](cfg-2-when.svg)

There are three places to set a value, from wide to narrow:

```sql
-- 1. For the whole server. Needs a reload or a restart, by context.
ALTER SYSTEM SET log_min_duration_statement = '500ms';
SELECT pg_reload_conf();

-- 2. For one role: every session of the report jobs gets these values.
ALTER ROLE reporting SET statement_timeout = '30s';
ALTER ROLE reporting SET work_mem = '64MB';

-- 3. For one transaction only.
BEGIN;
SET LOCAL statement_timeout = '5s';
-- ... the queries of this request ...
COMMIT;
```

> [!NOTE]
> On a managed service you usually have no superuser and no access to
> `postgresql.conf`, so `ALTER SYSTEM` is refused. You change server-wide values
> on the **server parameters** page of the service, or with its command-line
> tool. The parameter names and their meaning are the same. Steps 2 and 3 work
> everywhere.

A reload does not apply a setting that needs a restart. PostgreSQL tells you
so in its log:

```text
LOG:  received SIGHUP, reloading configuration files
LOG:  parameter "max_connections" cannot be changed without restarting the server
```

## max_connections: how many may come in

Each connection is one process on the database server. It uses memory, also
when it does nothing. So PostgreSQL has a limit, and the default is `100`.

60,000 users do **not** mean 60,000 connections. The users talk to the app
servers. Each app server keeps a small **pool** of connections and shares it
between all its requests. What you must count is *app servers × pool size*.

Press play. The limit is 100.

```flow
{
  "title": "Four app servers, a pool of 30 each, and a limit of 100",
  "counter": { "label": "Connections asked for", "expected": 100 },
  "actors": [
    { "id": "app", "label": "App servers", "icon": "server" },
    { "id": "db", "label": "PostgreSQL", "icon": "database" }
  ],
  "steps": [
    { "title": "App server 1 opens its pool of 30 connections.", "from": "app", "to": "db", "label": "30 connections", "count": 30,
      "status": { "app": { "text": "1 server", "tone": "info" }, "db": { "text": "30 of 100 in use", "tone": "ok" } } },
    { "title": "App server 2 opens 30 more.", "from": "app", "to": "db", "label": "30 connections", "count": 60,
      "status": { "app": { "text": "2 servers", "tone": "info" }, "db": { "text": "60 of 100 in use", "tone": "ok" } } },
    { "title": "App server 3 opens 30 more.", "text": "This is the normal state. It has worked for months.", "from": "app", "to": "db", "label": "30 connections", "count": 90,
      "status": { "app": { "text": "3 servers", "tone": "info" }, "db": { "text": "90 of 100 in use", "tone": "warn" } } },
    { "title": "1 PM. The lunch peak starts.", "text": "The platform adds a fourth app server to carry the traffic.", "focus": "app",
      "status": { "app": { "text": "4 servers", "tone": "warn" } } },
    { "title": "App server 4 asks for 30 connections.", "text": "Now 120 are asked for. The limit is 100.", "from": "app", "to": "db", "label": "30 connections", "count": 120,
      "status": { "db": { "text": "Limit reached", "tone": "bad" } } },
    { "title": "PostgreSQL refuses the ones over the limit.", "text": "FATAL: sorry, too many clients already. The requests on server 4 fail, at the busiest time of the day.", "from": "db", "to": "app", "label": "FATAL 53300",
      "status": { "app": { "text": "Server 4: errors", "tone": "bad" } } },
    { "title": "The fix: a pool of 20 for each server.", "text": "4 × 20 = 80. There is room for a fifth server. 20 connections are enough for one server, because one query takes only some milliseconds.", "focus": ["app", "db"], "count": 80,
      "status": { "app": { "text": "4 servers × 20", "tone": "ok" }, "db": { "text": "80 of 100 in use", "tone": "ok" } } }
  ]
}
```

Three facts about the limit:

- PostgreSQL keeps **3** of the connections for administrators
  (`superuser_reserved_connections`). The app gets 97, not 100.
- A higher limit is not free. More connections use more memory and more CPU.
  A small pool is usually faster than a large one.
- With many app servers, or with serverless functions, put a **connection
  pooler** such as PgBouncer between the app and the database. Many managed
  services have one built in.

## shared_buffers and work_mem: two kinds of memory

These two are easy to mix up. They work in opposite ways.

![shared_buffers is one block taken once. work_mem is multiplied by connections and by sorts.](cfg-3-memory.svg)

**`shared_buffers`** is the cache of PostgreSQL. Table and index pages that
were read from the disk stay here, so the next query gets them from memory. The
listings of popular restaurants are read thousands of times at lunch: they
should come from the cache, not from the disk.

**`work_mem`** is working space for one operation: one `ORDER BY`, one
`DISTINCT`, one hash join. If the operation needs more than `work_mem`,
PostgreSQL writes temporary files to the disk, which is much slower.

> [!WARNING]
> `work_mem` is a limit **for each sort or hash operation**, not for a query, a
> connection or the server. One query can use it several times. Do not set a
> large value for the whole server.

The safe way is to keep the server-wide value small and give more to the work
that needs it:

```sql
-- Only this monthly report gets more memory for its sort.
BEGIN;
SET LOCAL work_mem = '256MB';
SELECT restaurant_id, sum(amount) AS sales
FROM orders
WHERE created_at >= date_trunc('month', now())
GROUP BY restaurant_id
ORDER BY sales DESC;
COMMIT;
```

**`maintenance_work_mem`** is the same idea for maintenance work:
`CREATE INDEX`, `VACUUM`, adding a foreign key. Only a few of these run at one
time, so it can be much larger than `work_mem`. With more of it, an index on a
large `orders` table is built faster.

## log_min_duration_statement and statement_timeout: slow queries

Two settings deal with slow statements. One **tells you** about them. The other
**stops** them.

| | `log_min_duration_statement = 500ms` | `statement_timeout = 5s` |
|---|---|---|
| What it does | Writes the statement and its time to the server log | Cancels the statement |
| Does the query finish? | Yes | No. It fails with an error |
| Use it for | Finding the queries you must fix | Protecting everybody else from one bad query |

```flow
{
  "title": "Three queries: one fast, one slow, one that runs away",
  "actors": [
    { "id": "app", "label": "App", "icon": "server" },
    { "id": "db", "label": "PostgreSQL", "icon": "database" },
    { "id": "log", "label": "Server log", "icon": "log" }
  ],
  "steps": [
    { "title": "The two settings are in place.", "text": "Log each statement over 500 ms. Cancel each statement over 5 seconds.", "focus": "db",
      "status": { "db": { "text": "log 500 ms · stop 5 s", "tone": "info" }, "log": { "text": "Empty", "tone": "info" } } },
    { "title": "A fast query: one order by its id.", "from": "app", "to": "db", "label": "SELECT one order" },
    { "title": "It returns in 12 ms.", "text": "Under 500 ms, so nothing is written to the log.", "from": "db", "to": "app", "label": "12 ms",
      "status": { "app": { "text": "Fast: 12 ms", "tone": "ok" } } },
    { "title": "A slow query: all listings of one restaurant, sorted.", "text": "There is no index on restaurant_id.", "from": "app", "to": "db", "label": "SELECT listings" },
    { "title": "It returns in 1,840 ms.", "text": "The app gets its rows. The customer waited nearly two seconds.", "from": "db", "to": "app", "label": "1,840 ms",
      "status": { "app": { "text": "Slow: 1,840 ms", "tone": "warn" } } },
    { "title": "PostgreSQL writes it to the log.", "text": "The duration and the full statement. Tomorrow you know which index to add.", "from": "db", "to": "log", "label": "duration: 1840 ms",
      "status": { "log": { "text": "1 slow statement", "tone": "warn" } } },
    { "title": "A runaway query: a report with a missing condition.", "text": "It would read every order of the last three years.", "from": "app", "to": "db", "label": "SELECT … all orders",
      "status": { "db": { "text": "Working… 1 s", "tone": "warn" } } },
    { "title": "Five seconds pass.", "text": "The query holds a connection and uses CPU that the customers need.", "focus": "db",
      "status": { "db": { "text": "Working… 5 s", "tone": "bad" } } },
    { "title": "PostgreSQL cancels it.", "text": "ERROR: canceling statement due to statement timeout. The connection is free again.", "from": "db", "to": "app", "label": "ERROR 57014",
      "status": { "app": { "text": "Report failed", "tone": "bad" }, "db": { "text": "Free again", "tone": "ok" } } },
    { "title": "The error and its statement go to the log.", "from": "db", "to": "log", "label": "ERROR + statement",
      "status": { "log": { "text": "1 slow, 1 cancelled", "tone": "warn" } } }
  ]
}
```

This is what the two lines look like in a real server log. The statement here
is `pg_sleep`, which only waits:

```text
LOG:  duration: 813.241 ms  statement: SELECT pg_sleep(0.8)
ERROR:  canceling statement due to statement timeout
STATEMENT:  SELECT pg_sleep(3)
```

> [!TIP]
> Do not set one `statement_timeout` for the whole server. A migration or a
> backup can correctly run for minutes. Set it for each role: short for the API,
> longer for the report jobs, none for maintenance.

```sql
ALTER ROLE app_api   SET statement_timeout = '5s';
ALTER ROLE reporting SET statement_timeout = '60s';
```

In the app, treat error `57014` as a normal failure: answer with an error that
the client can retry, and do not hide it.

## autovacuum: cleaning up old row versions

PostgreSQL does not overwrite a row. An `UPDATE` writes a **new version** and
leaves the old one in the table, because another transaction may still be
reading it. You saw this in
[Two requests, one key](/learn/database-basics/two-requests-one-key): each
row is marked with the transaction that wrote it.

When nobody can see the old version any more, it is a **dead row**. It still
takes space. Autovacuum is the background worker that frees it.

![An UPDATE leaves the old version behind. Dead versions pile up. Autovacuum frees their space for new rows.](cfg-4-autovacuum.svg)

An order changes many times in an hour: `paid`, `ready`, `collected`. A listing
changes each time a portion is sold. In the lunch peak these tables make dead
rows fast. A test shows it: update all 1,000 rows of a table one time, and it
has 1,000 dead rows.

```sql
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC;
```

> [!WARNING]
> Never set `autovacuum = off` to "save CPU". The tables and indexes grow, every
> scan gets slower, and in the end PostgreSQL must stop taking writes to protect
> its transaction counter.

Leave `autovacuum` on. If a large, busy table has too many dead rows, make
autovacuum run *earlier* for that table:

```sql
-- Default: clean up after 20% of the rows are dead.
-- For orders: clean up after 2%.
ALTER TABLE orders SET (autovacuum_vacuum_scale_factor = 0.02);
```

Autovacuum makes the space free **for new rows in the same table**. It does not
usually give the space back to the disk. So the table file stops growing, but
it does not get smaller.

## wal_level: what goes into the write-ahead log

PostgreSQL writes every change to the **write-ahead log (WAL)** before it
changes the data files. After a crash, it replays the log and loses nothing.
The same log feeds the standby, the read replicas and point-in-time recovery
from the [last lesson](01-database-management-functions.md).

`wal_level` sets how much information is written.

| Value | What is written | What it makes possible |
|---|---|---|
| `minimal` | Only enough to recover from a crash | Nothing more: no replica, no PITR |
| `replica` (default) | Enough to rebuild the data on another server | Standby, read replicas, backups with PITR |
| `logical` | Also which rows changed, in a form that can be decoded | Logical replication, change data capture, some zero-downtime upgrades |

A change needs a restart. A higher level writes more WAL, so set `logical` only
when something uses it. On a managed service with high availability or backups,
`minimal` is not available, because the service itself needs `replica`.

## Where to start

You do not tune all eight on the first day. A reasonable order:

1. **Count the connections.** App servers × pool size must be under
   `max_connections`, with room to add servers.
2. **Turn on the slow-query log.** `log_min_duration_statement = 500ms` costs
   almost nothing, and it tells you what to fix.
3. **Set a `statement_timeout` for each role.**
4. **Check `shared_buffers`.** A managed service usually sets it from the size
   of the server. On your own server, the default of 128MB is too small.
5. **Leave `autovacuum` on**, and look at the dead rows of the busy tables.
6. Change `work_mem`, `maintenance_work_mem` and `wal_level` only when you have
   a reason.

Change one setting at a time, and measure before and after.

## Key takeaways

- A configuration setting controls **how PostgreSQL behaves**. These eight are
  PostgreSQL parameters, with the same names everywhere.
- The `context` of a setting says if a change needs a **restart**, a
  **reload**, or can be made for **one session**.
- `max_connections` limits connections, not users. Count
  *app servers × pool size*.
- `shared_buffers` is one shared cache. `work_mem` is multiplied by each sort,
  each query and each connection.
- `log_min_duration_statement` **shows** slow statements. `statement_timeout`
  **stops** them.
- `autovacuum` frees the space of old row versions. Keep it on.
- `wal_level` must be at least `replica` for standbys, replicas and
  point-in-time recovery.
