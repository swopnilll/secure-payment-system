---
title: Database management functions
lede: The eight jobs that keep a production database available, safe and fast, shown on a food-ordering app at its lunch peak.
quiz:
  - q: Someone deletes 500 orders by mistake at 2:00 PM. Which function brings them back?
    options:
      - High availability
      - A read replica
      - Point-in-time recovery, to 1:59 PM
    answer: 2
    why: The standby and every replica copy the DELETE in less than a second. Only a backup, replayed up to a moment before the mistake, still has the rows.
  - q: The primary server fails at the lunch peak. High availability is on. What does the app have to do?
    options:
      - Connect again with the same server name, and send again the requests that failed
      - Change its connection string to the address of the standby
      - Nothing. No request fails
    answer: 0
    why: The service moves the server name to the new primary. Connections that were open are broken, so requests in flight fail and must be sent again.
  - q: Why is no committed order lost when a synchronous standby takes over?
    options:
      - The standby reads the orders from the nightly backup
      - A commit is confirmed only after the standby has the change
      - The app keeps a copy of every order
    answer: 1
    why: The primary waits for the standby before it tells the app "committed". So every confirmed order is on both servers.
  - q: Storage is at 91%. Why is this the most urgent number on the dashboard?
    options:
      - Queries get a little slower when the disk is nearly full
      - Backups stop at 95%
      - A full disk stops every write, so no order can be saved
    answer: 2
    why: PostgreSQL must write each change to disk. With no space left, every INSERT and UPDATE fails.
  - q: The report jobs sign in with a role that has only SELECT. What does this protect against?
    options:
      - Slow report queries
      - A bug in a report that changes or deletes orders
      - A failure of the primary server
    answer: 1
    why: The database refuses the statement with "permission denied". A role can do only what it was granted.
---

# Database Management Functions

A database in production does not look after itself. Somebody must make sure
that it stays **available**, that the data is **safe**, and that it is **fast
enough**. The jobs you do for this are the *management functions*.

Use one example for the whole lesson: a food-ordering app.

- It has **60,000 users**.
- Restaurants publish their food listings between **1 PM and 3 PM**.
- In those two hours, thousands of customers order at the same time.

The database must not fail in those two hours. Eight jobs make that possible.

![The eight jobs, in four groups: protect the data, stay available, keep it healthy, grow and guard.](mgmt-1-eight-jobs.svg)

| Management function | Example in the food-ordering app |
|---|---|
| **Backups** | Back up users, orders and payment records automatically. |
| **Point-in-time recovery (PITR)** | Someone deletes 500 orders by mistake at 2 PM. Restore the database as it was at 1:59 PM. |
| **High availability** | If the primary PostgreSQL server fails, a standby server takes over. |
| **Replication** | Keep a second copy of the database, for availability or for read workloads. |
| **Monitoring** | Watch CPU, memory, connections, slow queries and storage. |
| **Maintenance** | Apply PostgreSQL updates and security patches, and do maintenance operations. |
| **Scaling** | Add compute or storage when the traffic grows. |
| **Security management** | Manage database users, roles, permissions and network access. |

> [!NOTE]
> You can do all eight jobs yourself on your own servers. Most teams use a
> **managed PostgreSQL service** from a cloud provider instead. The service does
> the mechanical part: it takes the backups, runs the standby, applies the
> patches. You still decide the settings, and you still own the result.

## Backups and point-in-time recovery

A **backup** is a full copy of the data, kept in separate storage. A managed
service takes one on a schedule, for example every night.

A nightly backup alone is not enough. If the backup is from 3 AM and the
mistake is at 2 PM, a restore of the backup loses 11 hours of orders.

So the service also keeps the **write-ahead log (WAL)**: the list of every
change, in order, after the backup. With the backup *and* the log, it can
build the database as it was at any second. This is **point-in-time recovery**.

![A full backup at 3 AM, then every change replayed up to 1:59 PM, one minute before the wrong DELETE.](mgmt-2-pitr.svg)

Press play to see the recovery.

```flow
{
  "title": "Point-in-time recovery: get 500 deleted orders back",
  "actors": [
    { "id": "eng", "label": "Engineer", "icon": "user" },
    { "id": "svc", "label": "Managed service", "icon": "cloud" },
    { "id": "new", "label": "Restored server", "icon": "database" },
    { "id": "live", "label": "Live database", "icon": "database" }
  ],
  "steps": [
    { "title": "2:00 PM. A wrong DELETE runs.", "text": "The WHERE clause was too wide. 500 orders are gone, and the DELETE is committed.", "from": "eng", "to": "live", "label": "DELETE FROM orders…",
      "status": { "live": { "text": "500 orders missing", "tone": "bad" } } },
    { "title": "2:20 PM. Somebody notices.", "text": "Customers have a receipt, but the restaurant cannot see the order.", "focus": "eng",
      "status": { "eng": { "text": "Finds the mistake", "tone": "warn" } } },
    { "title": "The engineer asks for a restore to 1:59 PM.", "text": "One minute before the DELETE.", "from": "eng", "to": "svc", "label": "restore to 1:59 PM",
      "status": { "svc": { "text": "Restoring…", "tone": "info" } } },
    { "title": "The service makes a new server from the 3 AM backup.", "text": "The live database is not touched. It keeps taking orders.", "from": "svc", "to": "new", "label": "full backup",
      "status": { "new": { "text": "Data as at 3:00 AM", "tone": "info" } } },
    { "title": "It replays the saved changes.", "text": "Every change from the write-ahead log, in the same order, and it stops at 1:59 PM.", "from": "svc", "to": "new", "label": "WAL up to 1:59 PM",
      "status": { "new": { "text": "Data as at 1:59 PM", "tone": "ok" }, "svc": { "text": "Restore complete", "tone": "ok" } } },
    { "title": "The engineer reads the 500 orders from the restored server.", "from": "new", "to": "eng", "label": "500 rows",
      "status": { "eng": { "text": "Has the 500 orders", "tone": "info" } } },
    { "title": "The engineer inserts them into the live database.", "text": "The orders made after 2:00 PM are still there. Nothing else is changed.", "from": "eng", "to": "live", "label": "INSERT 500 rows",
      "status": { "live": { "text": "All orders present", "tone": "ok" }, "eng": { "text": "Done", "tone": "ok" } } },
    { "title": "The restored server is deleted.", "text": "It did its job. It also costs money while it runs.", "focus": "new",
      "status": { "new": { "text": "Deleted", "tone": "info" } } }
  ]
}
```

> [!WARNING]
> A restore gives you a **new server**. Do not point the app at it. It has no
> orders from after 1:59 PM. Use it as a source: copy the missing rows back.

Two numbers describe how good your recovery is. Decide them before you need
them.

| Number | The question it answers | In the example |
|---|---|---|
| **RPO**, recovery point objective | How much data can you lose? | With PITR: almost none. With a nightly backup only: up to 24 hours. |
| **RTO**, recovery time objective | How long can a recovery take? | A restore of a large database can take an hour or more. Test it and measure. |

> [!TIP]
> A backup that nobody has restored is only a hope. Do a test restore on a
> schedule, and write down how long it took.

## High availability

Backups protect the *data*. They do not keep the app *running*. A restore takes
too long for that.

**Scenario: a failure at the lunch peak.** At 1:30 PM, 10,000 customers are
ordering. The primary PostgreSQL server has a hardware failure.

Without high availability, the app is down until somebody recovers the
database. With high availability, a **standby** server is ready in a different
zone, and it has every committed change.

![Before the failure the standby gets every change. After it, the standby is the new primary and the app uses the same server name.](mgmt-3-failover.svg)

```flow
{
  "title": "A hardware failure at 1:30 PM, with high availability",
  "actors": [
    { "id": "app", "label": "App servers", "icon": "server" },
    { "id": "pri", "label": "Primary", "icon": "database" },
    { "id": "sby", "label": "Standby", "icon": "database" },
    { "id": "svc", "label": "Managed service", "icon": "cloud" }
  ],
  "steps": [
    { "title": "The app saves an order on the primary.", "from": "app", "to": "pri", "label": "INSERT order",
      "status": { "app": { "text": "10,000 customers", "tone": "info" }, "pri": { "text": "Primary", "tone": "ok" }, "sby": { "text": "Ready", "tone": "info" }, "svc": { "text": "Watching", "tone": "info" } } },
    { "title": "The primary sends the change to the standby.", "text": "The commit is confirmed only when the standby has it.", "from": "pri", "to": "sby", "label": "the change",
      "status": { "sby": { "text": "In sync", "tone": "ok" } } },
    { "title": "1:30 PM. The primary has a hardware failure.", "focus": "pri",
      "status": { "pri": { "text": "Failed", "tone": "bad" } } },
    { "title": "The next order does not arrive.", "text": "Requests that are in flight fail. The customers see an error or a spinner.", "from": "app", "to": "pri", "label": "INSERT order", "lost": true,
      "status": { "app": { "text": "Errors", "tone": "bad" } } },
    { "title": "The health check of the service gets no answer.", "from": "svc", "to": "pri", "label": "are you alive?", "lost": true,
      "status": { "svc": { "text": "Primary is down", "tone": "warn" } } },
    { "title": "The service promotes the standby.", "text": "The standby becomes the new primary. It already has every committed order.", "from": "svc", "to": "sby", "label": "promote",
      "status": { "sby": { "text": "New primary", "tone": "ok" } } },
    { "title": "The service moves the server name.", "text": "The name that the app uses now points to the new primary. The connection string does not change.", "focus": "svc",
      "status": { "svc": { "text": "Name moved", "tone": "ok" } } },
    { "title": "The app connects again.", "text": "Its connection pool opens new connections with the same name.", "from": "app", "to": "sby", "label": "connect",
      "status": { "app": { "text": "Connecting again", "tone": "warn" } } },
    { "title": "Orders are saved again.", "text": "Nobody set up a server by hand. The service will make a new standby in the background.", "from": "sby", "to": "app", "label": "ok",
      "status": { "app": { "text": "Taking orders", "tone": "ok" } } }
  ]
}
```

What high availability does **not** do:

- **It is not instant.** A failover usually takes from some seconds to two
  minutes. For that time, writes fail.
- **It does not save requests in flight.** The app must connect again and send
  them again. A retry of a payment is safe only with an idempotency key. See
  [The duplicate payment problem](/learn/preventing-duplicate-payments/the-problem).
- **It does not undo mistakes.** The standby copies a wrong `DELETE` as
  faithfully as a correct one. That is a job for point-in-time recovery.

> [!IMPORTANT]
> High availability protects you from a **broken server**. Backups protect you
> from **broken data**. You need both.

## Replication

Replication copies each change from the primary to another server, all the
time. It is the mechanism under high availability, and it has a second use:
**read workloads**.

![A synchronous standby is used for failover. An asynchronous read replica is used for reports. A replica is not a backup.](mgmt-4-replication.svg)

| | Standby | Read replica |
|---|---|---|
| Purpose | Take over when the primary fails | Take read queries away from the primary |
| How it gets changes | Usually synchronous: the commit waits for it | Asynchronous: a moment later |
| Can the app read from it? | Usually not | Yes, read only |
| Can it be behind? | No | Yes. This is *replication lag* |

A restaurant owner opens the sales report at 1:45 PM. The report reads a
month of orders. On the primary, it would compete with 10,000 customers. On a
read replica, the customers do not notice it.

> [!WARNING]
> A read replica can be a little behind. Do not read a row from a replica
> immediately after you wrote it on the primary. A customer who has just paid
> must see the order: read that from the primary.

## Monitoring

You cannot fix what you cannot see. Five numbers tell you most of what you
need.

![CPU, memory, connections, slow queries and storage, each with an alert level.](mgmt-5-monitoring.svg)

| Signal | What it tells you | What you do |
|---|---|---|
| **CPU** | The server is busy with queries. | High only at the peak: normal. High all day: find the expensive queries, then scale up. |
| **Memory** | How much is left for the cache. | With too little, PostgreSQL reads from the disk and every query gets slower. |
| **Connections** | How near you are to the limit. | Make the connection pools smaller, or put a pooler in front. |
| **Slow queries** | Which statements take too long. | Read the plan with `EXPLAIN`. Often an index is missing. |
| **Storage** | How full the disk is. | Add storage early. A full disk stops every write. |

The next lesson shows the settings behind two of these: the connection limit
and the slow-query log.

## Maintenance

PostgreSQL gets a minor release with bug fixes and security patches every few
months, and a major version each year. Somebody must apply them.

- **Minor updates and patches.** A managed service applies them in a
  **maintenance window** that you choose. Choose a quiet hour, for example
  Sunday at 3 AM. Never 1 PM.
- **Major version upgrades.** You start these yourself. Test the app on the new
  version first.
- **Table and index care.** PostgreSQL cleans up old row versions with
  autovacuum. On a busy table you check that it keeps up. The next lesson
  explains it.

A patch restarts the server, so connections drop for a short time. With high
availability, the service patches the standby first and then fails over, which
makes the interruption shorter.

## Scaling

The traffic grows. There are three ways to give the database more.

| Way | What changes | Good for | The cost |
|---|---|---|---|
| **Scale up** | More CPU and memory on the same server | More orders at the peak | A restart, so a short interruption |
| **Add storage** | A larger disk | More data | Usually none. But most services cannot make a disk smaller again |
| **Scale out reads** | One or more read replicas | Reports, dashboards, search | Replication lag |

The peak in the example is predictable: 1 PM to 3 PM, every day. So scale up
*before* it, not during it. A restart at 1:30 PM is a failure that you caused.

> [!TIP]
> Look at the queries before you buy a larger server. One missing index can use
> more CPU than all the real traffic together.

## Security management

The database holds users, orders and payment records. Four gates stand in
front of them.

![Network, encryption, identity and privileges, and one role for each job.](mgmt-6-security.svg)

Give each service its own role, with only the privileges it needs. This is
*least privilege*.

```sql
-- The report jobs can read. They cannot change anything.
CREATE ROLE reporting LOGIN;
GRANT SELECT ON orders, listings TO reporting;

-- The API can read and write rows. It cannot drop a table.
CREATE ROLE app_api LOGIN;
GRANT SELECT, INSERT, UPDATE ON orders, listings TO app_api;
```

Now a bug in a report cannot damage the orders:

```sql
-- signed in as reporting
UPDATE orders SET status = 'refunded';
-- ERROR:  permission denied for table orders
```

The wrong `DELETE` at 2 PM is the same lesson. A person who signs in to
production with a read-only role cannot delete 500 orders by mistake.

## Key takeaways

- The management functions are **what you do** to run a database: back up,
  recover, fail over, replicate, monitor, maintain, scale and secure.
- **Backups and PITR** protect the data. PITR replays the saved changes on top
  of a backup and stops at the second you choose.
- **High availability** protects the service. A standby takes over, but the app
  must connect again and retry.
- **A replica is not a backup.** It copies your mistakes as fast as your
  orders.
- **Monitor** five numbers, and alert before the limit, not at it.
- Do **maintenance** and **scaling** in a quiet hour.
- Give each service **its own role** with the least privileges that work.

Next: [Configuration settings](02-configuration-settings.md), which control how
PostgreSQL itself behaves.
