---
title: "The CAP theorem: what do you give up when the network fails?"
lede: Why can no distributed system be always consistent and always available? Because the network between the machines fails, and in that moment each system must choose. This lesson shows the choice, and what it means when the data is money.
quiz:
  - q: What is a network partition?
    options:
      - A server that crashed
      - The machines are healthy, but the messages between them do not arrive
      - A database table that is divided into parts
    answer: 1
    why: Nothing crashed. Only the link failed. This is why a partition is hard. Each side continues to run and cannot ask the other side.
  - q: Why is partition tolerance not a real choice for a distributed system?
    options:
      - Because all databases have it
      - Because the network fails if you want it or not. You can only decide what the system does then
      - Because it costs nothing
    answer: 1
    why: Packets are dropped, switches fail, zones are cut off. So the real choice during a partition is between consistency and availability.
  - q: A replica cannot reach the other replica. A customer asks it for a balance. It answers with the value that it has, which is old. What did it select?
    options:
      - Consistency
      - Availability
      - Partition tolerance
    answer: 1
    why: The customer got an answer, and the answer was stale. To refuse the request until the replicas agree is the other choice, consistency.
  - q: The link to the payment service is down. With "consistency first", what did 20 customers get in the test?
    options:
      - 20 orders with the status "pending"
      - 20 answers of 503, and no new order or payment
      - 20 orders that were paid
    answer: 1
    why: No wrong data and nothing to repair, but each customer was refused. With "availability first", all 20 got 202 and the payments were done after the link came back.
  - q: With "availability first", the worker sent each charge two times after the link came back. Why were the customers not charged two times?
    options:
      - The payment service was offline
      - The charge was idempotent. A second charge for the same order changed nothing
      - The worker found the duplicates and removed them later
    answer: 1
    why: To accept now and repair later is only safe when each operation can be done again with no new effect. That is why idempotency came first in this course.
  - q: What is the best way to read the CAP theorem?
    options:
      - Select two of the three properties for your database
      - Decide, for each operation, what you give up when the network fails. The business decides that, not the technology
      - Always select consistency for money
    answer: 1
    why: The question is not which property is better. It is which failure the business can accept. A customer who is refused, or data that must be repaired.
---

# The CAP Theorem: What Do You Give Up When the Network Fails?

[The last lesson](/learn/the-distributed-layer/two-phase-commit) ended with
an uncomfortable result. Two-phase commit gives perfect consistency, until
the real world arrives. A coordinator stops, a network link fails, one
service is slow, and the full transaction cannot continue.

That gives a larger question. Why can we not build a distributed system that
is always consistent, always available, and continues when parts of it fail?

The answer is one idea that each architect of distributed systems meets: the
**CAP theorem**. Many people learn the three words and forget what they
mean. This lesson looks at them from the side of the decision.

## Partitions are real

Two services work together. Then the network link between them breaks.

![Partitions are real](cap-1-partition.svg)

Service A cannot talk to service B. But look at what did **not** happen.
Nothing crashed. The two servers are healthy. Only the network between them
failed.

This is a **network partition**, and it happens all the time. Packets are
dropped. A switch fails. A zone of the cloud is cut off. A full region
cannot be reached.

So **partition tolerance** is not a thing that the architect selects. The
network selects it for you. A system on more than one machine must do
*something* when the link fails. You only decide what.

## The three properties

![The CAP triangle](cap-2-triangle.svg)

**C: Consistency.** All clients see the same data. There is no stale read.
If you move $100 from one account to a different account, each client sees
the new balance immediately. There is one truth.

**A: Availability.** Each request gets an answer, also when parts of the
system fail. The system continues to serve users. Nobody waits without an
end.

**P: Partition tolerance.** The system continues to operate when the servers
cannot talk to each other.

> [!NOTE]
> This "consistency" is not the C of ACID. In ACID it means that a
> transaction keeps the rules of the database. In CAP it means that all the
> machines give the same answer.

## The theorem

When the network is healthy, life is easy. You can have all three.

But CAP is not about the normal day. It is about the day when things go
wrong.

> During a partition, a distributed system cannot guarantee consistency and
> availability at the same time.

You often see this as "select two of three". That wording is the reason
that people do not understand it. P is not something that you can drop,
because the network fails if you want it or not. So during a partition there
are only two options:

| Name | During a partition | You give up |
| --- | --- | --- |
| **CP** | Keep the data consistent. Refuse the requests that cannot be correct | Availability |
| **AP** | Answer each request with what this side has | Consistency, for a time |
| **CA** | Not possible for a system on more than one machine | |

## The choice, in a bank

One account has two replicas. A customer sends $1,000. The debit arrives at
replica A, and then the link between the replicas fails.

Now a customer asks replica B for the balance.

![The choice: a stale answer, or no answer](cap-3-the-choice.svg)

Replica B cannot ask replica A. It has two things that it can do.

```ts
// Availability first: answer with what this replica has.
const readAP = () => balanceOn(replicaB);

// Consistency first: answer only if the replicas can agree.
const readCP = async () => overLink(() => balanceOn(replicaA));   // throws if the link is down
```

This is the real output, with two PostgreSQL databases as the replicas:

```text
link up:   debit of 1000.  replica A 4000, replica B 4000
link DOWN: debit of 1000 written to A, copy to B failed (no route to the other side)
           replica A 3000, replica B 4000
read on B, availability first:  answer 4000  (stale: the true balance is 3000)
read on B, consistency first:   error 503: no route to the other side
link up again, replica B repaired:  replica A 3000, replica B 3000
```

- If you answer immediately, you keep availability. The customer sees stale
  data.
- If you refuse, you keep consistency. The application is not available.

In each case you give up something. There is no third option.

> [!NOTE]
> In these tests, the partition is a switch in the code: the calls from one
> side to the other side fail. The databases and the results are real. A
> real partition has one more problem. A side cannot know if the link failed
> or if the other machine is only slow.

## CAP, applied to money

That is the theory. But architects are not paid to explain theory. They are
paid to make decisions. So what does CAP mean when money is in the data?

P is already decided. So a distributed payment system selects between two
options.

The link between the order service and the payment service fails. A customer
clicks *Buy now*.

![CAP, applied to money](cap-4-money.svg)

### Consistency first: refuse the order

The system says: "I cannot guarantee that this is correct now, so I do not
accept it."

```ts
// No order without a payment that is confirmed now.
async function buyCP(orderId: string, amount: number) {
  try {
    await paymentService.charge(orderId, amount);          // a call over the link
  } catch {
    return 503;                                            // refuse, and change nothing
  }
  await orderDb.query(`INSERT INTO orders (id, amount, status) VALUES ($1, $2, 'paid')`, [orderId, amount]);
  return 201;
}
```

```text
link DOWN: 20 customers click Buy, consistency first
answers: 20 x 503 in 21 ms
no new order, no new payment
```

The customer is stopped immediately. No payment is accepted, and no stock
changes. Nothing moves until the system is healthy again.

That is frustrating for the customer, and it is very safe. Each transaction
that enters the system is correct. There are no partial updates and nothing
to repair. The core of an accounting system often works this way, because
there correctness is more important than an answer.

### Availability first: accept the order

The same failure. But this time the business says: "We cannot lose these
customers."

So the order service accepts the order immediately, and writes a note for
itself: *charge this later*.

```ts
// Accept the order now. The order and the note are in ONE local transaction.
async function buyAP(orderId: string, amount: number) {
  const tx = await orderDb.connect();
  try {
    await tx.query('BEGIN');
    await tx.query('INSERT INTO orders (id, amount) VALUES ($1, $2)', [orderId, amount]);    // status: pending
    await tx.query('INSERT INTO outbox (order_id, amount) VALUES ($1, $2)', [orderId, amount]);
    await tx.query('COMMIT');
  } finally {
    tx.release();
  }
  return 202;                                              // "accepted", not "paid"
}
```

A worker reads the notes and sends the charges. If a charge fails, the note
stays, and the worker tries again later.

```text
link DOWN: 20 customers click Buy, availability first
answers: 20 x 202 in 9 ms
orders pending 20  |  new payments 0
worker: 0 sent, 20 failed
```

Each customer got an answer. For now, the two services do not agree: the
order service has 20 orders, and the payment service knows nothing about
them. That is the price.

Then the link comes back. In the test, the worker sends each charge **two
times**, as a retry does in a real system.

```text
link up again: the worker runs, and sends each charge two times
worker: 20 sent, 0 failed
orders pending 0  |  new payments 20
orders that are not paid: 0
```

Twenty payments, not forty. The charge is idempotent: a second charge for
the same order changes nothing.

```sql
INSERT INTO payments (order_id, amount) VALUES ($1, $2)
ON CONFLICT (order_id) DO NOTHING;
```

> [!IMPORTANT]
> "Accept now, repair later" is safe only when each step can be done again
> with no new effect. That is why this course started with
> [idempotency](/learn/preventing-duplicate-payments/solution-3-idempotency-keys-in-the-database).
> It was not only a fix for a double click. It is the base of this design.

For a short time, the data was not consistent. At the end it was. This is
**eventual consistency**.

### Which one do you select?

Think of a large shop that refuses each purchase because one internal
service cannot be reached for five seconds. Or a ride service that refuses
each ride request. That costs a large amount of money.

So most large commerce and payment platforms select availability first for
the customer path: accept the request, do the work asynchronously, retry,
and check at the end that all the records agree. That last check is named
**reconciliation**.

Two cautions:

- **The choice is for each operation, not for the full company.** The same
  system can accept an order with availability first, and refuse to write a
  balance that it cannot check. You do not select "AP" one time for all the
  code.
- **Availability first is not "correctness is optional".** The money must be
  correct at the end. You only accept that it is correct a little later, and
  you build the tools that make it so.

> CAP does not ask which property is better. It asks which failure the
> business can accept: a customer who is refused, or data that is wrong for
> a time and must be repaired.

## What to keep

This picture puts the last two lessons together.

![What to keep from two-phase commit and CAP](cap-5-mindset.svg)

**Five lessons from two-phase commit:**

1. **Locks do not scale across services.** If one participant cannot be
   reached, all the others wait with their locks.
2. **To wait is expensive.** Each participant and each network call adds
   latency. For the customer, the latency is the product. A fast system
   makes trust. A slow one makes abandoned payments.
3. **The coordinator is a risk.** If it stops at the wrong moment, nobody
   knows the result.
4. **Partitions will happen.** Not "can happen". Design for a network that
   fails.
5. **One slow dependency hurts all.** A payment provider, a fraud check, a
   bank. If each transaction waits for each dependency, one slow service is
   the problem of all.

**The checklist:**

- Design for failure, not only for success.
- Keep locks short, or use no locks.
- Do not make one point that all the services must ask.
- Make each operation idempotent.
- Accept eventual consistency, and build very good reconciliation.
- Think of the result for the business, not only of the data.

A junior engineer asks: *how do I keep all the data perfectly consistent?*
An architect asks: *what is the safest trade for the business when perfect
consistency is not possible?*

> Great systems are not the ones that never fail. They are the ones that
> make the right trade-offs, recover well, and keep the data correct when
> failures come.

## Takeaways

1. A **partition** is a failure of the network between healthy machines. It
   is normal, not rare.
2. Partition tolerance is not a choice. During a partition, the choice is
   **consistency** or **availability**.
3. Consistency first: refuse what cannot be correct now. No wrong data, and
   customers who get errors.
4. Availability first: answer now, and repair later. Customers are served,
   and the data is wrong for a time.
5. Availability first needs idempotent operations, retries, and
   reconciliation.
6. The business decides, for each operation. The question is which failure
   it can accept.

## What comes next

Two-phase commit is not the answer. So what is?

> **The interviewer asks:** "OK, you showed me that two-phase commit is
> dangerous. So how do you keep the order service and the payment service
> in sync, with no coordinator that holds locks in the two databases?"

![If not two-phase commit, then what?](cap-6-then-what.svg)

Look at what is left. No coordinator. No shared lock. Each service can
commit only its own local transaction. And the two databases must still
agree at the end.

So the real question is:

> If each service can commit only its own local transaction, how do you make
> a business action of many steps feel atomic?

The answer that large distributed systems use is the **saga pattern**.
[The next lesson](/learn/the-distributed-layer/the-saga-pattern) explains
it.
