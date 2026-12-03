---
title: "Optimistic locking: check the version at write time"
lede: Let every request read and work freely. Add a version number to the row, and let a write succeed only if the version did not change.
quiz:
  - q: What does the write of optimistic locking add to a normal UPDATE?
    options:
      - A lock on the row before the read
      - The condition that the version is still the one that was read, and an increment of the version
      - A second transaction
    answer: 1
    why: "UPDATE … WHERE id = … AND version = 5, with version = version + 1. That condition is the whole mechanism."
  - q: A versioned UPDATE reports that 0 rows changed. What does that mean?
    options:
      - The database has a problem
      - The row was deleted, always
      - A different request changed the row after your read. Nothing was overwritten
    answer: 2
    why: The version is not the one you read, so the condition did not match. This is the conflict signal, not a bug.
  - q: After a conflict, what must the retry do?
    options:
      - Send the same UPDATE again with the old values
      - Read the row again and run the business logic again on the new values
      - Write without the version condition
    answer: 1
    why: The old values are stale. In the test, the second withdrawal read the new balance of 20 and was correctly refused.
  - q: One method updates the balance with an atomic increment but does not change the version. Why is that a problem?
    options:
      - It is not a problem, because the increment is atomic
      - A request that read the row before the increment still sees its version in the row, so its write succeeds and removes the increment
      - The database refuses updates without a version
    answer: 1
    why: The version is the only signal that the row changed. Each writer must add 1 to it.
  - q: In the measurements, when did the row lock do better than the version check?
    options:
      - When 50 requests changed 50 different rows
      - When 20 requests changed the same row and each one had 100 ms of work
      - Never
    answer: 1
    why: On one hot row, most optimistic attempts fail and repeat their work. The lock is slow, but each request is done. With rare conflicts, the version check was about four times faster.
---

# Optimistic Locking: Check the Version at Write Time

In [the last lesson](/learn/the-data-layer/the-lost-update), two requests read
the same balance. Each one calculated a new value. One write replaced the
other, and $50 was gone.

A conditional write fixed the cases where the rule fits in one statement. Now
the harder case: the application **must** read first, run its logic, and then
write. How do you stop the lost update without a lock on the row?

## The idea

Do not stop other requests from reading or writing. Let each one work freely.
Check for a conflict **only at the moment of the write**.

![Optimistic locking: check at write time](opt-1-idea.svg)

It is called *optimistic* because it expects that conflicts are rare. When a
conflict does happen, the write is refused, and the request reads again and
tries again.

The reasoning, in short:

1. The problem is a read-modify-write cycle.
2. The default isolation level (Read Committed) does not stop it. A plain
   transaction is not enough.
3. There are two tools: **pessimistic locking** (lock the row first) and
   **optimistic locking** (a version check).
4. For payment traffic, where most requests change different rows, optimistic
   locking is often the better choice. It holds no lock while the application
   works, so there is no queue and no deadlock on the row.

## The three steps

![Read, calculate, write with a condition](opt-2-three-steps.svg)

**Step 1: read.** Read the balance **and** the version.

```sql
SELECT balance, version FROM accounts WHERE id = 'megastore';
-- balance 100, version 5
```

The version is a marker of the row as you saw it.

**Step 2: logic.** This is your business code: a payment, a refund, a stock
change. It runs in the application. Here it is only `100 + 50 = 150`.

**Step 3: write, with a condition.**

```sql
UPDATE accounts
   SET balance = 150, version = version + 1
 WHERE id = 'megastore' AND version = 5;
```

The statement says: *update this row only if the version is still 5*. In other
words: only if nobody changed it after my read.

- If the version is still 5, **one row** changes. The balance is 150 and the
  version is 6.
- If a different request wrote first, the version is 6. The condition does not
  match. **Zero rows** change. Nothing is overwritten.

Zero rows is not a bug. It is the signal that your copy is old.

> [!IMPORTANT]
> Optimistic locking is a normal `UPDATE` with one more condition, and a
> counter that each write increases.

## Two requests collide

Request A deposits $50. Request B deposits $30. They start at the same moment.
The correct result is $180.

```flow
{
  "title": "Two deposits with a version check",
  "actors": [
    { "id": "a", "label": "Request A (+$50)", "icon": "server" },
    { "id": "db", "label": "Accounts", "icon": "database" },
    { "id": "b", "label": "Request B (+$30)", "icon": "server" }
  ],
  "steps": [
    { "title": "Request A reads the row.", "text": "It gets the balance and the version.", "from": "a", "to": "db", "label": "SELECT balance, version",
      "status": { "db": { "text": "$100, version 5", "tone": "info" }, "a": { "text": "has $100, v5", "tone": "info" } } },
    { "title": "Request B reads the row.", "text": "The same balance, the same version. Each request thinks that it has the latest data.", "from": "b", "to": "db", "label": "SELECT balance, version",
      "status": { "b": { "text": "has $100, v5", "tone": "info" } } },
    { "title": "Request A writes first.", "text": "The version is still 5. One row changes. The database adds 1 to the version.", "from": "a", "to": "db", "label": "SET 150 WHERE version = 5",
      "status": { "db": { "text": "$150, version 6", "tone": "ok" }, "a": { "text": "done", "tone": "ok" } } },
    { "title": "Request B writes with its old copy.", "text": "The row is at version 6. The condition version = 5 does not match. Zero rows change. The $150 of A is kept.", "from": "b", "to": "db", "label": "SET 130 WHERE version = 5",
      "status": { "b": { "text": "0 rows: conflict", "tone": "bad" } } },
    { "title": "Request B reads again.", "text": "Now it gets the new balance and the new version.", "from": "b", "to": "db", "label": "SELECT balance, version",
      "status": { "b": { "text": "has $150, v6", "tone": "warn" } } },
    { "title": "Request B writes again.", "text": "150 + 30 = 180. The version matches. One row changes.", "from": "b", "to": "db", "label": "SET 180 WHERE version = 6",
      "status": { "db": { "text": "$180, version 7", "tone": "ok" }, "b": { "text": "done", "tone": "ok" } } }
  ]
}
```

![The version check stops the lost update](opt-3-timeline.svg)

Without the version check, step 4 writes 130 and the $50 of A is lost. With
it, the database finds the conflict and stops the write.

## Set it up in NestJS with Prisma

### 1. Add the version column

```prisma
// prisma/schema.prisma
model Account {
  id      String @id
  balance Int
  version Int    @default(0)
}
```

Make the migration:

```bash
npx prisma migrate dev --name add-account-version
```

For a table that exists, the migration is one line. Rows that exist get
version 0.

```sql
ALTER TABLE "Account" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
```

### 2. One method does the read, the logic and the write

Put the three steps and the retry in **one** private method. Each public
method gives it only the business rule.

```ts
// src/accounts.service.ts
import { ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { backoffWithJitter } from './backoff';
import { PrismaService } from './prisma.service';

const MAX_ATTEMPTS = 5;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Reads the account, lets `decide` calculate the new balance,
   *  and writes it only if the version is the same. */
  private async changeBalance(id: string, decide: (balance: number) => number | Promise<number>) {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      // 1. Read the balance AND the version.
      const account = await this.prisma.account.findUniqueOrThrow({ where: { id } });

      // 2. Business logic, in the application. No lock is held.
      const newBalance = await decide(account.balance);

      // 3. Write, only if nobody changed the row after the read.
      const { count } = await this.prisma.account.updateMany({
        where: { id, version: account.version },
        data: { balance: newBalance, version: { increment: 1 } },
      });
      if (count === 1) return { balance: newBalance, version: account.version + 1 };

      // count === 0: the version changed. Wait a moment, then read again.
      await sleep(backoffWithJitter(attempt, { baseMs: 10, maxMs: 200 }));
    }
    throw new ConflictException('The account is busy. Try again.');
  }

  deposit(id: string, amount: number) {
    return this.changeBalance(id, (balance) => balance + amount);
  }

  withdraw(id: string, amount: number) {
    return this.changeBalance(id, (balance) => {
      if (balance < amount) throw new UnprocessableEntityException('Insufficient funds');
      return balance - amount;
    });
  }
}
```

What to see in this code:

- **`updateMany`, not `update`.** `updateMany` accepts a condition on a column
  that is not unique, and it returns `{ count }`. `count` is your answer:
  1 is success, 0 is a conflict.
- **`version: { increment: 1 }`.** The database adds 1. The application does
  not calculate the new version.
- **The loop starts with the read.** A retry does not send the old values
  again. It reads the row again and runs `decide` again on the new balance.
- **`backoffWithJitter`** is the function from
  [the lesson on jitter](/learn/preventing-duplicate-payments/when-everyone-retries-at-once).
  Without the random wait, the requests that lost will all try again at the
  same instant and collide again.
- **The loop has an end.** After 5 attempts the caller gets `409 Conflict`.

`PrismaService` is the same file as in the jitter lesson.

### 3. The controller and the module

```ts
// src/accounts.controller.ts
import { Body, Controller, Param, Post } from '@nestjs/common';
import { AccountsService } from './accounts.service';

@Controller('accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Post(':id/deposits')
  deposit(@Param('id') id: string, @Body() body: { amount: number }) {
    return this.accounts.deposit(id, body.amount);
  }

  @Post(':id/withdrawals')
  withdraw(@Param('id') id: string, @Body() body: { amount: number }) {
    return this.accounts.withdraw(id, body.amount);
  }
}
```

```ts
// src/accounts.module.ts
import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { PrismaService } from './prisma.service';

@Module({
  controllers: [AccountsController],
  providers: [PrismaService, AccountsService],
})
export class AccountsModule {}
```

NestJS changes `ConflictException` to `409` and
`UnprocessableEntityException` to `422`. No more code is necessary.

### 4. Run it

The test calls the service methods at the same time with
`Promise.allSettled`. The account starts at $100, version 5. This is the real
output, on PostgreSQL 18:

```text
two deposits (50, 30):  ok=2 failed=0 { id: 'megastore', balance: 180, version: 7 } attempts 3
two withdrawals of 80:  ok=1 failed=1 (Insufficient funds) { id: 'megastore', balance: 20, version: 6 } attempts 3
```

Line 1 is the timeline above: two deposits, three attempts, $180, version 7.

Line 2 is more interesting. In the last lesson, two withdrawals of $80 from
$100 succeeded. Here the second one lost the version check, read again, found
a balance of 20, and was refused by the business rule. This is why the retry
must run the logic again.

## Rules that keep it correct

1. **Each writer must use the version.** This includes the simple ones. If a
   method does `balance: { increment: 50 }` and does not touch the version, a
   request that read before it still finds "its" version in the row. Its write
   succeeds and removes the $50. An atomic update must also do
   `version: { increment: 1 }`.
2. **Compare the version, not the balance.** A balance can go from 100 to 150
   and back to 100. The row changed two times, but the balance looks the same.
   A version only goes up.
3. **A retry repeats the read and the logic.** Never only the write.
4. **Keep side effects out of the loop.** If `decide` calls the payment
   gateway, a retry calls it again. Call the gateway outside the loop, or with
   an idempotency key.
5. **Limit the attempts.** Wait with backoff and jitter between them. Then
   return an error.

> [!NOTE]
> In MongoDB the mechanism is the same: put the version in the filter and add
> 1 with `$inc`, for example
> `updateOne({ _id, version: 5 }, { $set: { balance: 150 }, $inc: { version: 1 } })`.
> `modifiedCount` of 0 is the conflict.

## Why not lock the row?

The other tool is **pessimistic locking**: lock the row before you read it.
Other requests that want the same row wait until you are done.

```ts
  // Pessimistic: lock the row, do the logic, write.
  async depositWithRowLock(id: string, amount: number) {
    await this.prisma.$transaction(async (tx) => {
      const [account] = await tx.$queryRaw<{ balance: number }[]>`
        SELECT balance FROM "Account" WHERE id = ${id} FOR UPDATE`;
      const newBalance = account.balance + amount;   // the business logic runs here, with the lock held
      await tx.account.update({ where: { id }, data: { balance: newBalance } });
    });
  }
```

`FOR UPDATE` takes the lock. The lock stays until the transaction ends. It is
correct: no update is lost. But it has three costs.

### Cost 1: a queue

Only one request at a time can have the row. The others wait in a line. If the
work in the lock is 100 ms, the fifth request waits 400 ms before it starts.

![A row lock makes a queue](opt-4-row-lock-queue.svg)

**Example: a sale at one store.** Twenty payments for the same store arrive in
one second. Each payment does 100 ms of work with the lock held. Measured:

```text
row lock, 20 on the same row, 100 ms logic: ok=20 failed=0 in 2137 ms
```

Each request is done, but the last one waited about two seconds.

### Cost 2: connections, also when there is no conflict

A lock lives in a transaction. An open transaction keeps one connection from
the pool for the full time of the business logic. With a version check, a
request uses a connection only for two short queries.

**Example: a normal day.** Fifty payments for fifty **different** stores. No
two requests want the same row. The pool has 10 connections. Measured:

```text
optimistic, 50 different rows, 100 ms logic: ok=50 failed=0 in 135 ms
row lock,   50 different rows, 100 ms logic: ok=50 failed=0 in 574 ms
```

No lock waited for a different lock here. The row-lock version is four times
slower only because each request kept a connection while it worked.

**Example: a slow dependency.** The business logic calls a fraud service. One
day that service takes 10 seconds. With a row lock, each request for that
store waits 10 seconds behind the first one, and each one keeps a connection.
Soon the pool is empty, and requests for other stores fail too.

> [!NOTE]
> In PostgreSQL, a plain `SELECT` is not blocked by a row lock. It reads the
> last committed value. A row lock blocks other writers and other
> `SELECT … FOR UPDATE` statements.

### Cost 3: deadlocks

A transfer locks two rows. Transfer 1 moves money from store-0 to store-1.
Transfer 2 moves money from store-1 to store-0, at the same moment.

![Two locks in opposite order: a deadlock](opt-5-deadlock.svg)

Each transfer holds one lock and waits for the other one. Measured, with two
transfers in opposite order:

```text
two transfers in opposite order: ok=1 failed=1
Raw query failed. Code: `40P01`. Message: `deadlock detected`
```

PostgreSQL finds the cycle after about one second and stops one transaction.
Your code must run it again. So the lock did not remove the retry. It only
moved it.

## The trade-off, with numbers

Optimistic locking is not free.

![When the version check wins, and when it does not](opt-6-trade-offs.svg)

The cost shows when many requests want **the same row**. Then most attempts
fail, and each failed attempt repeats the read and the logic.

```text
10 deposits of 50, same row:  ok=10 failed=0  in 108 ms  attempts 21
100 deposits of 50, same row: ok=73 failed=27 (The account is busy. Try again.) in 485 ms  attempts 430
```

Ten deposits needed 21 attempts. One hundred deposits needed 430 attempts, and
27 of them had no success after 5 attempts. Look at the balance for the second
line: it was $3,750, which is 100 + 73 × 50. The 27 that failed got an error.
No money was lost. This is the big difference from the last lesson.

With 100 ms of logic in each request, the hot row is worse:

```text
optimistic, 20 on the same row, 100 ms logic: ok=5 failed=15 (The account is busy. Try again.) in 951 ms  attempts 90
row lock,   20 on the same row, 100 ms logic: ok=20 failed=0 in 2137 ms
```

Here the row lock is the better tool. It is slow, but each request is done.

So the choice depends on the traffic:

| Traffic | Better tool | Why |
| --- | --- | --- |
| Most requests change different rows | Version check | No waiting, no held connection. Most writes succeed at the first attempt. |
| Many requests change one row, short logic | Version check, with enough attempts | Some retries. Each one is cheap. |
| Many requests change one row, long logic | Row lock | Failed attempts cost too much work. A queue is cheaper. |

Most payment traffic is the first row of this table. Different customers pay
different stores. That is why the version check is so common.

## Takeaways

1. Optimistic locking uses a **version number** to find writes that happened
   at the same time.
2. A write succeeds only if the version is still the one that you read. The
   write adds 1 to the version.
3. Zero changed rows is not a bug. It is the mechanism. Read again, run the
   logic again, write again.
4. No lock is held while the application works. So there is no queue, no held
   connection and no deadlock on the row.
5. The price is a retry loop, and wasted work when many requests want the
   same row.

## What comes next

The other tool locks the data first, so a conflict cannot happen. That is
**pessimistic locking**.
[The next lesson](/learn/the-data-layer/pessimistic-locking) shows how it
works, what it costs, and how to keep the lock short.
