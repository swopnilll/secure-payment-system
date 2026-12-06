---
title: "Choreography or orchestration: who decides the next step?"
lede: A saga is a chain of local commits. But how does the payment service know when to charge, and who decides what is next? There are two answers. In one, the services react to each other. In the other, one component directs them. This lesson builds the two and compares them.
quiz:
  - q: What is choreography?
    options:
      - One component sends a command to each service
      - Each service publishes an event after its commit, and other services react to that event. There is no central coordinator
      - All the services share one database
    answer: 1
    why: It is a chain of publish and react. The flow is not written in one place. It comes from the reactions of the services.
  - q: In the test, a new loyalty service subscribed to the event PaymentProcessed. How many lines changed in the four other services?
    options:
      - 0
      - One line in the payment service
      - One line in each service
    answer: 0
    why: The publisher does not know who listens. This is loose coupling. The teams agree only on the event contract.
  - q: The inventory service listened for the wrong event name. What did the test show?
    options:
      - The payment service got an error
      - No error was thrown. The customer paid, nothing was reserved, and it took 4 queries in 4 databases to find the order
      - The order was rolled back
    answer: 1
    why: The event was delivered to nobody and the chain stopped. Choreography removes the central coordinator, and with it the central view.
  - q: What does the orchestrator do?
    options:
      - It charges the card and reserves the stock itself
      - It knows the full flow. It sends a command to a service, waits for the reply, and decides the next step
      - It holds locks in all the databases until the end
    answer: 1
    why: It does no business work, and it holds no lock across the databases. Each service still commits its own local transaction.
  - q: The orchestrator stopped after the charge, before it saved its progress. A new process sent the charge again. Why was the customer not charged two times?
    options:
      - The payment service was down
      - The charge command is idempotent. The second one changed nothing
      - The orchestrator rolled back the first charge
    answer: 1
    why: The orchestrator continues from its saved state, so a step can be sent again. Each command must be safe to repeat.
  - q: What is the price of orchestration?
    options:
      - It needs a distributed lock
      - All the workflows depend on one component. When it was down, 20 customers got 20 answers of 503
      - It cannot handle failures
    answer: 1
    why: All four services were healthy, and no checkout was possible. So an orchestrator must be highly available, idempotent, and able to scale out.
---

# Choreography or Orchestration: Who Decides the Next Step?

[The last lesson](/learn/the-distributed-layer/the-saga-pattern) answered
one question. If you cannot use two-phase commit, you use a saga: a sequence
of local transactions. Each service commits its own work, and together they
complete the business operation.

But to know what a saga is does not tell you how the services coordinate.

- How does the payment service know when to charge the customer?
- How does the inventory service know that it is time to reserve the stock?
- Who decides what is next?

There are two answers, and they are fundamentally different.

## Option A: choreography

The name describes it well. Think of a group of dancers. Nobody stands in
the middle and shouts "now you, now you". Each dancer knows what to do when
they see the dancer before them. They react to the music.

Services can work the same way.

![Option A: choreography](coord-1-choreography.svg)

There is **no central brain**. That is the largest difference from two-phase
commit. Nobody coordinates each step. Services publish events, and other
services react to them: *publish and react*.

Follow the flow from left to right.

1. The customer places an order. The **order service** stores it in its own
   database, commits, and publishes `OrderCreated`. It does not wait for the
   payment. It does not ask the inventory service for permission. Its job is
   done.
2. The **payment service** listens for that event. It charges the card,
   commits its own local transaction, and publishes `PaymentProcessed`. It
   does not call the inventory service. It only says: "I finished my work.
   Each service that is interested can react."
3. The **inventory service** is one of those. It reserves the stock, commits
   locally, and publishes `InventoryReserved`.
4. The **shipping service** reacts to that event in the same way.

No transaction is open across the four databases. Each service does its own
local ACID transaction, commits immediately, and communicates only with
events.

> Choreography is a chain of local commits that events connect.

## Choreography in code

One reason that choreography is popular: the code is very simple.

```ts
// The order service: commit locally, then publish an event.
async function placeOrder(order: Order) {
  await orderDb.query('INSERT INTO orders (id, item, amount) VALUES ($1, $2, $3)', [order.id, order.item, order.amount]);
  events.publish('OrderCreated', order);         // "I created order 123." Nothing more.
}

// The payment service: nobody calls it. It reacts to an event.
events.subscribe('OrderCreated', async (order: Order) => {
  const result = await chargeCustomer(order);    // its own local transaction
  events.publish(result.ok ? 'PaymentProcessed' : 'PaymentFailed', order);
});
```

The order service saves the order, and the transaction is complete. It does
not wait for the payment, the stock or the delivery. It does not know who
gets the event, and it does not need to know.

The payment service is not called by the order service. It has a handler
that starts when an `OrderCreated` event arrives. It charges the card, and
publishes the result: `PaymentProcessed` or `PaymentFailed`.

![Choreography in code: one recipe](coord-2-recipe.svg)

Each service follows the same recipe:

1. Receive an event.
2. Do its own local work.
3. Commit locally.
4. Publish an event.

There is no distributed transaction, no coordinator and no global lock. Each
team owns its service and can deploy it alone. The teams agree only on the
**event contracts**: the name of each event and the data in it.

> [!WARNING]
> The short code above commits first and publishes after that. If the
> process stops between the two lines, the order exists and the event does
> not. In production, write the event in the same local transaction as the
> work, as the outbox table did in
> [the last lesson](/learn/the-distributed-layer/the-saga-pattern).

### The chain, measured

One checkout on four PostgreSQL databases:

```text
   1 ms  order service     committed, publishes OrderCreated
   2 ms  payment service   committed, publishes PaymentProcessed
   3 ms  inventory service committed, publishes InventoryReserved
   4 ms  shipping service  committed, publishes ShippingScheduled
orders 1 | payments 1 | reservations 1 | shipments 1
```

> [!NOTE]
> In these tests the databases are real. The event bus and the calls between
> the services are functions in one test program, so the times do not
> include a network or a message broker.

### Loose coupling, measured

A new team wants to give loyalty points for each payment. Their service
subscribes to `PaymentProcessed`.

```text
deliveries: OrderCreated -> payment service, PaymentProcessed -> inventory service,
            PaymentProcessed -> loyalty service, InventoryReserved -> shipping service
loyalty points: 10. lines changed in the four services: 0
```

The payment service did not change. It does not know that a loyalty service
exists. This is **loose coupling**, and it is a very important property of
an architecture.

## The price of choreography

An architect does not stop at the advantages.

With four services, the event chain is easy to see. Now think of 40. One
service reacts to a second one, which starts a third one, which starts three
more. Events go in all directions.

Then a customer says that their order is stuck. Where do you start?

Here is a small example of that. The inventory team listens for an event
with the name `PaymentSucceeded`. The payment team publishes
`PaymentProcessed`.

![Where is my order?](coord-3-where-is-my-order.svg)

```text
orders 1 | payments 1 | reservations 0 | shipments 0
errors thrown: 0
deliveries: OrderCreated -> payment service, PaymentProcessed -> (nobody)
where is order a_3? ask each service:
  order service: yes | payment service: yes | inventory service: no | shipping service: no   (4 queries, in 4 databases)
```

No error was thrown. The order service did its job. The payment service did
its job. The inventory service waits for an event that never comes. The
customer paid, and nothing will be shipped.

To find the order, you must ask each service. Which event was not published?
Which service did not react? Which dependency failed with no message?

> Choreography removes the central coordinator. It also removes the central
> view. All of it is decentralized, and that includes the debugging.

So architects asked a different question. Can we keep the local
transactions, and add a component that understands the full business flow?

## Option B: orchestration

Choreography is a group of dancers with no conductor. Orchestration is the
opposite. Think of a symphony orchestra. Each musician is excellent, but one
conductor stands in front. The conductor knows the full score, decides who
plays next, and keeps all of them together.

![Option B: orchestration](coord-4-orchestration.svg)

There is one new component: the **orchestrator**. It understands the full
business workflow. It does not do the business operations. It coordinates
the services that do.

1. The customer sends the request to the orchestrator.
2. The orchestrator looks at its workflow and sends a command to the order
   service: *create the order*. The order service does its local
   transaction, commits, and replies.
3. Only after that reply, the orchestrator sends the next command to the
   payment service: *charge the customer*. The payment service commits and
   replies.
4. Then *reserve the inventory*, and then *schedule the shipping*, in the
   same way.
5. When the shipping service confirms, the orchestrator marks the saga as
   completed.

```ts
// The workflow is written in ONE place.
const steps = [
  { command: 'CreateOrder',      send: orderService.create },
  { command: 'ChargePayment',    send: paymentService.charge },
  { command: 'ReserveInventory', send: inventoryService.reserve },
  { command: 'ScheduleShipping', send: shippingService.schedule },
];

// Run a saga, or continue it, from the progress that is saved.
async function runSaga(orderId: string) {
  const saga = await sagaDb.load(orderId);
  for (let i = saga.done; i < steps.length; i++) {
    try {
      await steps[i].send(saga.order);                       // a command, and its reply
    } catch (error) {
      await sagaDb.save(orderId, { state: `FAILED at ${steps[i].command}: ${error.message}` });
      return;                                                // the next lesson on failures starts here
    }
    await sagaDb.save(orderId, { done: i + 1, state: `${steps[i].command} done` });
  }
  await sagaDb.save(orderId, { state: 'COMPLETED' });
}
```

```text
   1 ms  orchestrator -> order service: CreateOrder
   1 ms  order service -> orchestrator: done
   2 ms  orchestrator -> payment service: ChargePayment
   2 ms  payment service -> orchestrator: done
   3 ms  orchestrator -> inventory service: ReserveInventory
   4 ms  inventory service -> orchestrator: done
   5 ms  orchestrator -> shipping service: ScheduleShipping
   5 ms  shipping service -> orchestrator: done
   6 ms  orchestrator: saga COMPLETED
orders 1 | payments 1 | reservations 1 | shipments 1
where is order b_1? one query in the orchestrator database: "COMPLETED"
```

See what is different. The services do not need to know what comes next. The
order service does not know that a payment service exists. The payment
service does not know about the inventory service. Each one does the command
that it gets, and returns the result.

> [!NOTE]
> An orchestrator is not the coordinator of two-phase commit. It holds no
> lock in the databases, and no service waits in a "prepared" state. Each
> step is a local transaction that is committed before the next command is
> sent.

## The orchestrator: its job, and its price

![The orchestrator: its job, and its price](coord-5-orchestrator.svg)

These responsibilities moved into the orchestrator:

- It knows the complete business flow.
- It decides which step is next.
- It waits for the replies.
- It does the retries.
- It decides when compensation must happen.
- It keeps the progress of each business transaction.

### One place to look

This gives **central visibility**. If someone asks "where is order 123?",
there is one place to look.

The same failure as in the last lesson: the item has no stock.

```text
orders 1 | payments 1 | reservations 0 | shipments 0
where is order b_2? "FAILED at ReserveInventory: no stock"
```

The data in the four databases is the same as before: a payment with no
reservation. But now one component knows it, and knows exactly where the
saga stopped. That same component can start the recovery.

### The orchestrator stops

The orchestrator saves its progress after each reply. In this test, the
process stops after the charge and before it saves that progress.

```text
orchestrator process stopped
orders 1 | payments 1 | reservations 0 | shipments 0
saved state: "CreateOrder done"
a new orchestrator process starts and continues the saga from the saved state:
   0 ms  orchestrator -> payment service: ChargePayment
   1 ms  payment service -> orchestrator: done
   1 ms  orchestrator -> inventory service: ReserveInventory
   ...
   5 ms  orchestrator: saga COMPLETED
orders 1 | payments 1 | reservations 1 | shipments 1  saved state: "COMPLETED"
```

The new process sent `ChargePayment` a second time, because the saved state
did not say that the charge was done. There is still one payment. The
command is idempotent.

### The orchestrator is down

But nothing is free. There is a central brain again.

```text
the orchestrator is down, 20 customers
answers: 20 x 503    orders 0 | payments 0 | reservations 0 | shipments 0
```

All four services were healthy, and no checkout was possible. Each workflow
depends on this one component.

> [!IMPORTANT]
> That is why a production orchestrator is designed to be **stateless** (the
> progress is in a database, not in the memory of the process),
> **idempotent**, **highly available**, and able to **scale horizontally**.

## Side by side

The two designs solve the same problem in very different ways.

![Two ways to coordinate a saga](coord-6-side-by-side.svg)

| | Choreography | Orchestration |
| --- | --- | --- |
| **Control** | No central coordinator. The flow comes from the reactions | One orchestrator decides what is next |
| **Messages** | Events: "this happened" | Commands: "do this", and replies |
| **Coupling** | Loose. Services share only the event contracts | Each service is tied to the orchestrator |
| **Visibility** | No single view. You trace events across many services | One view of the full workflow. Easier to monitor and audit |
| **Scale** | No central bottleneck. Add more services | The orchestrator must scale and stay available |
| **Failures** | Each service decides how to react. Compensation is in many services | The orchestrator owns the retries and the compensation |
| **A new step** | Add a subscriber. The other services do not change | Change the workflow in the orchestrator |

Failure handling is the largest difference in philosophy. In choreography,
each service decides alone what to do when something goes wrong. In
orchestration, one component decides when to retry, when to compensate, and
when to stop. That often makes complex business rules easier to write.

## Which one do you choose?

![Which one do you choose?](coord-7-choose.svg)

- If the workflows are simple and event-driven, and you want the most
  decoupling, **choreography** is often a very good choice.
- If the business processes are long, with many decisions, a strict order,
  compliance rules or detailed audits, **orchestration** is usually easier
  to manage.

The question is not "is orchestration better than choreography?" The real
question is:

> Where does the knowledge of the business flow live? In all the services, a
> part in each one? Or in one workflow, in one place?

No answer fits all systems. Architects do not memorize patterns. They
evaluate trade-offs. The right choice depends on the complexity of the
business, the operational experience of the team, the monitoring that you
have, and the rules for failures.

## Takeaways

1. A saga needs coordination. There are two designs: **choreography** and
   **orchestration**.
2. Choreography: each service commits and publishes an event, and other
   services react. There is no central coordinator.
3. Choreography gives loose coupling. A new service can react to an event
   with no change in the other services.
4. Its price is that there is no central view. A chain that stops can throw
   no error, and you must ask each service to find the order.
5. Orchestration: one orchestrator knows the flow, sends commands, waits for
   the replies, and decides the next step.
6. Orchestration gives one place to see the status and to handle failures.
   The services do not know each other.
7. Its price is a component that all the workflows depend on. Make it
   stateless, idempotent and highly available.
8. In the two designs, each step is a local transaction, and each step must
   be safe to repeat.

## What comes next

Now you know two ways to build a saga. One question is left: which one do
teams really select in production? And what vocabulary do architects use
when they talk about these systems?

That is [the next lesson](/learn/the-distributed-layer/saga-vocabulary-and-verdict).
