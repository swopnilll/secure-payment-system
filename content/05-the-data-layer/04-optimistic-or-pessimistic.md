---
title: "Optimistic or pessimistic: how to choose"
lede: The two tools stop the lost update. So correctness does not decide between them. The traffic does. One test, the same work for the two tools, and the numbers that show when each one wins.
quiz:
  - q: The version check and the row lock give the same correctness. What is different?
    options:
      - The version check can lose an update when the traffic is high
      - What a request does when the row is busy. With a row lock it waits. With a version check it does its work again
      - The row lock is always slower
    answer: 1
    why: You pay with time, or you pay with repeated work. In each test of this lesson the balance was correct for the two tools.
  - q: 200 requests change 200 different rows. No two requests want the same row. Why was the row lock 9 times slower (506 ms and 58 ms)?
    options:
      - The locks waited for other locks
      - Each request kept a connection from the pool while its logic ran, and the pool has only 10 connections
      - FOR UPDATE is a slow statement
    answer: 1
    why: No lock waited here. A lock lives in a transaction, and an open transaction keeps a connection. The requests made a line for connections, not for rows.
  - q: 100 requests want one row at the same instant. The version check has 5 attempts. What happened in the test?
    options:
      - All 100 were done, faster than with the row lock
      - 11 were done and 89 got an error, in about 240 ms
      - The balance was wrong
    answer: 1
    why: One row accepts one write at a time. The row lock made the other requests wait, up to 2.4 seconds. The version check gave them an error quickly. The balance was correct in the two cases.
  - q: When is a row lock the better choice?
    options:
      - When most requests change different rows
      - When few requests want the same row, when the logic is costly to do again, or when no request may get a "try again" answer
      - Always, because it is simpler
    answer: 1
    why: With 300 ms of logic, the version check ran the logic 40 times for 5 results. The row lock ran it 10 times for 10 results.
  - q: Why is optimistic locking the usual default for a general-purpose payment gateway?
    options:
      - It is newer
      - Most payments go to different customers and different stores, so most writes do not conflict, and no request waits for a lock
      - Pessimistic locking is not correct for money
    answer: 1
    why: The workload decides. A retry now and then costs less than a lock for each request. This stays true only while conflicts are rare.
---

# Optimistic or Pessimistic: How to Choose

You now have two tools that stop the
[lost update](/learn/the-data-layer/the-lost-update).

- [Optimistic locking](/learn/the-data-layer/optimistic-locking) lets the
  requests run. It finds a conflict at the write, with a version number, and
  tries again.
- [Pessimistic locking](/learn/the-data-layer/pessimistic-locking) takes the
  row with `SELECT … FOR UPDATE`. The other requests wait.

The two tools are correct. So why do many internet companies prefer the
version check? And why do many banks still use row locks?

Correctness does not answer this. You must look at what happens when
thousands of requests arrive at the same time: how many are done, how long
they wait, and what the database does during that time.

This lesson puts the two tools in the same test, with the same work.

## The same safety, two different prices

The two tools are different in one thing: what a request does when a
different request has the row.

![The same safety, two different prices](vs-1-two-prices.svg)

- With a **row lock**, the request **waits**. You pay with time.
- With a **version check**, the request **does its work again**. You pay
  with repeated work.

When few requests want the same row, you pay almost nothing with either
tool. The difference comes with **contention**: many requests that want the
same row at the same moment.

## The test

One table of accounts. Each request adds 1 to the balance of one account,
with 20 ms of business logic between the read and the write.

```ts
// Optimistic: read, logic, write with the version. No connection is held during the logic.
async function optimistic(id: number) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { rows } = await pool.query('SELECT balance, version FROM account WHERE id = $1', [id]);
    await logic();                                              // 20 ms
    const res = await pool.query(
      'UPDATE account SET balance = $2, version = version + 1 WHERE id = $1 AND version = $3',
      [id, rows[0].balance + 1, rows[0].version]);
    if (res.rowCount === 1) return;
    await sleep(backoffWithJitter(attempt, { baseMs: 10, maxMs: 200 }));
  }
  throw new Error('The account is busy. Try again.');
}

// Pessimistic: one transaction. The lock and the connection are held during the logic.
async function pessimistic(id: number) {
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    const { rows } = await tx.query('SELECT balance FROM account WHERE id = $1 FOR UPDATE', [id]);
    await logic();                                              // 20 ms
    await tx.query('UPDATE account SET balance = $2 WHERE id = $1', [id, rows[0].balance + 1]);
    await tx.query('COMMIT');
  } catch (error) {
    await tx.query('ROLLBACK');
    throw error;
  } finally {
    tx.release();
  }
}
```

These are the two patterns from the last two lessons, as plain SQL with the
`pg` driver. The conditions are the same for the two functions:

- PostgreSQL 18 and a pool of 10 connections, on one machine.
- All the requests start at the same instant. This is the worst case: a
  burst.
- After each test, the sum of the balances is compared with the number of
  requests that were done. It was equal each time. **Neither tool lost an
  update.**

> [!NOTE]
> Your numbers will be different. The shape will be the same.

## Test 1: the same 200 requests, on fewer and fewer rows

200 requests. First they go to 200 different rows, then to 50 rows, 20, 5,
and at the end all 200 go to one row. The work is the same. Only the
contention grows.

![The same 200 requests, on fewer and fewer rows](vs-2-contention.svg)

```text
200 rows   optimistic  ok=200 failed=  0 total=   58 ms  attempts=200
           pessimistic ok=200 failed=  0 total=  506 ms  attempts=200
 50 rows   optimistic  ok=200 failed=  0 total=  166 ms  attempts=499
           pessimistic ok=200 failed=  0 total=  530 ms  attempts=200
 20 rows   optimistic  ok=157 failed= 43 total=  402 ms  attempts=751
           pessimistic ok=200 failed=  0 total=  580 ms  attempts=200
  5 rows   optimistic  ok= 50 failed=150 total=  429 ms  attempts=927
           pessimistic ok=200 failed=  0 total= 1007 ms  attempts=200
  1 row    optimistic  ok= 11 failed=189 total=  390 ms  attempts=986
           pessimistic ok=200 failed=  0 total= 4875 ms  attempts=200
```

Three things to learn from this.

**With no contention, the version check is 9 times faster.** 58 ms and
506 ms. No lock waited for a different lock in that first line. The row lock
is slow there because each request keeps a connection for the full 20 ms of
logic, and the pool has 10 connections. 200 requests ÷ 10 connections ×
about 25 ms is 500 ms. The requests made a line for *connections*.

**The price of the version check is attempts.** 200 requests needed 200
attempts, then 499, then 751, 927 and 986. Each failed attempt is a read,
20 ms of logic and a write that changed nothing. After 5 attempts the request
gets an error.

**The price of the row lock is time.** It always did 200 of 200, with 200
attempts. But the time went from 506 ms to 4,875 ms.

## Test 2: one row, more and more requests

Now the worst case only. One row, and 5, 10, 25, 50 and 100 requests at the
same instant.

![One hot row: a long wait, or a fast error](vs-3-one-hot-row.svg)

```text
  5 requests   optimistic  ok=  5 failed= 0  max= 184 ms  attempts= 15
               pessimistic ok=  5 failed= 0  max= 123 ms  attempts=  5
 10 requests   optimistic  ok=  8 failed= 2  max= 234 ms  attempts= 39
               pessimistic ok= 10 failed= 0  max= 241 ms  attempts= 10
 25 requests   optimistic  ok=  9 failed=16  max= 228 ms  attempts=112
               pessimistic ok= 25 failed= 0  max= 617 ms  attempts= 25
 50 requests   optimistic  ok= 10 failed=40  max= 247 ms  attempts=239
               pessimistic ok= 50 failed= 0  max=1228 ms  attempts= 50
100 requests   optimistic  ok= 11 failed=89  max= 241 ms  attempts=486
               pessimistic ok=100 failed= 0  max=2427 ms  attempts=100
```

**The row lock makes a line.** Two times the requests, two times the wait:
617 ms, 1,228 ms, 2,427 ms. The time for an answer grows in a straight line
with the load. The speed is fixed at about 41 requests each second, because
one request at a time has the row.

**The version check does not wait, and it does not do more work that
counts.** The longest answer stays near 240 ms. But only about 10 requests
are done, also when 100 arrive. The others get a fast error.

You can give the version check more attempts:

```text
100 requests, one row
optimistic,   5 attempts: ok= 10 failed=90 total= 394 ms  attempts= 487
optimistic,  20 attempts: ok= 86 failed=14 total=2308 ms  attempts=1323
optimistic, 100 attempts: ok=100 failed= 0 total=2834 ms  attempts=1348
pessimistic:              ok=100 failed= 0 total=2479 ms  attempts= 100
```

With 100 attempts, all 100 requests are done. It takes 2,834 ms, a little
longer than the row lock, and it needs 1,348 attempts for 100 writes. That
is more than 13 runs of the logic for each result.

> [!IMPORTANT]
> One row accepts one write at a time. No locking tool changes that. On a
> hot row, the row lock gives you a long wait. The version check gives you a
> fast error, or the same long time with much more work.

## Test 3: long business logic

One row, 10 requests, and **300 ms** of logic in place of 20 ms.

```text
optimistic  ok= 5 failed=5 total=1707 ms  attempts=40
pessimistic ok=10 failed=0 total=3064 ms  attempts=10
```

The version check ran the logic 40 times and got 5 results. That is 12
seconds of work for 1.5 seconds of useful work. The row lock ran the logic
10 times and got 10 results.

When the work is costly to do again, a wait is cheaper than a retry.

## The benchmark table

![The benchmark table](vs-4-benchmark-table.svg)

| | Optimistic: version check | Pessimistic: row lock |
| --- | --- | --- |
| Correctness | No lost update | No lost update |
| When the row is busy | The write changes 0 rows. Read again, work again | The request waits in a line |
| The price | Repeated work: more queries, more CPU | Time: a longer wait for each answer |
| Lock during the logic | No | Yes, until `COMMIT` or `ROLLBACK` |
| Database connection | Only for two short queries | One connection for the full transaction |
| Low contention | Fast | Fast enough. Slower when the logic is long |
| High contention | Many retries, then errors | A long line. The wait grows with the load |
| What you must build | A version column and a retry loop | `FOR UPDATE` in a transaction, and wait limits |

### How each one fails

The two tools also fail in different ways when the load is too high.

**The row lock** fails with a line. The line fills the connection pool, and
then requests for *other* rows fail too, because they get no connection. You
saw this in the last lesson: 31 of 50 payouts failed with `P2028`. Two
transactions that lock two rows in opposite order make a deadlock.

**The version check** has no line, no held connection and no deadlock on the
row. It fails with wasted work. The database and the application servers
use CPU for attempts that change nothing, and the callers get
`409 Conflict`.

## When a row lock is still the right choice

Do not remove the row lock from your tools. There are three cases where it
is the better one.

![When a row lock is still the right choice](vs-5-when-row-lock.svg)

**1. Few requests want the same row.** With fewer than about 10 writes on
one row at the same moment, the line is short. In test 2, with 5 requests,
the row lock was done in 123 ms and the version check in 184 ms. The row
lock is also less code: no version column and no retry loop.

**2. A retry costs more than a wait.** A long calculation, or a workflow
with many steps. Each failed version check throws the work away and starts
again. Test 3 shows the price.

**3. No request may get "try again".** Some financial settlement systems,
stock reservations and workflows with strict rules need each operation to
be done one time, in a fixed order. There, a wait that you can predict is
better than a conflict that the caller must resolve.

> [!WARNING]
> "Long logic" is not "a long lock". A network call does not go in the lock.
> Lock, check, write and commit. Then call the other system. The
> [last lesson](/learn/the-data-layer/pessimistic-locking) shows the
> pattern: 50 payouts went from 10,314 ms to 370 ms.

> Pessimistic locking is not wrong. It is the wrong default for a payment
> gateway with high traffic.

## The verdict for a payment gateway

For a general-purpose payment gateway, **optimistic locking wins**.

![For a payment gateway, optimistic locking wins](vs-6-verdict.svg)

It does not win because it is simpler. It is not simpler. It does not win
because it is newer, and it does not win because the row lock is wrong.

It wins because of what payment traffic looks like. Thousands of customers
pay at the same time, but they use different accounts, different stores and
different payment rows. Most transactions do not conflict.

The version check uses this fact. No request waits behind a lock. The
requests run side by side, and the code handles a conflict only when one
happens. That is the first line of test 1: 58 ms and 506 ms.

When the traffic grows, the system continues to work on the requests at the
same time. It does not become a line. The result is more throughput, a
shorter time for each answer, and connections that are free for other work.

For most payment platforms with high traffic, a retry now and then costs
much less than a lock for each request.

## How to decide

Do not start with the tool. Start with the workload.

![Start from the workload, not from the tool](vs-7-decide.svg)

> A junior engineer asks: *which locking strategy do I use?*
> A staff engineer asks: *what contention does my system have?*

The answer depends less on the database and more on the traffic:

| The workload | The tool |
| --- | --- |
| Most requests change different rows | Version check |
| Some requests want the same row, and the logic is short | Version check, with enough attempts |
| Few requests want the same row, and simple code is more important than speed | Row lock |
| The logic is long or costly to repeat | Row lock, with the lock as short as possible |
| Each request must be done, in order, with no "try again" | Row lock, with `lock_timeout` |
| Hundreds of requests each second want one row | Neither. See [balance sharding](/learn/the-data-layer/balance-sharding) |

A system can use the two tools. A payment row can use the version check, and
the nightly settlement job can use a row lock. You do not select one tool
for all time.

> [!TIP]
> **The golden rule.** Choose the simplest solution that guarantees
> correctness and gives the performance that your system needs.

## Recap

![Recap: optimistic or pessimistic](vs-8-recap.svg)

## Takeaways

1. The two tools guarantee correctness. They are different in what a request
   does when the row is busy.
2. The row lock **prevents** the conflict. The others wait. The price is
   time, and the wait grows in a straight line with the load.
3. The version check **finds** the conflict at the write. The others try
   again. The price is repeated work.
4. With no contention, the version check was 9 times faster, because it
   holds no connection during the logic.
5. A row lock is still right for low concurrency, for logic that is costly
   to repeat, and for work that must be done in strict order.
6. For a payment gateway, the version check is the default, because most
   payments do not conflict.
7. There is no universal winner. The workload decides.

## What comes next

All of this assumes that conflicts are rare. For most stores, that is true.

But look again at the last line of test 1. 200 requests, one row. The
version check finished 11. The row lock needed almost 5 seconds. Neither
result is good.

What if Megastore is not a normal store? What if it is as large as
McDonald's, with 500 payments each second, and all of them change the same
balance row? Then a conflict is not the exception. It is the normal case.

Is the version check still the better tool there? Or is this the point where
a completely different design is necessary? That is
[the next lesson](/learn/the-data-layer/balance-sharding).
