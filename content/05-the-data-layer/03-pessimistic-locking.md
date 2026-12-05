---
title: "Pessimistic locking: lock the row first"
lede: Take a lock on the row before you read it. Every other request that wants the row waits until you are done. It is simple and safe, and it makes a line.
quiz:
  - q: When does the database release a lock that SELECT … FOR UPDATE took?
    options:
      - When the SELECT statement is done
      - When the transaction ends, with COMMIT or ROLLBACK
      - After a fixed time
    answer: 1
    why: The lock lives as long as the transaction. That is why the statement must be in a transaction, and why all the work in that transaction counts as time in the lock.
  - q: Transaction A holds a row lock. Transaction B runs SELECT … FOR UPDATE on the same row. What happens to B?
    options:
      - It fails at once
      - It reads the old value and continues
      - It waits until A commits or rolls back
    answer: 2
    why: B does not fail and does not retry. It waits. In the test it waited about 190 ms and then read the new balance.
  - q: In PostgreSQL, what does a plain SELECT do when the row is locked by FOR UPDATE?
    options:
      - It reads the last committed value and does not wait
      - It waits for the lock
      - It returns an error
    answer: 0
    why: Measured, 67 ms with the lock held for 500 ms. So a code path that reads with a plain SELECT and then writes is not protected by the locks of other code paths.
  - q: Each payment holds the row lock for 200 ms. 10,000 payments arrive for one store. How long does the last one wait?
    options:
      - About 200 ms
      - About 33 seconds
      - About 33 minutes
    answer: 2
    why: 10,000 × 200 ms = 2,000 seconds = 33.3 minutes. The payments go one at a time.
  - q: What is the best fix for a gateway call that runs with the lock held?
    options:
      - A larger connection pool
      - Move the call out of the transaction. Lock, check and reserve in one short transaction, then call the gateway, then save the result
      - A longer transaction timeout
    answer: 1
    why: A larger pool or a longer timeout only lets the line grow. A short lock removes the line. In the test, 50 payouts went from 10,314 ms to 370 ms.
---

# Pessimistic Locking: Lock the Row First

[Optimistic locking](/learn/the-data-layer/optimistic-locking) lets a conflict
happen, finds it at the write, and tries again.

There is an older and more direct tool. Do not let the conflict happen. The
first transaction takes the row. Each other transaction that wants the row
**waits**.

This is **pessimistic locking**. In SQL it is `SELECT … FOR UPDATE`.

## The idea

It is called *pessimistic* because it expects that a conflict is likely. So it
takes a lock **before** the read, and keeps it until the work is done.

![Pessimistic locking: lock first, then work](pess-1-idea.svg)

The four steps:

1. **Lock.** `SELECT … FOR UPDATE` reads the row and locks it.
2. **Logic.** The application checks the balance and applies its rules.
3. **Write.** `UPDATE` the row. The lock is still held.
4. **Commit.** The transaction ends. The database releases the lock.

You do not release the lock yourself. There is no "unlock" statement. The
lock ends when the transaction ends.

## The SQL

```sql
BEGIN;

SELECT balance FROM accounts WHERE id = 'megastore' FOR UPDATE;
-- The row is locked now. balance = 100

-- The application does its logic here: 100 - 80 = 20

UPDATE accounts SET balance = 20 WHERE id = 'megastore';

COMMIT;
-- The lock is released here.
```

`FOR UPDATE` tells the database: *I will change this row. Lock it for me.*

There is no version column, no condition in the `UPDATE` and no retry loop.
The database gives one transaction at a time the right to change the row.

> [!NOTE]
> PostgreSQL and MySQL use `FOR UPDATE`. SQL Server uses a table hint for the
> same job: `SELECT … FROM accounts WITH (UPDLOCK, ROWLOCK) WHERE id = @id`.

## Two transactions want the same row

The account has $100. Transactions A and B each withdraw $80. Only one of
them can succeed.

```flow
{
  "title": "Two withdrawals with a row lock",
  "actors": [
    { "id": "a", "label": "Transaction A (−$80)", "icon": "server" },
    { "id": "db", "label": "Accounts", "icon": "database" },
    { "id": "b", "label": "Transaction B (−$80)", "icon": "server" }
  ],
  "steps": [
    { "title": "A asks for the row with FOR UPDATE.", "text": "No one has the row. The database gives the lock to A and returns the balance.", "from": "a", "to": "db", "label": "SELECT … FOR UPDATE",
      "status": { "db": { "text": "$100, locked by A", "tone": "warn" }, "a": { "text": "has the lock, $100", "tone": "ok" } } },
    { "title": "B asks for the same row.", "text": "The row is locked. B gets no answer. It does not fail and it does not retry. It waits.", "from": "b", "to": "db", "label": "SELECT … FOR UPDATE",
      "status": { "b": { "text": "blocked: waits", "tone": "warn" } } },
    { "title": "A writes the new balance.", "text": "100 − 80 = 20. The lock is still held, so B still waits.", "from": "a", "to": "db", "label": "UPDATE balance = 20",
      "status": { "db": { "text": "$20, locked by A", "tone": "warn" } } },
    { "title": "A commits.", "text": "The transaction ends. The database releases the lock.", "from": "a", "to": "db", "label": "COMMIT",
      "status": { "db": { "text": "$20, free", "tone": "ok" }, "a": { "text": "done", "tone": "ok" } } },
    { "title": "B gets the lock and its answer.", "text": "The SELECT of B continues now. It returns the new balance: $20.", "from": "db", "to": "b", "label": "balance = 20",
      "status": { "db": { "text": "$20, locked by B", "tone": "warn" }, "b": { "text": "has the lock, $20", "tone": "info" } } },
    { "title": "B applies its rule.", "text": "20 is less than 80. The withdrawal is refused. B rolls back, and the lock is released.", "from": "b", "to": "db", "label": "ROLLBACK",
      "status": { "db": { "text": "$20, free", "tone": "ok" }, "b": { "text": "insufficient funds", "tone": "bad" } } }
  ]
}
```

![Transaction B waits until transaction A is done](pess-2-two-transactions.svg)

B never saw the old balance of $100. Its read came after the write of A. So
the lost update cannot happen, and B needs no second attempt.

## Set it up in NestJS with Prisma

Prisma Client has no method for `FOR UPDATE`. You write that one statement
with `$queryRaw`, in an interactive transaction.

### 1. The lock is one small method

```ts
// src/payouts.service.ts
import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from './generated/prisma/client';
import { PrismaService } from './prisma.service';

@Injectable()
export class PayoutsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Locks the account row and returns it. Call it only in a transaction. */
  private async lockAccount(tx: Prisma.TransactionClient, id: string) {
    const rows = await tx.$queryRaw<{ id: string; balance: number }[]>`
      SELECT id, balance FROM "Account" WHERE id = ${id} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException('No such account');
    return rows[0];
  }

  async withdraw(id: string, amount: number) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Lock the row and read it.
      const account = await this.lockAccount(tx, id);

      // 2. Business logic. The lock is held.
      if (account.balance < amount) throw new UnprocessableEntityException('Insufficient funds');

      // 3. Write. The lock is still held.
      return tx.account.update({ where: { id }, data: { balance: account.balance - amount } });
    });
    // 4. The transaction ended. The lock is released.
  }
}
```

What to see in this code:

- **`$transaction(async (tx) => …)`.** The lock needs a transaction. All the
  statements must use `tx`, not `this.prisma`. A statement on `this.prisma`
  runs on a different connection, outside the lock.
- **`$queryRaw` with a template.** `${id}` becomes a query parameter. It is
  not put into the SQL text, so it is safe from SQL injection.
- **A thrown exception rolls back.** When the callback throws, Prisma rolls
  back the transaction, and the lock is released.
- **There is no loop.** Compare this with `changeBalance` in the last lesson.

`PrismaService` is the same file as in the other lessons.

### 2. Run it

Two withdrawals of $80 from $100. A starts first. The logic has a wait of
200 ms, so that you can see the order. This is the real output, on
PostgreSQL 18:

```text
   1 ms  A asks for the lock
   8 ms  A has the lock, reads balance 100
  44 ms  B asks for the lock
 226 ms  A writes balance 20, commits
 232 ms  B has the lock, reads balance 20
 433 ms  B refused: insufficient funds
ok=1 failed=1 [1x Insufficient funds] { id: 'megastore', balance: 20 }
```

B asked at 44 ms and got its answer at 232 ms, a short moment after the
commit of A. For about 190 ms it only waited.

## What waits, and what does not

Transaction A holds the lock on the row `megastore` for 500 ms. During that
time, the test runs other statements and measures them.

![What waits for a row lock, and what does not](pess-3-what-waits.svg)

```text
plain SELECT, same row:        67 ms
FOR UPDATE, different row:     24 ms
UPDATE, different row:         75 ms
UPDATE, same row:              428 ms
FOR UPDATE, same row:          419 ms
```

Two things to learn from this.

**The lock is on one row.** It is not on the table. Payments for other stores
continue at full speed.

**A plain `SELECT` does not wait.** In PostgreSQL it reads the last committed
value. This is good for reports and for pages that only show data. But it has
a result for your code:

> [!WARNING]
> A row lock protects you only if **each** code path that reads and then
> writes uses `FOR UPDATE`. One method that reads with `findUnique` and then
> writes has the lost update again, also when all other methods lock
> correctly.

## The cost: a line

While one transaction has the row, the others wait. One at a time.

Think of a sale. 10,000 customers pay the same store in the same minute. Each
payment locks the row of the store, and **calls the payment gateway with the
lock held**. The call takes 200 ms.

![A lock makes a line: 10,000 payments, one row](pess-4-queue-math.svg)

```text
10,000 payments × 200 ms = 2,000 seconds = 33.3 minutes
```

The last customer has selected the item and typed the card number. Then the
system makes this customer wait 33 minutes to pay.

The database is not slow. The gateway is not slow. The **line** is slow, and
the lock made the line.

### Measured at a small scale

The method below is the slow design. It is here only to measure it.

```ts
  /** SLOW: the gateway call is in the lock. */
  async payoutGatewayInLock(id: string, amount: number) {
    return this.prisma.$transaction(async (tx) => {
      const account = await this.lockAccount(tx, id);
      if (account.balance < amount) throw new UnprocessableEntityException('Insufficient funds');
      await this.gateway(amount);                 // 200 ms, with the lock held
      return tx.account.update({ where: { id }, data: { balance: account.balance - amount } });
    });
  }
```

In the test, `this.gateway` is a function that waits 200 ms.

```text
10 payouts, one account: ok=10 failed=0 in 2143 ms
   done at: 228, 436, 653, 858, 1062, 1283, 1502, 1707, 1922, 2143 ms
```

One payout is done each 200 ms. The time is `requests × time in the lock`.

With 50 payouts, something else happens:

```text
50 payouts, one account: ok=19 failed=31
   [31x P2028 Transaction API error: Unable to start a transaction in the given time.]
```

Prisma has two limits for an interactive transaction:

| Option | Default | What it limits |
| --- | --- | --- |
| `maxWait` | 2 seconds | The wait for a free connection from the pool |
| `timeout` | 5 seconds | The full time of the transaction |

The pool has 10 connections. Ten transactions start. One has the lock, and
nine wait for it with a connection each. The other 40 wait for a connection.
After 2 seconds, those that still have no connection fail with `P2028`.

You can make the limits larger:

```ts
    }, { maxWait: 30_000, timeout: 30_000 });
```

```text
50 payouts, one account, limits of 30 s: ok=50 failed=0 in 10314 ms
```

Now each payout is done, and the last one waited 10 seconds. The larger limit
did not remove the line. It only let the line grow.

## The fix: keep the lock short

The lock must protect the **check** and the **write**. It does not need to
protect the network call.

![Move the slow call out of the lock](pess-5-short-lock.svg)

So divide the work into three steps:

1. **A short transaction.** Lock the row, check the balance, take the money,
   and save a payout row with the status `pending`. Commit.
2. **Call the gateway.** No lock and no transaction are open.
3. **Save the result.** `paid`, or give the money back and save `failed`.

```prisma
// prisma/schema.prisma
model Account {
  id      String @id
  balance Int
}

model Payout {
  id        String @id @default(uuid())
  accountId String
  amount    Int
  status    String @default("pending")
}
```

```ts
  /** The gateway call is outside the lock. */
  async payout(id: string, amount: number) {
    // 1. Short transaction: lock, check, take the money, save "pending".
    const payout = await this.prisma.$transaction(async (tx) => {
      const account = await this.lockAccount(tx, id);
      if (account.balance < amount) throw new UnprocessableEntityException('Insufficient funds');
      await tx.account.update({ where: { id }, data: { balance: account.balance - amount } });
      return tx.payout.create({ data: { accountId: id, amount } });
    });

    // 2. The slow call. No lock is held.
    try {
      await this.gateway(amount);
    } catch (error) {
      // 3a. The gateway said no. Give the money back.
      await this.prisma.$transaction([
        this.prisma.account.update({ where: { id }, data: { balance: { increment: amount } } }),
        this.prisma.payout.update({ where: { id: payout.id }, data: { status: 'failed' } }),
      ]);
      throw error;
    }

    // 3b. Success.
    return this.prisma.payout.update({ where: { id: payout.id }, data: { status: 'paid' } });
  }
```

Measured, with the same gateway of 200 ms:

```text
50 payouts, one account:  ok=50 failed=0 in 370 ms     (before: 10314 ms)
200 payouts, one account: ok=200 failed=0 in 549 ms
```

The lock is now held for a few milliseconds. The 200 ms of each payout run at
the same time, not one after the other.

The correctness is the same:

```text
two payouts of 80 from 100: ok=1 failed=1 [1x Insufficient funds]
   balance 20, payouts: [{ amount: 80, status: 'paid' }]
gateway declines:           ok=0 failed=1 [1x gateway declined]
   balance 100, payouts: [{ amount: 80, status: 'failed' }]
```

The money is taken **before** the gateway call. So a second payout cannot use
the same money while the first one is on its way.

> [!IMPORTANT]
> If the server stops between step 1 and step 3, the payout row stays
> `pending` and the money stays taken. That is the safe side. A job must find
> old `pending` rows and ask the gateway what happened. Send `payout.id` to
> the gateway as the
> [idempotency key](/learn/preventing-duplicate-payments/who-makes-the-key),
> so that a second call for the same payout does not pay two times.

## Do not wait without a limit

By default, a transaction waits for a lock for as long as it is necessary.
Set a limit.

**`lock_timeout`** stops the wait after a time. `SET LOCAL` applies only to
this transaction.

```ts
    await tx.$executeRaw`SET LOCAL lock_timeout = '300ms'`;
    const account = await this.lockAccount(tx, id);
```

```text
lock_timeout 300 ms, same row: 379 ms ERROR P2010
  Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`
```

**`NOWAIT`** does not wait at all. If the row is locked, the statement fails
at once.

```sql
SELECT balance FROM "Account" WHERE id = $1 FOR UPDATE NOWAIT;
```

```text
FOR UPDATE NOWAIT, same row: 75 ms ERROR P2010
  Raw query failed. Code: `55P03`. Message: `could not obtain lock on row in relation "Account"`
```

The two errors have the code `55P03`. Change it to `409 Conflict` or to
`503` with `Retry-After`, and let the client try again later.

### What if the process stops with the lock held?

The lock belongs to the database connection. Two cases, each one measured.

**The process dies.** The connection closes. PostgreSQL rolls back the
transaction and releases the lock.

```text
holder: has the lock, wrote balance 0, did not commit
1004 ms: holder killed
waiter got the lock after 1014 ms, balance 100
```

The write of the dead process is gone, and the next transaction got the lock
10 ms later.

**The process is alive but does nothing.** For example, it waits for a
service that does not answer. The connection is open, so the lock stays. For
this case PostgreSQL has a setting:

```sql
SET idle_in_transaction_session_timeout = '2s';
```

A transaction that is open and idle for longer than this is stopped by the
database (error `25P03`), and its lock is released. In the test, the
transaction that waited got the row at that moment, with the balance of $100.

> [!NOTE]
> This is true for a lock in one database. A lock that many servers share
> through a different system, for example Redis, has no connection that
> closes. It needs a different mechanism to become free again.

## Rules that keep it correct

1. **Lock in a transaction.** Out of a transaction, the statement is its own
   transaction. The lock is released when the statement ends, before your
   logic runs.
2. **Each read-then-write path must lock.** A plain `SELECT` does not wait
   for the lock.
3. **Keep the lock short.** No network calls with the lock held.
4. **Lock rows in one order.** Two transactions that lock two rows in
   opposite order make a
   [deadlock](/learn/the-data-layer/optimistic-locking). Sort the ids first.
5. **Limit the wait.** Use `lock_timeout` or `NOWAIT`, and give the client an
   answer that it can retry.

> [!NOTE]
> MongoDB has no `FOR UPDATE` statement. There, use the conditional write
> from [the first lesson](/learn/the-data-layer/the-lost-update) or the
> version check from the last lesson.

## When a row lock is a good choice

- **Many requests change the same row, and the logic must not run again.**
  With a version check, each failed attempt repeats the read and the logic.
  In the last lesson, on one busy row, the version check finished 5 of 20
  requests and the row lock finished 20 of 20.
- **Correctness is more important than speed.** A ledger, a transfer between
  two accounts, a seat in a cinema, the last item in stock.
- **The work in the lock is short.** A check and a write, a few milliseconds.

It is a bad choice when the transaction must wait for a different system, or
when it stays open for a long time.

## Takeaways

1. Pessimistic locking **prevents** the conflict. The first transaction locks
   the row, and the others wait.
2. `SELECT … FOR UPDATE` takes the lock. `COMMIT` or `ROLLBACK` releases it.
3. It needs no version column and no retry loop. That is its strength.
4. The lock is on one row. A plain `SELECT` does not wait for it.
5. The cost is a line. The length of the line is
   `requests × time in the lock`: 10,000 × 200 ms is 33 minutes.
6. Keep the lock short. Move the gateway call out of the transaction.

## What comes next

You now have the two tools.
[The next lesson](/learn/the-data-layer/optimistic-or-pessimistic) puts
optimistic and pessimistic locking in the same test, and shows how to select
one for each type of work.
