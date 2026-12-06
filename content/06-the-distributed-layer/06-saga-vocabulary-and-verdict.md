---
title: "Sagas: the vocabulary, the verdict, and the mindset"
lede: You know what a saga is and two ways to coordinate it. In an interview or a design review, the next question is always "which one do you choose?" This lesson gives you the words that architects use, the verdict on the two designs, and the way of thinking behind the decision.
quiz:
  - q: What is the difference between an event and a command?
    options:
      - An event is faster than a command
      - An event says that something happened. A command tells one service to do something
      - An event is used only in orchestration
    answer: 1
    why: An event describes history, and each interested service can react. A command expresses an intent, goes to one service, and expects a reply.
  - q: Does a saga replace ACID transactions?
    options:
      - Yes. A saga is used in place of ACID
      - No. Each step is a local ACID transaction. A saga puts many of them together
      - Only in choreography
    answer: 1
    why: Each service still has all the guarantees of ACID in its own database. What is new is the space between the steps.
  - q: The code commits the order and then publishes the event. The process stopped between the two lines for 1 order in 10. What did the test show for 100 orders?
    options:
      - 100 orders and 100 payments
      - 100 orders and 90 payments. The 10 events were lost
      - 90 orders and 90 payments
    answer: 1
    why: The two writes go to two systems, and nothing makes them one unit. With the outbox, the order and the event are one local transaction, and the result was 100 payments.
  - q: A provider never answers, and the step has no time limit. What state did the saga have after 2 seconds?
    options:
      - FAILED
      - IN_PROGRESS. It was stuck
      - COMPLETED
    answer: 1
    why: Without a timeout, nothing decides. With a limit of 300 ms and 3 tries, the saga moved to COMPENSATING after 1,061 ms.
  - q: The provider needed 400 ms and the time limit was 300 ms. All 3 tries had a timeout. What happened at the provider?
    options:
      - Nothing. A timeout cancels the work
      - It did the work 3 times. Because the charge was idempotent, there was 1 payment
      - It returned an error
    answer: 1
    why: A timeout tells you that no answer arrived. It does not tell you that the work did not happen. That is why retries always need idempotency.
  - q: A checkout goes through 12 services, with many decisions, and the support team must see where each order is. What does the verdict say?
    options:
      - Choreography, because it has no coordinator
      - Orchestration. One component knows the flow, the status and the recovery
      - Two-phase commit
    answer: 1
    why: For a simple flow with a small number of steps, choreography is usually the cleanest. When the flow is long and must be visible, the extra component is worth its cost.
---

# Sagas: The Vocabulary, the Verdict, and the Mindset

[The last lesson](/learn/the-distributed-layer/choreography-and-orchestration)
showed two ways to build a saga. In choreography, the services publish
events and react to them. In orchestration, a central component directs the
business process.

The two solve the same problem. The two are used in production. So in a
system design interview, or in a real architecture review, the next question
is always the same: *which one do you choose?*

That question has no answer of one line. This lesson gives you three things
for it: the vocabulary, the verdict, and the mindset.

## The vocabulary

Experienced architects communicate with a small number of exact words. When
one says "let us use orchestration, with compensating transactions and an
outbox", each engineer in the room knows the design.

![The vocabulary of an architect](verdict-1-vocabulary.svg)

| Term | Meaning |
| --- | --- |
| **Saga** | A way to manage a distributed business transaction: a sequence of local transactions, with compensating actions if a later step fails |
| **Local transaction** | A transaction that is fully inside one service and its own database. It has all the ACID guarantees |
| **Event** | A message that says that something happened |
| **Command** | A message that tells one service to do something |
| **Choreography** | No central coordinator. Services react to events |
| **Orchestration** | A central coordinator decides which service does the next step |
| **Compensating transaction** | A new operation that reverses the business effect of a step that is already committed |
| **Saga state** | Where one saga is now: in progress, completed, failed, or compensating |
| **Idempotency** | To repeat the same operation gives the same final result |
| **Outbox pattern** | The data and the event are written in the same local transaction. A background process publishes the event |
| **Retry** | To try again after a temporary failure |
| **Timeout** | How long you wait before you decide that an operation did not succeed |

Some of these need more than one line.

### A saga does not replace ACID

A local transaction happens in one service and changes only the database of
that service. Because it is local, it still has all the guarantees of ACID.

So a saga does not replace ACID. It puts many ACID transactions together to
complete one larger business process. The difference is small in words and
very important in design.

### Event or command?

![Event or command?](verdict-2-event-command.svg)

An **event** says that something already happened: *payment completed*,
*inventory reserved*, *order created*. Events describe facts. They tell
nobody what to do. Other services react if they are interested.

A **command** tells a service: please do this. *Reserve inventory. Ship
order. Issue refund.*

> A command expresses an intent. An event describes history.

You can see the difference in the names. An event has a name in the past:
`PaymentProcessed`. A command has the name of an instruction:
`ChargePayment`.

### Compensating transaction

A step failed halfway. How do you recover?

A compensating transaction does not reverse the database transaction. It
reverses the **business effect**.

- Inventory was reserved? Release it.
- The payment succeeded? Issue a refund.
- Loyalty points were given? Remove them.

You undo business operations, not database changes. That is a large change
in thinking, and the next lesson is about it.

### Saga state

Each saga that runs has a state: *in progress*, *completed*, *failed*, or
*compensating*. The orchestrator stores it, or in choreography the services
store it. Then the system always knows where the workflow is.

Without a state, recovery after a failure is almost not possible. You saw
this in the last lesson: a new orchestrator process continued a saga because
the state `CreateOrder done` was in a database.

### The outbox pattern

One of the hardest problems in distributed systems: the change of the data
and the event must agree.

![The outbox: do not lose the event](verdict-3-outbox.svg)

The simple code commits first and publishes after that.

```ts
await orderDb.query('INSERT INTO orders (id) VALUES ($1)', [id]);
// if the process stops here, the event is lost
await events.publish('OrderCreated', { id });
```

In the test, 100 orders are created, and the process stops between the two
lines for 1 order in 10.

```text
commit, then publish. 100 orders
orders 100 | payments 90 | events that can still be sent: 0
```

Ten customers have an order that nobody will charge. No event exists, so
there is nothing that a retry can send.

The outbox pattern writes the order and the event together, in the same
local transaction. Then a background process, the relay, publishes the
event.

```sql
BEGIN;
INSERT INTO orders (id) VALUES ($1);
INSERT INTO outbox (type, order_id) VALUES ('OrderCreated', $1);
COMMIT;
```

```text
outbox. the same 100 orders, the same stops
orders 100 | payments 100 | events that the relay sent late, on its next run: 10 | lost: 0
the relay sends all 100 events one more time: payments 100
```

No event was lost. Ten were late. And when the relay sent all the events a
second time, there were still 100 payments.

> [!IMPORTANT]
> The outbox gives "at least one time", not "exactly one time". An event can
> arrive two times. So the receiver must be idempotent. The outbox and
> idempotency are always used together.

### Idempotency, retry and timeout

You saw idempotency many times in this course. It means that the same
operation, done again, gives the same final result. If the same message
arrives two times, you do not charge the customer two times, you do not
reserve the stock two times, and you do not make a second shipment.

Distributed systems retry all the time. Without idempotency, a retry is
dangerous.

**Retry.** Failures are normal: networks fail, services restart, packets are
dropped. If an operation failed for a temporary reason, try again. But the
number of retries must have a limit.

**Timeout.** Sometimes to wait without an end is worse than to fail quickly.
A timeout is the time that you are prepared to wait. After it, the saga
decides what to do: retry, wait, or start the compensation.

![State, retry and timeout](verdict-4-retry-timeout.svg)

```ts
// One step of a saga: a time limit, a limit on the tries, a longer wait before each new try.
async function runStep(id: string, send: (id: string) => Promise<void>) {
  await setState(id, 'IN_PROGRESS');
  for (let n = 1; n <= 3; n++) {
    try {
      await withTimeout(send(id), 300);
      return setState(id, 'COMPLETED');
    } catch {
      if (n < 3) await sleep(50 * 2 ** (n - 1));
    }
  }
  await setState(id, 'COMPENSATING');     // stop the retries, and start to undo
}
```

Four tests, with a payment provider that behaves in four ways:

```text
the provider fails 2 times, then works. 3 tries, time limit 300 ms
   try 1: 503 from the payment provider | try 2: 503 from the payment provider | try 3: ok
   state: COMPLETED after 180 ms. payments 1

the provider never answers. no time limit
   state after 2001 ms: IN_PROGRESS

the provider never answers. time limit 300 ms, 3 tries
   try 1: timeout after 300 ms | try 2: timeout after 300 ms | try 3: timeout after 300 ms
   state: COMPENSATING after 1061 ms

the provider is slow (400 ms) but it works. time limit 300 ms, 3 tries
   try 1: timeout after 300 ms | try 2: timeout after 300 ms | try 3: timeout after 300 ms
   state at once: COMPENSATING
   600 ms later: the provider did the work 3 times. payments 1
```

- A temporary failure is repaired by a retry.
- With no time limit, the saga is stuck. Nothing decides.
- With a time limit and a limit on the tries, the saga stops waiting and
  moves to the next decision.
- The last test is the dangerous one. All three tries had a timeout, and the
  provider did the work three times. A timeout does not mean that the work
  did not happen. There is one payment only because the charge is
  idempotent.

> [!NOTE]
> In these tests the databases are real. The provider, the event bus and the
> stop of the process are simulated in the test program.

### Two pictures to remember

- **Choreography** is dancers. All of them listen to the music, and each one
  reacts alone.
- **Orchestration** is a conductor. One person directs the performance.

And one more sentence. A saga is a chain of local commits. Consistency does
not come from one large database transaction. It comes from events,
commands, retries, timeouts, idempotency and compensation.

## The verdict

A staff engineer does not ask "which pattern is better?" The question is:
"which pattern fits this problem?"

![The verdict: the right design for the problem](verdict-5-verdict.svg)

**Choreography.** Nobody is in control. Each service listens for events and
reacts. That makes it simple, loosely coupled, and easy to scale. If the
workflow is an order, then a payment, and perhaps one more service,
choreography is usually the cleanest solution. Each service stays
independent, and the teams deploy alone.

**Then the flow grows.** The checkout now includes payment, fraud detection,
inventory, the warehouse, shipping, loyalty points, email, analytics, and
some integrations with other companies. One business transaction goes
through ten or fifteen services. Events alone are not sufficient. You need a
component that understands the full journey.

**Orchestration.** An orchestrator knows which step is next, what to do when
a step fails, when to retry, when to compensate, and where the workflow is
now. Yes, it is one more component, and one more service to operate. In
exchange you get central visibility, simpler debugging, a business workflow
that you can read in one place, and easier support. For a large system, that
trade is often a good one.

One more difference. In choreography, failure handling is distributed: each
service owns its compensation logic. In orchestration, the coordinator owns
the recovery: retries, timeouts and the decision to undo are all in one
place.

### Four questions

When you are not sure, ask these:

1. Is the workflow simple, or does it have many business decisions?
2. Must the services stay fully independent?
3. Do you need central visibility for operations?
4. Will this workflow continue to grow?

Simple and independent: think of choreography. Visibility, many decisions
and growth: think of orchestration.

> For a short time, an order exists and its payment is not done. That is
> acceptable. It is eventual consistency, in exchange for high availability.

Systems of this type do not operate as if failures never happen. They are
designed to recover.

## The mindset

Technologies change. Frameworks change. Patterns change. The way of thinking
stays with you.

> Good architecture is not about patterns. It is about decisions.

Saga, outbox, CQRS, event sourcing: all of them are tools. The skill is to
know when to use one, and why.

![The mindset of an architect](verdict-6-mindset.svg)

1. **Start with the business result.** Do not start with technology. Start
   with the problem. What happens if this transaction fails? How much
   inconsistency can the business accept? Which experience do you protect?
   Technology serves those answers.
2. **Accept the distributed reality.** In a distributed system, network
   delays, partial failures, duplicate messages and retries are not rare
   cases. They are normal. Design a system that continues to work when they
   happen.
3. **Choose by trade-offs.** There is no perfect architecture. Each decision
   makes one thing better and a different thing harder. More consistency
   often means less availability. More decoupling often means more work in
   operations.
4. **Design for recovery.** Failures will happen. Your job is not to prevent
   each failure. It is to make sure that the system recovers in a way that
   is predictable, reliable and automatic.
5. **Make it operable.** A beautiful architecture that nobody can monitor,
   debug or support at 3 in the morning is not ready for production.

> An architect does not remove complexity. An architect manages it, with
> clarity and foresight.

## Recap

![Recap: the saga so far](verdict-7-recap.svg)

- **What a saga is.** One business process as many local ACID transactions.
  Each service commits independently.
- **Two ways to coordinate.** Choreography uses events, and prefers
  decentralization and autonomy. Orchestration uses a central coordinator,
  and prefers visibility and control. Neither is better in all cases.
- **The building blocks.** Events say what happened. Commands tell a service
  what to do. Compensating transactions undo business effects. Local
  transactions keep each service consistent. Idempotency protects retries.
  The outbox makes sure that events are published.
- **The trade.** A saga gives up immediate consistency to get availability,
  scale and resilience. For short periods the system is not consistent, and
  that is acceptable, because it arrives at the correct state.

> One database is correct at each moment. A distributed system is correct
> over time.

## Takeaways

1. Use the exact words: saga, local transaction, event, command,
   choreography, orchestration, compensating transaction, saga state,
   idempotency, outbox, retry, timeout.
2. An event says what happened. A command says what to do.
3. A saga does not replace ACID. It joins many local ACID transactions.
4. Write the event in the same local transaction as the data. If not, a stop
   of the process loses events.
5. Retries need a limit, a timeout, and idempotency. A timeout does not mean
   that the work did not happen.
6. Choreography for simple flows that must stay decoupled. Orchestration for
   long flows with many decisions that must be visible.
7. Start with the business result, and design for recovery.

## What comes next

One question has no answer yet.

The payment service charges the customer. Then a later step fails. The
customer is already charged, and there is no global rollback. How do you
undo what already happened?

In one database, you send `ROLLBACK`. In a distributed system there is no
rollback. You must do a new business transaction that reverses the effect of
the one before. That is a **compensating transaction**.

The next lesson builds it: how to refund money, release reserved stock and
cancel a shipment, with no distributed lock and no global transaction.
