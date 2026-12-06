---
title: "Two-phase commit: the promise, and where it stops"
lede: A coordinator asks each database to vote, and then tells all of them to commit together. On paper it is all-or-nothing across databases. Then the coordinator stops at the wrong moment, and nothing can continue.
quiz:
  - q: What does a participant do in phase 1 (prepare)?
    options:
      - It commits its changes
      - It does its checks and its writes, keeps its locks, and votes YES or NO. Nothing is committed
      - It only tells the coordinator that it is online
    answer: 1
    why: A YES vote is a promise. After it, the participant must be able to commit, and it keeps the locks until the decision arrives.
  - q: One participant votes NO. What does the coordinator do?
    options:
      - It commits the participants that voted YES
      - It sends ABORT to all the participants
      - It asks again until the answer is YES
    answer: 1
    why: All commit, or nobody commits. In the test, the order of $900 left no new order and no new payment.
  - q: The two databases voted YES. The coordinator stops before it sends COMMIT. Why can a participant not decide alone?
    options:
      - It has no permission to write
      - It does not know the decision. To commit or to roll back alone can make the two databases different
      - Its transaction is already lost
    answer: 1
    why: Only the coordinator knew the decision. So the safe thing for the participant is to wait, with its locks held. That is why 2PC is a blocking protocol.
  - q: In the test, the coordinator was killed after the votes. What happened to the locks of the prepared transactions when the database server was restarted?
    options:
      - They were released, as for a normal transaction
      - They were still held. A prepared transaction is saved to disk
      - The database rolled back the transaction
    answer: 1
    why: A normal transaction ends when its connection closes. A prepared transaction does not. It stays until someone sends COMMIT PREPARED or ROLLBACK PREPARED.
  - q: One prepared transaction held the row of one product. 20 other customers ordered the same product, and each waited 1 second at most. How many orders were done?
    options:
      - 20 of 20
      - 10 of 20
      - 0 of 20
    answer: 2
    why: This is the blocking radius. The stuck transaction blocks each request that needs the same rows. Orders for a different product were done, 20 of 20.
  - q: Why is "we use two-phase commit" a weak answer for a payment system that runs in the cloud?
    options:
      - It does not keep the data consistent
      - It keeps the data consistent, but it stops when one machine or one network link fails. It trades availability for consistency
      - It is too difficult to write
    answer: 1
    why: A beginner optimizes for correctness. An architect optimizes for correctness under failure.
---

# Two-Phase Commit: The Promise, and Where It Stops

[The last lesson](/learn/the-distributed-layer/breaking-the-monolith) divided
the monolith into services. That gave independent deploys, scale and
ownership. It also removed the one transaction that protected the full
operation.

Before any technology, look at the business problem one more time.

## The missing piece

A customer clicks *Checkout*. The order database must save the new order.
The payment database must charge the card.

![The missing piece between two databases](tpc-1-missing-piece.svg)

They are two independent systems. They share no memory, no transaction and
no database. But the business has one simple expectation: **both, or none**.

- If the order exists, the payment must exist.
- If the payment fails, the order must not exist.

So what belongs between the two databases?

Ask ten engineers, and most of them give the same answer: "A local
transaction gives us all-or-nothing in one database. So make the same thing
for many databases. Use a **distributed transaction**." The usual protocol
for that is **two-phase commit** (2PC). You also see the name **XA
transaction**.

It sounds like the perfect answer. Look at what it promises.

## How two-phase commit works

2PC adds one new part to the architecture: the **coordinator**. Think of a
referee. It has no data. Its job is that each participant gets the same
final decision.

![How two-phase commit works](tpc-2-how-it-works.svg)

### Phase 1: prepare (the vote)

The coordinator sends each participant one question: **"Can you commit?"**
Not "commit now". Only "are you ready?"

Each participant does all its checks and all its writes. Does the order
exist? Is there stock? Can the payment be done? Then it **keeps the locks**
on the rows that it changed, and answers:

- **YES**: I am ready, and I promise that I can commit.
- **NO**: I cannot.

Nothing is committed in this phase. The participants only vote.

### Phase 2: commit (the decision)

The coordinator waits until each participant answered.

- **All voted YES.** The coordinator sends `COMMIT` to all. Each participant
  makes its changes permanent and releases its locks.
- **One voted NO**, or did not answer. The coordinator sends `ABORT` to all.
  Each participant rolls back and releases its locks.

> All commit, or nobody commits.

One detail is important for the rest of this lesson. A participant keeps its
locks from its vote until the decision arrives.

## Two-phase commit in PostgreSQL

PostgreSQL has the two phases as SQL statements:

| Statement | Phase | What it does |
| --- | --- | --- |
| `PREPARE TRANSACTION 'name'` | 1 | Saves the transaction to disk, keeps its locks, and frees the connection. This is the YES vote |
| `COMMIT PREPARED 'name'` | 2 | Makes the prepared transaction permanent |
| `ROLLBACK PREPARED 'name'` | 2 | Removes the prepared transaction |

> [!NOTE]
> These statements are off by default. The setting
> `max_prepared_transactions` is `0`, and you must change it before the
> first `PREPARE TRANSACTION` works. The default tells you something about
> how the database sees this feature.

The coordinator is application code:

```ts
async function twoPhaseCommit(orderId: string, product: string, amount: number) {
  const order = await orderDb.connect();
  const payment = await paymentDb.connect();
  const votes = { order: false, payment: false };
  try {
    // Phase 1: each participant does its work, keeps its locks, and votes.
    await order.query('BEGIN');
    await payment.query('BEGIN');
    try {
      await order.query('INSERT INTO orders (id, product, amount) VALUES ($1, $2, $3)', [orderId, product, amount]);
      await order.query('UPDATE stock SET qty = qty - 1 WHERE product = $1', [product]);
      await order.query(`PREPARE TRANSACTION '${orderId}_order'`);
      votes.order = true;                                     // YES
    } catch { /* NO */ }
    try {
      await payment.query('INSERT INTO payments (order_id, amount) VALUES ($1, $2)', [orderId, amount]);
      await payment.query(`UPDATE merchant SET balance = balance + $1 WHERE id = 'megastore'`, [amount]);
      await payment.query(`PREPARE TRANSACTION '${orderId}_payment'`);
      votes.payment = true;                                   // YES
    } catch { /* NO */ }

    // What if the process stops HERE?

    // Phase 2: the decision.
    if (votes.order && votes.payment) {
      await order.query(`COMMIT PREPARED '${orderId}_order'`);
      await payment.query(`COMMIT PREPARED '${orderId}_payment'`);
      return 'committed';
    }
    await order.query(votes.order ? `ROLLBACK PREPARED '${orderId}_order'` : 'ROLLBACK');
    await payment.query(votes.payment ? `ROLLBACK PREPARED '${orderId}_payment'` : 'ROLLBACK');
    return 'aborted';
  } finally {
    order.release();
    payment.release();
  }
}
```

`orderId` is made by the server, so it is safe in the SQL text here.
`PREPARE TRANSACTION` does not accept a query parameter.

Look at the comment in the middle: *What if the process stops here?* That one
question is the reason for this lesson. First, the paths that work.

## The promise, measured

![The promise: all commit, or all roll back](tpc-3-two-paths.svg)

This is the real output, with two databases on PostgreSQL 18.

**All vote YES.** An order of $80:

```text
   11 ms  order DB votes YES
   22 ms  payment DB votes YES
   25 ms  COMMIT sent to the two databases
committed
orders 1, burger stock 999  |  payments 1, merchant balance 80
```

**One votes NO.** An order of $900. The payment table refuses an amount
larger than $500:

```text
    2 ms  order DB votes YES
    4 ms  payment DB votes NO: new row for relation "payments" violates check constraint
    5 ms  ABORT sent to the two databases
aborted
orders 1, burger stock 999  |  payments 1, merchant balance 80
```

The order database voted YES and prepared its order row. Then the
coordinator sent `ABORT`, and the row was removed. The numbers are the same
as before the order of $900. Case 1 of the last lesson, the order that
nobody paid for, cannot happen here.

On the surface, this is the perfect solution. Each participant gets the same
decision. Nobody commits alone.

It has a price also when all is healthy. 200 orders, one after the other:

```text
two independent commits: 2.7 ms each   two-phase commit: 5.0 ms each
```

Almost two times the time: more messages, and more writes to disk.

## The one moment where it stops

> Sometimes, to understand a distributed system, do not look at how it
> works. Find the one moment where it stops.

What happens if the coordinator stops at the worst moment? Not before the
vote, and not after the commit. At the instant after each participant voted
YES, and before `COMMIT` is sent.

![The one moment where two-phase commit stops](tpc-4-the-break.svg)

"The coordinator crashed. Start it again." But look at what the
participants know.

- The order database voted YES. It promised "I am ready". It holds its
  locks. It cannot change its vote.
- The payment database is in the same state.
- **Neither one knows the final decision.** Only one machine knew it, and
  that machine is gone.

Can a participant decide alone?

- To **commit** alone is dangerous. Possibly the other participant rolled
  back.
- To **roll back** alone is dangerous. Possibly the coordinator decided
  `COMMIT`, and the other participant got it.

So each participant does the only safe thing. It does nothing. It waits.

This is why 2PC is named a **blocking protocol**. Nothing is broken. No data
is wrong. But nothing can continue.

### Measured: the coordinator is killed after the votes

A coordinator process prepares the two transactions, and then it is killed
with `SIGKILL`.

```text
coordinator: the two databases voted YES | coordinator ended with signal SIGKILL
prepared in order DB: ord_4_order  |  in payment DB: ord_4_payment
```

The two prepared transactions are there, with no owner. Now a different
customer orders the same product:

```text
order for a burger: FAILED after 2010 ms (canceling statement due to lock timeout)
order for fries:    done after 3 ms
```

The row of the burger stock is locked. The row of the fries is not.

How long does this last?

```text
after 5 s:        order for a burger FAILED  |  prepared in order DB: ord_4_order  |  in payment DB: ord_4_payment
after a restart:  order for a burger FAILED  |  prepared in order DB: ord_4_order  |  in payment DB: ord_4_payment
```

Also a restart of the database server did not remove the lock.

Compare this with
[the lesson on pessimistic locking](/learn/the-data-layer/pessimistic-locking).
There, a process that died released its row lock in 10 ms, because the
connection closed and the database rolled back. A **prepared** transaction is
different. It is saved to disk, because the participant promised that it can
commit. No timeout removes it.

It ended only when a person decided:

```sql
COMMIT PREPARED 'ord_4_order';      -- in the order database
COMMIT PREPARED 'ord_4_payment';    -- in the payment database
```

```text
after COMMIT PREPARED by hand: order for a burger done after 3 ms  |  prepared: none
```

And what if the person decides wrong? The test did it again, with one
`ROLLBACK PREPARED` and one `COMMIT PREPARED`:

```text
ord_5: order rows 0, payment rows 1
```

A customer who paid for an order that does not exist. The protocol that was
there to prevent this state made it, because a person had to guess.

> [!NOTE]
> A production coordinator writes its decision to a log on disk before it
> sends it. After a restart it reads the log and sends the decision again.
> That removes the guess. It does not remove the wait: the participants stay
> locked until the coordinator is back.

## Why it fails in production

On paper, all commit together and all stay consistent. But production is not
a paper. Production is slow, it is not reliable, and it fails in ways that
you did not plan for.

![Why two-phase commit fails in production](tpc-5-four-problems.svg)

### 1. Latency: all wait for the slowest participant

The payment participant depends on an external system, for example a card
network. One day it answers in 50 ms. One day it needs 3 seconds.

While the payment participant works, the order database already voted. Its
locks are held.

```text
    2 ms  order DB votes YES
 3007 ms  payment DB votes YES
 3013 ms  COMMIT sent to the two databases
a different customer orders a burger at 500 ms: done after 2497 ms
```

The second customer did nothing with payments. That customer only wanted the
same product, and waited 2.5 seconds for a row that a different order held.

The speed of your transaction is not the speed of your database. It is the
speed of the slowest dependency in the full system.

### 2. The coordinator is a single point of failure

This is the case from the section above. One machine stops, and many
databases keep their locks. In the test, they kept them after 5 seconds and
after a restart.

### 3. A network partition

Now no machine fails. Only the network between them fails.

A participant that voted YES gets no decision. For that participant, this
looks exactly the same as a coordinator that stopped. It cannot know which
one it is. Should it commit? Roll back? It does not know, so it waits.

The databases are healthy. Only the connection is broken. The distributed
transaction is blocked.

> [!NOTE]
> This case was not measured here. From the side of the participant, it is
> the same state as the measured case: a prepared transaction and no
> decision.

### 4. The blocking radius

You can think that a stuck transaction affects one customer. It does not.

Its locks are on rows that other requests need: the stock of that product,
the balance of that store. While the transaction of the test was stuck, 20
other customers ordered each product. Each one waited 1 second at most.

```text
burger: 0 of 20 done in 3036 ms
fries:  20 of 20 done in 52 ms
```

Not one order for the same product was done. This is the **blocking
radius**: the damage goes much further than the transaction that failed.

And it grows. Blocked requests make lines. Lines make latency. Latency makes
timeouts. Timeouts make retries, and retries make more load. One stopped
coordinator makes the full system slow. The failure does not spread through
wrong data. It spreads through waiting.

### The same cause in all four

The four problems look different. They have one cause: **2PC makes the
participants wait, with their locks held.**

- A thing that waits can block.
- A thing that blocks can spread.

> [!WARNING]
> There is one more limit, before all of these. Each participant must
> support the prepare step. A PostgreSQL database does. The HTTP API of a
> payment provider does not. You cannot ask a card network to "prepare" a
> charge in your transaction and to wait for your decision.

## The verdict

Imagine an interview for a staff engineer. You explain your payment system
for twenty minutes. You say: "We use two-phase commit to guarantee
consistency in the two databases."

The interviewer writes: **no hire**.

![The verdict: consistent, and not available](tpc-6-verdict.svg)

Not because the design is incorrect. Two-phase commit does give strong
consistency. The reason is one sentence:

> You selected consistency over availability.

Look at the test again, at the moment after the coordinator stopped. The
data was perfectly consistent. No order without a payment, and no payment
without an order. And customers could not buy the product. The store got no
money. Nothing moved until a person typed a command.

You kept consistency, and the payment platform was not available.

Availability is not a luxury. It is a business requirement. Think of Black
Friday, a flash sale, or the sale of concert tickets. Minutes of blocked
transactions are a large loss of revenue.

2PC can be acceptable in a small, controlled environment: a few databases of
the same type, in one data center, with short transactions. But systems now
run in many regions and on cloud networks. Latency changes, machines
restart, containers move. Short failures are normal there, and to wait is
expensive.

> A beginner optimizes for correctness.
> An architect optimizes for **correctness under failure**.

They are not the same thing. A system is not judged by what it does when all
is healthy. It is judged by what it does when things go wrong. The
interviewer does not say that the algorithm is wrong. The interviewer says
that the priorities are wrong: this design stops when one machine is gone.

So when you look at a distributed protocol, do not start with "how does it
work?". Start with "**where can it stop?**"

## Takeaways

1. The business needs **both or none** in two databases that share nothing.
2. Two-phase commit adds a **coordinator**. Phase 1: each participant does
   its work, keeps its locks, and votes. Phase 2: the coordinator sends
   `COMMIT` to all, or `ABORT` to all.
3. When all is healthy, it works: all commit, or all roll back. The price is
   about two times the time for each transaction.
4. A participant that voted YES cannot decide alone. If no decision arrives,
   it waits with its locks held. 2PC is a **blocking protocol**.
5. In PostgreSQL, a prepared transaction stays after the coordinator dies
   and after a restart of the server. Only `COMMIT PREPARED` or
   `ROLLBACK PREPARED` ends it.
6. In production: all wait for the slowest participant, the coordinator is a
   single point of failure, a partition looks the same as a crash, and one
   stuck transaction blocks all the requests that need the same rows.
7. 2PC trades **availability** for **consistency**. For a payment platform
   in the cloud, that is the wrong trade.

## What comes next

Why does two-phase commit fail in real systems? Not because the protocol is
badly made. Not because the databases have a bad implementation.

The reason is deeper. 2PC tries to get a thing that no distributed system
can guarantee in all conditions. That is one of the most important ideas in
this field: the **CAP theorem**.

After it, you will not ask "how do I keep all the data consistent all the
time?". You will ask the question of an architect: "what do I give up when
the network fails?" That is
[the next lesson](/learn/the-distributed-layer/the-cap-theorem).
