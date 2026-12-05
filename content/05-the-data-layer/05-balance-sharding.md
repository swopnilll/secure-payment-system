---
title: "Balance sharding: the McDonald's problem"
lede: One store gets 500 payments each second, and all of them change one balance row. No locking tool can save that row. So do not make the lock faster. Divide the row.
quiz:
  - q: One store gets 500 payments each second on one balance row. Why does the version check stop working?
    options:
      - The UPDATE statement is too slow
      - Almost each request reads a version that a different request changes before the write. Conflicts are the normal case, and the retries become the work
      - The version number becomes too large
    answer: 1
    why: In the test, 191 of 2,000 payments were done, with 9,586 attempts. The database repeated the same work 50 times for each payment that was done.
  - q: What does balance sharding change?
    options:
      - The locking tool. It uses row locks in place of the version check
      - The database. It needs a distributed database
      - Where the balance is kept. One logical balance is stored as N rows, and each row has its own version
    answer: 2
    why: The version check is the same and the database is the same. Only two payments that get the same shard can conflict.
  - q: A payment of $20 arrives for a store with 10 shards. How many rows does the write change?
    options:
      - One. A hash of the store and the payment selects the shard
      - Ten. Each shard gets $2
      - Two. One shard and one row for the total
    answer: 0
    why: Only the selected shard changes. The other nine are not touched, so the payments on them continue independently.
  - q: How do you read the total balance of a sharded store?
    options:
      - Read shard 0
      - "SELECT SUM(balance) of all the shards of that store, in one statement"
      - Keep a second row with the total and update it with each payment
    answer: 1
    why: One statement sees one snapshot, so the sum is consistent also during writes. A second row with the total would be a new hot row.
  - q: A store with 100 shards of $100 each asks for a payout of $5,000. What must the payout do?
    options:
      - Take $5,000 from the shard that the hash selects
      - Lock all the shards of the store in shard order, check the sum, and take the money from many shards in one transaction
      - Refuse, because no shard has $5,000
    answer: 1
    why: The rule "the balance must not go below zero" is about the total. The payout is rare, so it can lock all the shards for a moment.
  - q: Which stores get a sharded balance?
    options:
      - All stores, so that the system is ready for scale
      - Only the few stores where you measured that one row is the bottleneck
      - No store. Use a row lock for the large ones
    answer: 1
    why: A single row is simpler and is right for almost all stores. Sharding is a targeted fix. A store with one row is a store with N = 1, so one code path serves the two shapes.
---

# Balance Sharding: The McDonald's Problem

[The last lesson](/learn/the-data-layer/optimistic-or-pessimistic) ended with
a verdict: for a payment gateway, the version check wins, **while conflicts
are rare**.

Now the condition is not true. Megastore is not a normal store. It is as
large as McDonald's.

> **The interviewer asks:** "You onboard a very large merchant. It gets five
> hundred payments each second. With your optimistic locking, almost all the
> writes fail and retry. The system burns down. What do you do?"

![What this lesson covers](shard-1-plan.svg)

## Why the version check breaks

The version check assumes that most writes succeed at the first attempt, and
that a retry is rare.

With 500 payments each second for one store, each payment reads the same
balance row. During the 20 ms of logic of one payment, about ten other
payments arrive and read the same version. One of them writes. All the
others find a different version, read again, and collide again.

![The hot row: 500 payments each second for one balance](shard-2-hot-row.svg)

This is the test. 500 payments each second for 4 seconds, one store, the
version check from the last lessons with 5 attempts:

```text
1 row   ok= 191 failed=1809 attempts=9586 (50.19 per success)  sum=3820 (correct)
```

Of 2,000 payments, 191 were done. The database did 9,586 attempts, each one a
read and a write that changed nothing. That is **50 attempts for each payment
that was done**.

The balance is correct: 191 × $20 = $3,820. No money was lost. But 1,809
customers got an error.

The update is not expensive. The database is not too small. It is busy
because it does the same work again and again. On a hot row, the retries are
the bottleneck.

### The row lock does not help

The other tool gives each payment its turn. One row, 20 ms in the lock, so
about 41 payments each second. But 500 arrive each second.

```text
1 row, row lock, 500 a second for 2 seconds:  ok=1000 failed=0  max=22379 ms  done in 24377 ms
```

No errors. But after only 2 seconds of this traffic, the last payment waited
**22 seconds**. The line never becomes shorter, because more payments arrive
than the row can take.

So the question "how do we retry faster?" is the wrong question, and "how do
we make the lock smarter?" is wrong too.

> [!IMPORTANT]
> The right question: how do we remove the hot row?

## The idea: divide the row

Stop making each payment fight for the same row. Do not keep one balance for
the store. Keep many small balances.

![The idea: divide the balance row](shard-3-split.svg)

Each small balance is a **shard**: a normal row with a part of the money and
its own version number. A store has 10 shards, or 50, or 100.

- The business still sees **one** balance: $10,000.
- The database keeps it in **ten** rows of $1,000.

A payment changes only one of the shards. So the 500 writes each second are
not on one row. They are about 50 on each of 10 shards, or about 5 on each of
100 shards.

The locking tool did not change. The database did not change. Only the place
where the data is kept changed.

> One hot row becomes many cool rows.

## How it works

![How balance sharding works](shard-4-how-it-works.svg)

### 1. The table

```sql
CREATE TABLE balance_shard (
  merchant_id text   NOT NULL,
  shard_id    int    NOT NULL,
  balance     bigint NOT NULL,          -- in cents
  version     int    NOT NULL DEFAULT 0,
  PRIMARY KEY (merchant_id, shard_id)
);
```

Each row is one shard of one store. The important column is `version`:
**each shard has its own version**. A conflict on shard 42 has no effect on
shard 5, 18 or 91.

When a store starts, create its N rows:

```sql
INSERT INTO balance_shard (merchant_id, shard_id, balance)
SELECT 'megastore', n, 0 FROM generate_series(0, 9) AS n;
```

Keep N in the row of the store, for example a column
`merchant.balance_shards`. A normal store has `1`.

### 2. The write: select one shard

Which shard gets the payment? A hash of the store id and the payment id
gives the number.

```ts
import { createHash } from 'node:crypto';

/** The same payment always gets the same shard. */
function pickShard(merchantId: string, paymentId: string, shardCount: number) {
  const hash = createHash('sha256').update(`${merchantId}:${paymentId}`).digest();
  return hash.readUInt32BE(0) % shardCount;
}
```

Then the write is the version check that you know. Only the `WHERE` has one
more condition.

```ts
async function credit(merchantId: string, paymentId: string, amount: number, shardCount: number) {
  const shard = pickShard(merchantId, paymentId, shardCount);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // 1. Read ONE shard and its version.
    const { rows } = await pool.query(
      'SELECT balance, version FROM balance_shard WHERE merchant_id = $1 AND shard_id = $2',
      [merchantId, shard]);

    // 2. Business logic. No lock is held.
    const newBalance = Number(rows[0].balance) + amount;

    // 3. Write, only if nobody changed THIS shard after the read.
    const res = await pool.query(
      `UPDATE balance_shard SET balance = $3, version = version + 1
        WHERE merchant_id = $1 AND shard_id = $2 AND version = $4`,
      [merchantId, shard, newBalance, rows[0].version]);
    if (res.rowCount === 1) return;

    await sleep(backoffWithJitter(attempt, { baseMs: 10, maxMs: 200 }));
  }
  throw new Error('The account is busy. Try again.');
}
```

A payment of $20 arrives, and the hash gives shard 7. The balance of shard 7
goes from $1,000 to $1,020 and its version goes up by 1. The other nine
shards are not touched.

Only two payments that get **the same shard** can conflict. All the others
continue independently.

**Is the hash even?** Measured with 2,000 payment ids:

```text
 10 shards: min 174, max 228 payments on a shard (mean 200)
100 shards: min 10,  max 29  payments on a shard (mean 20)
```

> [!NOTE]
> A random shard number also divides the load. The hash has one advantage: a
> payment always goes to the same shard, so you can find the row that a
> payment changed.

### 3. The read: add the shards

The balance is in many rows now. For the total, add them.

```sql
SELECT SUM(balance) FROM balance_shard WHERE merchant_id = 'megastore';
```

The read does more work: N rows, not one. Measured, 1,000 reads each:

```text
  1 shard:  0.30 ms for each read of the total
 10 shards: 0.32 ms
100 shards: 0.30 ms
```

At this size you cannot see the difference. The rows of one store are next
to each other in the primary key, and the network round trip is the larger
part of the time.

**Is the sum correct during writes?** One `SELECT` statement sees one
snapshot of the database. A payment is in the sum or it is not. The test read
the total 348 times during 1,000 writes. Each value was a multiple of $20,
and no value was smaller than the one before it.

> [!WARNING]
> Do not keep a second row with the total "to make the read fast". Each
> payment must update that row, so it is the hot row again.

### 4. Grow: more shards

The store grows, and 10 shards are not enough. Add rows, then change N.

```sql
-- 1. Add 90 empty shards.
INSERT INTO balance_shard (merchant_id, shard_id, balance)
SELECT 'megastore', n, 0 FROM generate_series(10, 99) AS n;

-- 2. Now tell the writers.
UPDATE merchant SET balance_shards = 100 WHERE id = 'megastore';
```

The new rows start at $0. The sum does not change, so no money moves. The
order of the two steps is important: first the rows, then the number. A
writer that still uses N = 10 writes to shards 0 to 9, and they exist.

Measured: the test went from 10 to 100 shards after 2 seconds of the
500-a-second load.

```text
grew to 100 shards in 2 ms
ok=1729 failed=271  sum=34580 (correct)   rows 100, rows with money 100
```

The 271 errors are from the first 2 seconds, on 10 shards. The sum is correct.

> [!NOTE]
> To use **fewer** shards is more work. You must move the money out of the
> shards that you remove, in a transaction that locks them, and change N
> first so that no writer selects them.

## Measured: 1, 10, 50 and 100 shards

The same traffic, the same code, the same database. Only N changes.

![Measured: the same traffic on 1, 10, 50 and 100 rows](shard-5-measured.svg)

```text
  1 shard    ok= 191 failed=1809 attempts=9586 (50.19 per success)  p95=212 ms
 10 shards   ok=1434 failed= 566 attempts=6424 ( 4.48 per success)  p95=197 ms
 50 shards   ok=1997 failed=   3 attempts=2564 ( 1.28 per success)  p95= 68 ms
100 shards   ok=2000 failed=   0 attempts=2266 ( 1.13 per success)  p95= 50 ms
```

With 100 shards, all 2,000 payments are done, and the database does four
times less work than it did for 191 payments on one row.

Two things to see.

**Ten shards are not enough here.** 566 payments still failed. Fifty writes
each second on one shard, with 20 ms between the read and the write, is still
about one other payment in the same shard at the same time.

**How to select N.** Calculate how many payments are between their read and
their write at one moment:

```text
writes in flight = writes each second × time from the read to the write
                 = 500 × 0.025 s ≈ 12
```

Then select N so that `writes in flight ÷ N` is much smaller than 1. With
100 shards it is about 0.12, and 1.13 attempts were enough for each payment.

### First check: do you need the read?

One more result from the same test, on **one row**:

```text
1 row, atomic increment   ok=2000 failed=0  attempts=2000  p95=2 ms
```

```sql
UPDATE balance_shard SET balance = balance + 20 WHERE merchant_id = 'megastore' AND shard_id = 0;
```

When the write is only "add $20", with no rule that needs the old value, the
database can do it in one statement. There is no read, so there is no stale
version and no retry. This is
[the conditional write from the first lesson](/learn/the-data-layer/the-lost-update),
and it handled 500 each second on one row.

It has limits. The row is still locked from the `UPDATE` to the `COMMIT`. In
a real payment, that transaction also writes the payment row and other rows,
so the writes on the hot row go one at a time. And a rule that needs the old
value (a limit, a fee tier, a check) needs the read again.

> [!TIP]
> Use the simplest tool that works. First try to remove the read. Add shards
> when the hot row is still the bottleneck. The two tools also work
> together: an atomic increment on one of N shards.

## The hard part: money that goes out

A payment adds money, and it can add it to any shard. A payout takes money,
and the rule is about the **total**: the balance must not go below zero.

A store has 100 shards with $100 each, and wants a payout of $5,000. No
shard has $5,000.

![The hard part: money that goes out](shard-6-payout.svg)

So the payout uses the other tool. It locks **all** the shards of the store,
checks the sum, and takes the money from as many shards as necessary.

```ts
async function payout(merchantId: string, amount: number) {
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');

    // 1. Lock all the shards of this store. Always in the same order: no deadlock.
    const { rows } = await tx.query(
      `SELECT shard_id, balance FROM balance_shard
        WHERE merchant_id = $1 ORDER BY shard_id FOR UPDATE`, [merchantId]);

    // 2. The rule is about the total.
    const total = rows.reduce((sum, row) => sum + Number(row.balance), 0);
    if (total < amount) throw new Error('Insufficient funds');

    // 3. Take the money from the shards, one after the other.
    let left = amount;
    for (const row of rows) {
      const take = Math.min(left, Number(row.balance));
      if (take > 0) {
        await tx.query(
          `UPDATE balance_shard SET balance = balance - $3, version = version + 1
            WHERE merchant_id = $1 AND shard_id = $2`, [merchantId, row.shard_id, take]);
      }
      left -= take;
      if (left === 0) break;
    }
    await tx.query('COMMIT');
  } catch (error) {
    await tx.query('ROLLBACK');
    throw error;
  } finally {
    tx.release();
  }
}
```

Measured, two payouts of $8,000 at the same time, from 10 shards of $1,000:

```text
two payouts of 8000: ok, Insufficient funds
shards now: [0, 0, 0, 0, 0, 0, 0, 0, 1000, 1000]  total 2000
```

What to see in this code:

- **`ORDER BY shard_id FOR UPDATE`.** Each payout locks the shards in the
  same order, so two payouts cannot make a
  [deadlock](/learn/the-data-layer/optimistic-locking).
- **`version = version + 1`.** A payment that read a shard before the payout
  finds a different version at its write, and tries again. The two tools
  work together.
- **It is short.** No network call is in this transaction. The call to the
  bank goes after the commit, as in
  [the lesson on pessimistic locking](/learn/the-data-layer/pessimistic-locking).

This is the trade of the full design. Payments arrive 500 times each second:
they are fast and touch one shard. A payout happens a few times each day: it
is slower and locks all the shards for a moment.

## What you get, and what it costs

| | One row | N shards |
| --- | --- | --- |
| Writes that can conflict | All the writes of the store | Only the writes on the same shard |
| 500 payments each second | 191 of 2,000 done | 2,000 of 2,000 done, with 100 shards |
| Read the balance | One row | `SUM` of N rows |
| Payout | Locks one row | Locks N rows |
| Code | The version check | The version check, a hash, a shard count, a payout that uses many rows |
| To operate | Nothing special | Select N, grow N, watch the conflicts for each store |

In a payment system, this is usually a good trade. Each payment, refund and
payout writes the balance. A person looks at the balance a few times each
day. So you make the rare operation a little more expensive, and the
frequent operation much cheaper.

## Two shapes, not one

If sharding works this well, why not use it for all stores?

Because the aim of architecture is not the most advanced design. It is the
simplest design that does the job.

![Two shapes, not one](shard-7-two-shapes.svg)

**One row** is right for almost all stores. They do not send enough writes
to make a hot row, and the last lesson showed that the version check is fast
there. Shards give them nothing, only more code and more rows.

**N shards** is right for the few stores, about 1 in 100, with so much
traffic that one row is the bottleneck.

You do not have one architecture for all stores. You have two shapes. And
the table above makes this easy: a store with one row is a store with
`balance_shards = 1`. `pickShard` returns 0, and `SUM` adds one row. One code
path serves the two shapes.

> A staff engineer does not put each customer on the most scalable design.
> They know which customers need it.

This is also what an interviewer looks for. Not the person who knows the
most advanced pattern, but the person who can say when it is necessary and
when it is not.

## Recap

![Recap: balance sharding](shard-8-recap.svg)

## Takeaways

1. When all the writes of a store go to one row, that row limits the
   throughput. At 500 writes each second, the version check did 50 attempts
   for each payment that was done.
2. A row lock does not fix it. It changes the errors into a line that grows.
3. **Balance sharding** keeps one logical balance in N rows. Each shard has
   its own version.
4. A write selects one shard with a hash and changes only that shard. The
   version check is the same as before.
5. The total balance is the `SUM` of the shards.
6. A payout must lock all the shards of the store, in a fixed order.
7. Select N from the traffic: writes in flight ÷ N must be much smaller
   than 1.
8. Sharding is a targeted fix. Start with one row, measure the contention,
   and add shards only where one row is the bottleneck.

> [!TIP]
> Do not optimize for a scale that you do not have.

## What comes next

The balance is now correct, and it scales. But it is only a number.

An auditor calls and asks: *why is this balance $10,020?* "Look in the logs"
is not a good answer for a system that keeps money. A financial system must
also keep the full history of how each balance became what it is.

That is the **double-entry ledger**, the base that makes each balance
traceable and possible to audit. It is the next section.

First, [the last lesson of this section](/learn/the-data-layer/the-story-so-far)
puts the five lessons together in one story.
