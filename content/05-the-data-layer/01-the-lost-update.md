---
title: "The lost update: where did $50 go?"
lede: Two valid payments arrive at the same moment. Each one succeeds. The balance is $50 too low, and no error is raised.
quiz:
  - q: A balance is 100. Two requests each read it, add 50 in the application, and write the result. What is the balance?
    options:
      - "200"
      - "150"
      - The second request gets an error
    answer: 1
    why: Each request read 100 and wrote 150. The second write replaced the first one. No error is raised.
  - q: Why is "UPDATE accounts SET balance = balance + 50" safe for a plain deposit?
    options:
      - It is faster than two statements
      - The database reads, adds and writes as one step, so no request can get between
      - It runs in a transaction
    answer: 1
    why: The value does not leave the database. There is no gap between the read and the write.
  - q: You put the read and the write of version B in one transaction, with the default isolation level of PostgreSQL. Is the update still lost?
    options:
      - No. A transaction makes it safe
      - Yes. The two transactions can read 100 before one of them writes
      - The database refuses the second transaction
    answer: 1
    why: Read Committed does not stop two transactions that read the same value. In the test, two deposits of 50 gave 150.
  - q: In findOneAndUpdate, the filter has the stock check and the update has $inc. What does a null result mean?
    options:
      - The database had an error
      - No document passed the check, so nothing was changed. The item is sold out
      - The update was done, but the document was not returned
    answer: 1
    why: The check and the change are one step. If the check fails, there is no change, and the result is null.
  - q: When is a conditional write not enough?
    options:
      - When the rule needs more than one row, or a call to a different service, before the write
      - When there are more than 100 requests each second
      - When the database is MongoDB
    answer: 0
    why: One statement can check and change one row. A decision that needs more reads needs a lock or a version check.
---

# The Lost Update: Where Did $50 Go?

The [first section](/learn/preventing-duplicate-payments/the-problem) worked at
the API layer. An idempotency key makes sure that the same payment request is
not processed two times.

This section goes one layer down, into the database. Here the requests are
**different** and each one is **valid**. The problem is that they change the
same row at almost the same time.

## The problem

A store has an account. The balance is **$100**.

Customer A pays $50. At the same moment, customer B pays $50. The two payments
succeed. The balance must be **$200**.

In many real systems the balance is **$150**.

![Two payments of $50, and $50 is missing](lost-1-missing-50.svg)

No server crashed. The database did not fail. The network was good. Two valid
requests arrived at the same time, and that was enough.

> [!NOTE]
> Before you read on, think about it for a moment. Do not think about locks
> or about a specific database. How can you make sure that the balance is
> exactly $200?

## Two ways to add $50

There are two ways to write this. They look almost the same.

![Two ways to add $50](lost-2-two-versions.svg)

**Version A** is one statement:

```sql
UPDATE accounts SET balance = balance + 50 WHERE id = 'megastore';
```

The database reads the value, adds 50 and writes the result as one **atomic**
step. Atomic means that no other request can see or change the row in the
middle. Your code has no chance to get between the read and the write.

**Version B** has three steps:

```ts
const account = await findAccount(id);        // 1. read
const newBalance = account.balance + 50;      // 2. calculate in the application
await saveBalance(id, newBalance);            // 3. write
```

This is what most people write first. It reads well. The sum is correct. The
unit tests pass, because a test sends one request at a time.

But version B has a **gap** between step 1 and step 3. In that gap, a second
request can read the same row.

> [!IMPORTANT]
> Do not confuse the two. Version A is an **atomic update**. Version B is a
> **read-modify-write cycle**. They give the same result with one request.
> They give different results with two.

## Watch version B fail

Two requests run version B at the same time. Step through it.

```flow
{
  "title": "Two requests run version B",
  "actors": [
    { "id": "a", "label": "Request A", "icon": "server" },
    { "id": "db", "label": "Accounts", "icon": "database" },
    { "id": "b", "label": "Request B", "icon": "server" }
  ],
  "steps": [
    { "title": "Request A reads the balance.", "text": "It gets 100.", "from": "a", "to": "db", "label": "SELECT balance",
      "status": { "db": { "text": "balance 100", "tone": "info" }, "a": { "text": "read 100", "tone": "info" } } },
    { "title": "Request B reads the balance.", "text": "A has not written yet. B also gets 100. Nothing is wrong so far.", "from": "b", "to": "db", "label": "SELECT balance",
      "status": { "b": { "text": "read 100", "tone": "info" } } },
    { "title": "Request A calculates.", "text": "100 + 50 = 150. This happens in the application. The database does not know about it.", "focus": "a",
      "status": { "a": { "text": "will write 150", "tone": "warn" } } },
    { "title": "Request B calculates.", "text": "It still has the old value. 100 + 50 = 150.", "focus": "b",
      "status": { "b": { "text": "will write 150", "tone": "warn" } } },
    { "title": "Request A writes 150.", "text": "The balance is correct for this moment.", "from": "a", "to": "db", "label": "SET balance = 150",
      "status": { "db": { "text": "balance 150", "tone": "ok" }, "a": { "text": "done", "tone": "ok" } } },
    { "title": "Request B writes 150.", "text": "It replaces the write of A. The balance must be 200. It is 150. The database reports success.", "from": "b", "to": "db", "label": "SET balance = 150",
      "status": { "db": { "text": "balance 150, not 200", "tone": "bad" }, "b": { "text": "done", "tone": "ok" } } }
  ]
}
```

The same six steps in one picture:

![How $50 gets lost, step by step](lost-3-timeline.svg)

There are two different problems here, and it helps to name each one.

| | Name | What happens |
| --- | --- | --- |
| 1 | **The race window** | The two requests read the same value before one of them writes. |
| 2 | **The lost update** | One write replaces the other. No error, no exception. The money is only missing. |

The sum was not wrong. The **assumption** was wrong. The code assumed that the
row does not change between the read and the write.

## The same bug in NestJS with Prisma

The models for this lesson:

```prisma
model Account {
  id      String @id
  balance Int
}

model ProductStats {
  productId      String @id
  quantityPosted Int
  quantitySold   Int    @default(0)
}
```

Version B, as a service method. An ORM makes this very easy to write:

```ts
// src/accounts.service.ts
@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService) {}

  // NOT SAFE: read, calculate in the application, write.
  async depositReadThenWrite(id: string, amount: number) {
    const account = await this.prisma.account.findUniqueOrThrow({ where: { id } });
    const newBalance = account.balance + amount;
    await this.prisma.account.update({ where: { id }, data: { balance: newBalance } });
  }
}
```

`data: { balance: newBalance }` becomes `SET balance = 150`. It tells the
database the final value. It does not tell the database to add.

Version A in Prisma uses `increment`:

```ts
  // SAFE: the database does the read, the sum and the write.
  async deposit(id: string, amount: number) {
    await this.prisma.account.update({
      where: { id },
      data: { balance: { increment: amount } },
    });
  }
```

`increment` becomes `SET balance = balance + 50`.

A test sends the deposits at the same time with `Promise.allSettled`. This is
the real output, on PostgreSQL 18:

```text
read-then-write: 2 deposits of 50, ok=2, expected 200, balance 150
increment:       2 deposits of 50, ok=2, expected 200, balance 200

read-then-write: 100 deposits of 50, ok=100, expected 5100, balance 150
increment:       100 deposits of 50, ok=100, expected 5100, balance 5100
```

Look at the third line. One hundred deposits got a success answer. Only one of
them is in the balance. The exact number can change from run to run. It is
far below 5100.

### A transaction does not fix it

This is a common wrong idea: "put the read and the write in one transaction,
and it is safe".

```ts
  // STILL NOT SAFE.
  async depositInTransaction(id: string, amount: number) {
    await this.prisma.$transaction(async (tx) => {
      const account = await tx.account.findUniqueOrThrow({ where: { id } });
      await tx.account.update({ where: { id }, data: { balance: account.balance + amount } });
    });
  }
```

```text
in a transaction: 2 deposits of 50, ok=2, expected 200, balance 150
in a transaction: 100 deposits of 50, ok=100, expected 5100, balance 800
```

PostgreSQL uses the isolation level **Read Committed** by default. At this
level, two transactions can read 100 before one of them writes. A transaction
makes your writes all-or-nothing. It does not stop a second transaction that
reads the same row. The next lessons show what does.

## The same bug in Express with MongoDB

MongoDB has the same two versions. Here with Mongoose:

```js
// NOT SAFE: read, calculate in the application, write.
app.post('/unsafe/deposit', async (req, res) => {
  const account = await Account.findById(req.body.id);
  account.balance = account.balance + req.body.amount;
  await account.save();
  res.json({ ok: true });
});

// SAFE: $inc is done by the database, on the current value.
app.post('/deposit', async (req, res) => {
  await Account.updateOne({ _id: req.body.id }, { $inc: { balance: req.body.amount } });
  res.json({ ok: true });
});
```

`save()` sends `$set: { balance: 150 }`. That is version B. `$inc` is
version A. The real output:

```text
/unsafe/deposit: 2 deposits of 50 -> balance 150
/deposit:        2 deposits of 50 -> balance 200
```

> [!WARNING]
> The pattern "find a document, change a field in JavaScript, call `save()`"
> is a read-modify-write cycle. It is safe only if no other request can change
> the same document at the same time.

## Then why not always use one statement?

For a plain counter or a plain deposit, one statement is the correct answer.
Use it.

But real payment code must answer questions before it writes.

![Real payments must read before they write](lost-4-read-first.svg)

Each of these questions needs the current state. The moment you read the state
into the application, run a rule, and then write, the gap is open again. A
second request can arrive in the gap. A different service can change the row.
A scheduled job can change the row.

So the problem is not SQL, and it is not MongoDB. The problem is **the time
between the read and the write**.

## When the rule fits in the write: stock

Some rules are simple enough to go **into** the write. Then there is no gap.
Stock is the best example.

A food-ordering app has one stats record for each product. `quantityPosted` is
the number of items that the store put on sale. `quantitySold` is the number
that customers bought. The rule is: do not sell more than is left.

```text
remaining = quantityPosted - quantitySold
```

### The version that sells too much

```js
// NOT SAFE: the check is in the application.
app.post('/unsafe/reserve', async (req, res) => {
  const { productId, qty } = req.body;

  const stats = await ProductStats.findOne({ productId });           // read
  if (stats.quantityPosted - stats.quantitySold < qty) {             // check
    return res.status(409).json({ error: 'sold_out' });
  }
  stats.quantitySold += qty;                                         // modify
  await stats.save();                                                // write

  res.status(201).json({ reserved: qty });
});
```

This is check-then-act and read-modify-write in the same handler. Two requests
read "1 left". Each one passes the check. Each one writes.

### The version that does not

```js
// SAFE: the check is the filter. The change is $inc. One step.
app.post('/reserve', async (req, res) => {
  const { productId, qty } = req.body;

  const updated = await ProductStats.findOneAndUpdate(
    {
      productId,
      $expr: { $gte: [{ $subtract: ['$quantityPosted', '$quantitySold'] }, qty] },
    },
    { $inc: { quantitySold: qty } },
    { returnDocument: 'after' },
  );

  if (!updated) return res.status(409).json({ error: 'sold_out' });

  res.status(201).json({
    reserved: qty,
    remaining: updated.quantityPosted - updated.quantitySold,
  });
});
```

Read the call as one sentence: *find the stats for this product **where enough
items are left**, and add `qty` to the sold counter.*

- The **filter** is the check. `$expr` lets the filter compare two fields of
  the same document.
- The **update** is the change. `$inc` adds to the current value.
- MongoDB does the two as one atomic step on one document.
- If no document passes the filter, nothing is changed and the result is
  `null`. That is your "sold out" answer.

![Stock: put the check in the write](lost-5-check-in-the-write.svg)

The test sends 20 requests at the same time for a product with 5 items. The
real output, on MongoDB 7:

```text
/unsafe/reserve: 20 requests for 5 items -> 201: 19, 409: 1, quantitySold in the database: 5
/reserve:        20 requests for 5 items -> 201: 5, 409: 15, quantitySold in the database: 5
```

The unsafe version accepted 19 orders for 5 items. In other runs it accepted
16 and 18. Look at `quantitySold`: it says 5. The counter looks correct. This
is why a lost update is hard to find. The data does not show the problem. Only
the customers without food do.

> [!TIP]
> If the payment fails after the reservation, give the stock back with the
> same tool: `{ $inc: { quantitySold: -qty } }`. Do not read the counter and
> write a new value.

### The same idea in Prisma

For a rule on one column, `updateMany` with a condition does the job. It
returns the number of rows that it changed.

```ts
  // SAFE: "is there enough money?" is part of the write.
  async withdraw(id: string, amount: number) {
    const { count } = await this.prisma.account.updateMany({
      where: { id, balance: { gte: amount } },
      data: { balance: { decrement: amount } },
    });
    if (count === 0) throw new ConflictException('Insufficient funds');
  }
```

The stock rule compares two columns with a subtraction. Prisma has no filter
for that, so use one raw statement:

```ts
// src/stock.service.ts
  async reserve(productId: string, qty: number) {
    const changed = await this.prisma.$executeRaw`
      UPDATE "ProductStats"
         SET "quantitySold" = "quantitySold" + ${qty}
       WHERE "productId" = ${productId}
         AND "quantityPosted" - "quantitySold" >= ${qty}`;
    if (changed === 0) throw new ConflictException('Sold out');
  }
```

`$executeRaw` returns the number of changed rows. Zero means that the check
failed. The real output:

```text
withdraw read-then-write: 2 withdrawals of 80 from 100, ok=2, balance 20
withdraw conditional:     2 withdrawals of 80 from 100, ok=1, balance 20

reserve: 20 requests for 5 items, ok=5 { productId: 'bag-1', quantityPosted: 5, quantitySold: 5 }
```

The first line is the lost update with a check in front of it. The account had
$100. Two withdrawals of $80 succeeded. $160 left an account that had $100,
and the balance says 20.

### The limit of this tool

A conditional write is safe because the check and the change are **one
statement on one row**. It is not enough when:

- the decision needs more than one row or more than one table,
- the decision needs a call to a different service, for example a fraud check,
- the new value comes from a long calculation in the application.

For these, you need a lock or a version check. That is the subject of the next
lessons.

## Why this happens

In the first section you saw
[check, then act](/learn/preventing-duplicate-payments/race-conditions): check
if a payment exists, then process the payment.

Here the flow is read, modify, write. It looks different, but it is the same
pattern. The system reads some state, makes a decision, and then changes the
state.

![Many names, one cause](lost-6-same-cause.svg)

Race condition, lost update, double payment, double booking, negative stock,
TOCTOU (time of check to time of use): these are different symptoms of one
cause. The code assumed that nothing changes between the read and the write.
With more than one server, that is not a safe assumption.

So do not only ask "what is the state now?". Ask **"what can change before my
write is done?"**.

## Why it matters

If a social app loses one "like" from a counter, nobody will see it.

If a payment system loses $50, it is an incident. One collision is one missing
transaction. And with real traffic, a collision is not a rare event. In a
sale, thousands of payments write to the same store row in the same second.
The tests above lost 99 of 100 deposits on one laptop.

Money systems need stronger guarantees. The reason is not that the sum is
hard. The reason is that concurrency is hard.

## Takeaways

1. An atomic update (`balance = balance + 50`, `increment`, `$inc`) is safe
   **only** when there is no read before the write.
2. A read-modify-write cycle makes a race window between the read and the
   write. A transaction with the default isolation level does not close it.
3. The result is a **lost update**: no error, no alarm, and it costs more as
   traffic grows.
4. If the rule fits in one statement, put the check in the write: a `WHERE`
   condition in SQL, or the filter of `findOneAndUpdate` in MongoDB.

## What comes next

Many rules do not fit in one statement. Then the question is: how can
thousands of requests update the same row and lose nothing?

There are two approaches: **pessimistic locking** and **optimistic locking**.
The next lesson starts with
[optimistic locking](/learn/the-data-layer/optimistic-locking).
