---
title: "Breaking the monolith: where is the transaction?"
lede: Until now, all the data was in one database, and one transaction kept it consistent. Then the application became services, each with its own database. The transaction did not come with them.
quiz:
  - q: In the monolith, the payment fails after the order row is inserted. What happens to the order row?
    options:
      - It stays, and a job must delete it
      - The transaction rolls back, and the order row is gone too
      - It stays with the status "failed"
    answer: 1
    why: The two inserts are in one transaction. One failure removes all the writes. In the test, the order of $900 left no row in any table.
  - q: The order service has its own database and the payment service has its own database. Why can one ROLLBACK not undo the two writes?
    options:
      - ROLLBACK is too slow for two databases
      - A transaction belongs to one connection to one database. Each service commits alone, and a commit is final
      - The two services use different programming languages
    answer: 1
    why: There are two commits with a network call between them. Commit 1 cannot wait for commit 2, and commit 2 cannot undo commit 1.
  - q: The order service creates the order. Then the call to the payment service has a timeout, so the order service cancels the order. What did the test show?
    options:
      - The payment was cancelled too, because the caller stopped waiting
      - The order was cancelled, and 400 ms later the customer was charged
      - The database returned an error
    answer: 1
    why: A timeout tells you only that no answer arrived. It does not tell you that the work did not happen. The payment service continued and committed.
  - q: Can you fix the problem if you charge first and create the order after that?
    options:
      - Yes. Then no order exists without a payment
      - No. Then a failure leaves a customer who paid and has no order
      - Yes, if the two calls are fast
    answer: 1
    why: No order of the two steps is safe. The order of the steps only selects which wrong state you get.
  - q: What is a partial failure?
    options:
      - One part of an operation is done and a different part is not, and the system must find and repair that
      - A query that returns only some of the rows
      - A failure that happens only in tests
    answer: 0
    why: In one database, the transaction hides partial failures from you. Between services, they are a normal state that the design must handle.
---

# Breaking the Monolith: Where Is the Transaction?

All the lessons before this one had the same assumption: **the data is in one
database**.

That made life simple. A local transaction and its ACID guarantees kept the
data consistent. [The lost update](/learn/the-data-layer/the-lost-update),
the version check, the row lock and the balance shards were all problems
*inside* one database.

Now the application grows. The monolith is divided into services. Orders are
in one database, payments in a second one, and stock in a third one.

The transaction that you used for years is gone.

> **The interviewer asks:** "Your team moved from a monolith to
> microservices. The order service has its own database. The payment service
> has its own database. A customer clicks *Buy*. An order must be created
> and the customer must be charged. How do you make sure that the two
> databases stay consistent?"

Before any solution, look at what changed.

![Breaking the monolith](mono-1-yesterday-today.svg)

## Yesterday: one transaction protected all of it

The monolith has an order module, a payment module and an inventory module.
They all use the same database. More important: they all use the same
**transaction**.

```ts
// The monolith: one database, one transaction.
async function buy(orderId: string, customer: string, amount: number) {
  const tx = await shop.connect();
  try {
    await tx.query('BEGIN');
    await tx.query('INSERT INTO orders (id, customer, amount) VALUES ($1, $2, $3)', [orderId, customer, amount]);
    await tx.query('INSERT INTO payments (order_id, amount) VALUES ($1, $2)', [orderId, amount]);
    await tx.query('COMMIT');
  } catch (error) {
    await tx.query('ROLLBACK');     // the order row is removed too
    throw error;
  } finally {
    tx.release();
  }
}
```

![One transaction: all the writes, or none of them](mono-2-one-transaction.svg)

- If the payment fails, all of it rolls back.
- If the stock cannot be reserved, all of it rolls back.
- If the order cannot be created, all of it rolls back.

In the test, the payment table refuses an amount larger than $500. This is
the real output, on PostgreSQL 18:

```text
order of $80:   ok
order of $900:  failed: new row for relation "payments" violates check constraint
orders: 1, payments: 1
```

The order of $900 inserted its order row, and then the payment failed. At the
end there is one order and one payment: only the order of $80. The other
order row is gone.

You wrote no code to remove it. The database did that.

## Today: two services, two databases

Now there is an order service with an order database, and a payment service
with a payment database. Tomorrow there will be more: inventory, shipping,
notifications, fraud detection. Each one has its own database.

```ts
// The order service. It can write only to the order database.
const orderService = {
  create: (id: string, customer: string, amount: number) =>
    orderDb.query('INSERT INTO orders (id, customer, amount) VALUES ($1, $2, $3)', [id, customer, amount]),
  cancel: (id: string) =>
    orderDb.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [id]),
};

// The payment service. It can write only to the payment database.
const paymentService = {
  charge: (orderId: string, amount: number) =>
    paymentDb.query('INSERT INTO payments (order_id, amount) VALUES ($1, $2)', [orderId, amount]),
};

// "Buy" is now two calls.
async function buy(orderId: string, customer: string, amount: number) {
  await orderService.create(orderId, customer, amount);   // commit 1, in the order database
  await paymentService.charge(orderId, amount);           // commit 2, in the payment database
}
```

Where is `BEGIN`? Where is `ROLLBACK`?

A transaction belongs to one connection to one database. Each service has its
own connection to its own database, so each write is its own transaction. It
commits alone, and a commit is final.

Can one transaction use the two databases? The test tried it:

```text
ERROR: cross-database references are not implemented: "payments_db.public.payments"
```

And in production the two databases are on different machines, or are
different products. No `BEGIN` goes across them.

## Two commits, and a gap between them

![Two commits, and a gap between them](mono-3-the-gap.svg)

Between commit 1 and commit 2 there is a network call. No transaction is
open across that call.

- Commit 1 cannot wait to see if commit 2 succeeds.
- Commit 2 cannot undo commit 1.

In one database, a failure between two writes means `ROLLBACK`. Here, a
failure between the two commits means two databases that do not agree.

This is a **partial failure**: one part of the operation is done, and a
different part is not.

## Four ways that it goes wrong

Each of these was run against two PostgreSQL databases. The last line of each
block is what was in the databases at the end.

![Four ways that two databases stop agreeing](mono-4-four-endings.svg)

### 1. The order is created, then the payment is refused

```text
charge failed: over the limit
order DB: order created  |  payment DB: no charge
```

There is an order that nobody paid for. If the order also reserved stock, the
stock stays reserved, possibly for all time.

"Then cancel the order in the `catch` block." That is a third write, in a
third transaction. It can fail too. And see case 4.

### 2. The payment is first, then the order fails

Change the order of the two steps. Charge first, then create the order.

```text
create order failed: duplicate key value violates unique constraint
order DB: no order  |  payment DB: charged 1 time
```

Now there is a customer who paid for an order that does not exist. This is
the worse one. It needs a refund, and a customer who is not happy.

> [!IMPORTANT]
> No order of the two steps is safe. The order of the steps only selects
> which wrong state you get.

### 3. The payment is slow, and the caller stops waiting

The order service waits 150 ms for the payment service. That day the payment
service needs 400 ms. So the order service gets a timeout and cancels the
order.

```text
charge: timeout after 150 ms -> cancel the order
at once:       order DB: order cancelled  |  payment DB: no charge
400 ms later:  order DB: order cancelled  |  payment DB: charged 1 time
```

The order is cancelled, **and** the customer is charged.

A timeout tells you only that no answer arrived. It does not tell you that
the work did not happen. The payment service did not know that the caller
stopped waiting. It continued, and it committed.

You saw the same problem with the payment gateway in
[the lesson on a server that crashes during a payment](/learn/preventing-duplicate-payments/when-the-server-crashes-mid-payment).
Between services, it is there on each call.

### 4. The process stops between the two commits

The order service commits the order. Then its process is killed: a deploy, a
crash, no memory left.

```text
child: order committed | child ended with signal SIGKILL
order DB: order created  |  payment DB: no charge
```

The state is the same as in case 1, with one difference. There was no error
to catch, and no `catch` block ran. No code is running that knows about this
order.

### What is the same in all four

The two databases were healthy. Each one did exactly what it was told. The
problem is not in a database. It is **between** them.

## What you get, and what you lose

The services are not a mistake. They give you things that the monolith does
not.

![What you get, what you lose, and what comes next](mono-5-the-trade.svg)

- Each team deploys its own service, when it wants.
- Each service scales alone.
- Each team owns its data and its decisions.
- A failure in one service does not stop all the others.

But this architecture also removes, with no warning, the thing that you
depended on: the one database transaction.

So these are the questions for the full section:

- The order service commits and the payment service fails. Who puts the
  system back into a consistent state?
- Who makes sure that no customer is charged for an order that does not
  exist?
- Who makes sure that stock is not reserved for all time?

> One database: the transaction is a tool that you have.
> Many databases: consistency is a thing that you must design.

## Think first

Imagine that you are in a system design interview, and you got the question
at the top of this lesson.

> [!NOTE]
> Before you read on, take 30 seconds. How do you keep the order database and
> the payment database consistent, with no shared transaction? Do not think
> about what you read before. Think about what you would build, and draw it.

## Takeaways

1. In a monolith with one database, one transaction protects the full
   business operation. A failure removes all the writes.
2. With one database for each service, each write is its own transaction. A
   commit in one database cannot wait for a different database, and cannot
   be undone by it.
3. Between the two commits there is a gap: a network call with no
   transaction open across it.
4. In the gap, the payment can be refused, the answer can fail to arrive, or
   the process can stop. The result is a **partial failure**.
5. A timeout does not mean that the work did not happen.
6. No order of the steps is safe. Each order gives a different wrong state.
7. Services give independent deploys, scale and ownership. The price is that
   you must design consistency. The database does not give it to you.

## What comes next

Most engineers have the same first answer to the interview question: "Use a
**two-phase commit**."

One coordinator asks all the databases if they can commit, and then tells
all of them to commit together. It sounds correct, and on paper it is
correct.

But production systems do not run on paper. They run on networks that lose
messages, services that are slow, and machines that stop.
[The next lesson](/learn/the-distributed-layer/two-phase-commit) looks at
two-phase commit: how it works, and why it fails there.
