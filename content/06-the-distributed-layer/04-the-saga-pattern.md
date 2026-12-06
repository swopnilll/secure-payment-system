---
title: "The saga pattern: a chain of local commits"
lede: There is no coordinator and no lock across the databases. But a checkout must still create an order, charge a card, reserve stock and schedule a delivery. A saga does this with local transactions, one after the other. This lesson shows what a saga is, what it gives, and what it costs.
quiz:
  - q: What is a saga?
    options:
      - One large transaction that is open in all the databases
      - A sequence of local transactions. Each service commits its own work and then tells the next service
      - A faster version of two-phase commit
    answer: 1
    why: No transaction goes across the services. Each service commits alone, and an event or a command starts the next step.
  - q: In the test, when did the customer get the answer?
    options:
      - After 28 ms, when all four services were committed
      - After 2 ms, when only the order was committed
      - Only after the payment was confirmed
    answer: 1
    why: The order service committed and answered. The other three steps were done after that. Nobody waited for all the databases.
  - q: The payment service needed 400 ms for each charge. What did 20 customers see at checkout?
    options:
      - Each one waited for the payment
      - Each one got the answer 202 before any payment was done. All 20 orders were complete a little later
      - The orders failed with a timeout
    answer: 1
    why: A slow service delays its own step only. In two-phase commit, the same slow participant made a different customer wait 2,497 ms.
  - q: The inventory service is down when the event PaymentProcessed arrives. What happened in the test?
    options:
      - The payment was rolled back
      - The event stayed in the outbox. When the service came back, the relay sent it again and the saga completed
      - The event was lost
    answer: 1
    why: A technical failure is a delay. The event is stored in a database, so a retry repairs it. The steps must be idempotent for that.
  - q: The item has no stock, so the inventory service refuses the reservation. The payment is already committed. Why can a retry not repair this?
    options:
      - The relay is too slow
      - The answer of the business will not change. And no ROLLBACK can remove a commit in a different database
      - The payment database is locked
    answer: 1
    why: After 2 more tries the state was the same, 1 payment and 0 reservations. This needs a new operation that reverses the charge. That is compensation.
  - q: What is the main difference between two-phase commit and a saga?
    options:
      - Two-phase commit delays the commit so that it can roll back. A saga commits immediately and recovers with compensation
      - A saga uses more locks
      - Two-phase commit has no coordinator
    answer: 0
    why: That one difference explains the rest. Immediate commits give speed and availability. The price is that there is no automatic global rollback.
---

# The Saga Pattern: A Chain of Local Commits

[The last lesson](/learn/the-distributed-layer/the-cap-theorem) ended with
a decision. A system that blocks until all the databases agree does not
survive real networks. So we accepted **eventual consistency**.

That gives a new problem.

There is no global transaction. There is no coordinator that holds locks in
many databases. And each service controls only its own database. So how do
these services work together to complete one business operation: create the
order, charge the customer, reserve the stock, and schedule the delivery?

The **saga pattern** was designed for this problem.

## The question

To reject a solution is only half of the work of an architect. The harder
half is: what do you build?

> **The interviewer asks:** "I agree that two-phase commit has serious
> limits. So how do you design it? You have an order service, a payment
> service and an inventory service. Each one owns its database. Each one can
> commit only its own local transaction. And for the customer, the checkout
> must still feel like one operation."

No shared database. No distributed lock. No coordinator that stops all the
services while it waits.

> [!NOTE]
> Before you read on, take 30 seconds. If each service can commit only its
> own local transaction, how do you coordinate them so that the business
> operation is reliable? Make a sketch. It does not need to be perfect.

## One click, two worlds

The customer clicks *Checkout*. The click is the same as before. What
happens behind it is not.

![One click, two worlds](saga-1-two-worlds.svg)

**Before.** All the code is in one application with one database. You start
a transaction, create the order, charge the card, reserve the stock, and
commit. If a step fails before the commit, the database removes all the
writes. One database, one transaction, one source of truth.

**Now.** The same click, but the work is divided between services. The order
service owns one database, the payment service a second one, the inventory
service a third one. Each service can commit only its own transaction, and
no shared transaction connects them.

Think of this sequence:

1. The order service creates the order.
2. The payment service charges the customer.
3. The inventory service stops before it reserves the product.

The customer paid, and no stock is reserved. Each database is correct
internally. The business operation is not.

You saw this in
[the first lesson of this section](/learn/the-distributed-layer/breaking-the-monolith)
as a partial failure. So the real question is:

> How do you make many independent databases behave as one logical
> transaction, when you do not have one?

## What is a saga?

Start with the intuition. The formal definition can wait.

A saga is **not** one giant transaction across many databases. It is a
sequence of independent local transactions. Each service does its own work,
commits it immediately, and then tells the next service: "I am done. It is
your turn."

![What is a saga?](saga-2-chain.svg)

1. The **order service** creates the order, writes it to its own database,
   and commits. It does not wait. There is no distributed lock. After the
   commit, it publishes the event `OrderCreated`.
2. The **payment service** gets that event. It charges the card, commits to
   its own database, and publishes `PaymentProcessed`.
3. The **inventory service** gets that event. It reserves the items,
   commits, and publishes `InventoryReserved`.
4. The **shipping service** schedules the delivery and commits. The business
   operation is complete.

Nobody waited for all the databases to agree. Nobody held locks across the
system. Each service completed its own local transaction and the work moved
forward.

### One step, in code

Each step has the same form: one local transaction that does the work and
writes the event.

```ts
// The payment service gets the event OrderCreated.
async function onOrderCreated(orderId: string, amount: number) {
  const tx = await paymentDb.connect();
  try {
    await tx.query('BEGIN');
    const charge = await tx.query(
      'INSERT INTO payments (order_id, amount) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [orderId, amount],
    );
    if (charge.rowCount === 1) {                    // 0 = this order was charged before
      await tx.query(`INSERT INTO outbox (type, order_id) VALUES ('PaymentProcessed', $1)`, [orderId]);
    }
    await tx.query('COMMIT');                       // the charge and the event, together
  } catch (error) {
    await tx.query('ROLLBACK');
    throw error;
  } finally {
    tx.release();
  }
}
```

The `outbox` table is the same idea as the note in the last lesson. The
event is in the same local transaction as the work, so there cannot be a
charge with no event, or an event with no charge. A relay reads the outbox
and gives each event to the next service.

> [!NOTE]
> In these tests, each service has its own PostgreSQL database. The relay
> that moves the events is a loop in the test program. In production it is
> usually a message broker. How the services are connected is the subject of
> the next lesson.

### The chain, measured

One checkout. The times are from the click.

```text
   1 ms  order service     committed -> event OrderCreated
   2 ms  customer gets 202
now:    orders 1 | payments 0 | reservations 0 | shipments 0
  23 ms  payment service   committed -> event PaymentProcessed
  25 ms  inventory service committed -> event InventoryReserved
  28 ms  shipping service  committed -> event ShippingScheduled
later:  orders 1 | payments 1 | reservations 1 | shipments 1
```

Look at the line `now`. The customer has an answer, and the order exists.
The payment, the reservation and the shipment do not exist yet. A moment
later they all do. This is eventual consistency, in one checkout.

## A different way to think

![Two ways to think about a transaction](saga-3-two-philosophies.svg)

This is the largest change in thinking.

- Two-phase commit says: **do not commit until all are ready.**
- A saga says: **commit your work immediately, and coordinate with events or
  commands.**

Do you remember the slow participant in
[the lesson on two-phase commit](/learn/the-distributed-layer/two-phase-commit)?
One slow service made a different customer wait 2,497 ms, because the locks
were held during the full round trip.

Here is the same situation in a saga. The payment service needs 400 ms for
each charge, and 20 customers click *Checkout*.

```text
20 answers of 202. slowest answer: 156 ms
now:    orders 20 | payments 0 | reservations 0 | shipments 0
later:  orders 20 | payments 20 | reservations 20 | shipments 20   (after 1167 ms)
```

All 20 customers got an answer before any payment was done. The slow service
delayed its own step, and nothing else. A little later, all 20 orders were
complete.

## What you get, and what you give up

![What you get, and what you give up](saga-4-the-trade.svg)

**What you get:**

- No global lock.
- No coordinator that makes all the services wait.
- Higher availability.
- Services that stay independent. That is what you want from microservices.

But each decision in architecture has a price, and a saga has one too.

**What you give up:**

- **There is no automatic global rollback.** When a service commits, the
  change is real. No single `ROLLBACK` removes it.
- **A different way to handle failures.** Its name is **compensation**. A
  later lesson is about it.

For now, remember one sentence:

> A saga is a chain of local commits that together complete one business
> operation.

## The constraint

A saga sounds like the perfect solution: independent commits, no distributed
locks, no waiting, high availability. But you do not get these for free.

![The constraint](saga-5-constraint.svg)

**1. Each step commits on its own.** The order service writes its data and
commits immediately. The payment service does the same. Neither waits for
all the other services. That is why sagas scale: each service stays
independent.

**2. Events connect the steps.** Each completed step publishes an event, and
the next service reacts to it. The services do not share a transaction. They
share information.

**3. A commit is final.** You cannot push a global rollback button, as you
could with one database transaction. If something fails later, you need a
different recovery: not rollback, but compensation.

> [!IMPORTANT]
> Because each commit is final and each event can arrive more than one time,
> each step must be idempotent. In the test, each event was delivered two
> times, and the result was still 1 order, 1 payment, 1 reservation and
> 1 shipment. This is the `ON CONFLICT DO NOTHING` in the code above.

## Two kinds of failure

The constraint is easier to see when a step fails. Two failures look the
same at first, and they are very different.

![Two kinds of failure](saga-6-two-failures.svg)

### The inventory service is down

```text
orders 1 | payments 1 | reservations 0 | shipments 0
relay: PaymentProcessed for d_1: inventory service is down
events that wait in the payment outbox: 1
the service is back, the relay tries again
orders 1 | payments 1 | reservations 1 | shipments 1
```

This is the sequence from the start of the lesson: the customer paid, and
the inventory service stopped. In a saga, the event is not lost. It stays in
the outbox. When the service comes back, the relay sends the event again,
and the saga completes.

A technical failure is a **delay**. The saga goes forward later.

### The item has no stock

```text
orders 1 | payments 1 | reservations 0 | shipments 0
relay: PaymentProcessed for e_1: new row for relation "stock" violates check constraint "stock_free_check"
after 2 more tries: orders 1 | payments 1 | reservations 0 | shipments 0
```

This time the inventory service is healthy. It refuses, because there is no
stock. A retry gives the same answer each time.

So the saga cannot go forward. And it cannot go back with `ROLLBACK`,
because the payment is committed in a different database. The customer paid
for an item that the shop does not have.

The only way out is a new business operation that reverses the charge. You
do not pretend that the first step did not happen. You do a second operation
that safely reverses its effect. That is **compensation**, and it is
important enough for its own lesson.

## Takeaways

1. A **saga** is a sequence of local transactions. Each service commits its
   own work immediately and then tells the next service.
2. No transaction, lock or coordinator goes across the services. Events or
   commands connect the steps.
3. The customer can get an answer when only the first step is committed. The
   system is consistent a little later.
4. A slow service delays its own step only.
5. Put the event in the same local transaction as the work, and make each
   step idempotent.
6. A technical failure is a delay. A retry repairs it.
7. A business failure cannot be repaired with a retry or with `ROLLBACK`. It
   needs compensation.
8. Two-phase commit delays the commit so that it can roll back all of it. A
   saga commits immediately and recovers with compensation.

## What comes next

You know what a saga is. The next question is: how do you coordinate all
these services?

In this lesson, each service listened for the event of the service before
it. That is one way. There is a second way, and the two are fundamentally
different. They are named **choreography** and **orchestration**.
[The next lesson](/learn/the-distributed-layer/choreography-and-orchestration)
compares them.

Compensation has its own lesson, later in this section.
