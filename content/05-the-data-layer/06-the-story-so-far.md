---
title: "The story so far: from the lost update to balance shards"
lede: Five lessons, one story. A payment that lost $50 became a design that takes 500 payments each second. Look at the full path one more time, and at how the question changed on the way.
quiz:
  - q: Two valid payments of $50 arrive at the same moment. The balance goes from $100 to $150. What makes this bug dangerous?
    options:
      - The database returns an error that the code ignores
      - Nothing fails. Each request gets "success", and only the final balance is wrong
      - It happens with each request, so the system stops
    answer: 1
    why: There is no exception and no crash. The bug depends on timing, so it shows mostly with real production traffic.
  - q: Optimistic and pessimistic locking have the same aim. What is the difference between them?
    options:
      - Only pessimistic locking is correct for money
      - When they handle the conflict. One finds it at the write and tries again. The other prevents it with a lock before the read
      - Optimistic locking needs a special database
    answer: 1
    why: The two tools stop the lost update. The question for the design is the assumption. Do you expect conflicts to be rare, or frequent?
  - q: What is the price of each tool?
    options:
      - Optimistic pays with retries. Pessimistic pays with waiting
      - Optimistic pays with wrong balances. Pessimistic pays with retries
      - Neither tool has a price
    answer: 0
    why: No tool gives full throughput, no wait and no repeated work together. Each choice moves the cost to a different place.
  - q: One store gets 500 payments each second on one row. The version check does 50 attempts for each success. What is the real problem?
    options:
      - The retry loop is too slow
      - The lock is not smart enough
      - All the requests must change the same row
    answer: 2
    why: The database, the code and the locking tool all did what they were designed to do. The bottleneck is the data model, and balance shards remove it.
  - q: Which question does this section want you to ask first?
    options:
      - Which locking strategy do I use?
      - Why do all these requests want the same row, and can the design remove that?
      - How do I make the retries faster?
    answer: 1
    why: Great architects do not make locks smarter. They design systems where locks matter less.
---

# The Story So Far

Before this section ends, take a step back and look at the full path.

It started with a simple payment that worked. Then the traffic grew, and
"the logic is correct" was not enough. The system also had to stay correct
when many requests ran at the same moment, and then it had to stay fast.

![The story so far](recap-1-story.svg)

Each lesson fixed one limit and showed the next one. This is how real system
design works. You do not get the final architecture in one step. You find a
bottleneck, remove it, look at the next limit, and continue.

## 1. Why the money disappeared

[The first lesson](/learn/the-data-layer/the-lost-update) looked normal.
Customer A paid $50. Customer B paid $50. The two requests were valid. The
final balance was wrong.

![Why the money disappeared](recap-2-lost-update.svg)

The lesson here: correct business logic is not enough. The logic must also be
correct when many requests run at exactly the same time.

This bug is dangerous because nothing fails. There is no exception, no
database error and no crash. Each request gets "success", and the final state
is wrong. It does not happen each time. It depends on timing, so you see it
mostly with real production traffic.

In the test, 100 deposits of $50 gave a balance of $150, where $5,100 was
expected.

The cause was not the payment logic. It was that many requests used the same
data at the same moment.

## 2. Two ways to protect the data

How do you protect a row that many requests change? There are two answers,
and they have the same aim.

![Two ways to protect the data](recap-3-two-ways.svg)

- [Optimistic locking](/learn/the-data-layer/optimistic-locking) accepts that
  requests run at the same time. It handles a conflict only if one happens.
- [Pessimistic locking](/learn/the-data-layer/pessimistic-locking) prevents
  the conflict. It controls who can use the row.

Do not think "right" and "wrong" here. Think about the **assumption**. Do you
expect conflicts to be rare? Or do you expect them often?

The answer to that question usually tells you which tool fits. Architecture
is not a list of patterns to remember. It is to know your workload and to
select a design that fits it.

## 3. Each design has a price

No technique gives you full consistency, full throughput, no wait and
endless scale, all at the same time. Each one asks for a price.

![Each design has a price](recap-4-trade-offs.svg)

- With **optimistic locking**, the price is retries. Some requests must do
  their work again.
- With **pessimistic locking**, the price is waiting. One transaction works,
  and the others are in a line.

[The comparison](/learn/the-data-layer/optimistic-or-pessimistic) measured
this. With 200 requests on 200 different rows, the version check needed 58 ms
and the row lock 506 ms. With 200 requests on one row, the version check
finished 11, and the row lock finished all 200 in 4,875 ms.

> [!NOTE]
> The two tools give the same correctness. In each test, the balance was
> right. The trade is between retries and waiting, not between speed and
> correct money.

Good architects do not look for the perfect solution, because there is none.
They make a trade that they understand, and they know its results.

## 4. When the assumption breaks

Each solution stands on assumptions. Optimistic locking stands on one:
conflicts are rare.

Then one store becomes as large as McDonald's at lunch time. Hundreds of
payments arrive at almost the same moment, and all of them change one
balance row.

![When optimistic locking starts to lose](recap-5-limit.svg)

Conflicts are not the exception now. They are the normal case. The system
uses more time to find conflicts and to try again than to do payments.

Look at what did **not** fail. The database was correct. The application was
correct. The locking tool did what it was designed to do.

The problem was that each request needed the same row. That changes the
question:

> Not "how do I make the retries faster?"
> But "why do all these requests change the same row?"

## 5. The big change

Until this point, each solution accepted one thing: a store has one balance
row. The lessons only tried different ways to control who can use that row.

That was the wrong problem. The bottleneck was not optimistic locking, not
pessimistic locking, and not the database. It was that each request had to
fight for the same data.

![The big change: remove the hot row](recap-6-shift.svg)

[Balance sharding](/learn/the-data-layer/balance-sharding) keeps the balance
in many independent rows, and each payment writes to one of them. The lock
did not become faster. The retries did not become smarter. The **data
model** changed, and the contention went away.

With 100 shards, all 2,000 payments of the test were done, with 1.1 attempts
for each. With one row: 191 payments and 50 attempts for each.

> [!IMPORTANT]
> We did not make a better lock. We removed the reason that all the requests
> needed the same lock.

Two cautions from that lesson are also part of the story. Shards make the
payout harder, because a payout must lock all the shards of the store. And
almost all stores do not need shards at all. One row is the right design for
them.

## 6. How the question changes

At the start of this section, the questions were about tools. How do we stop
the lost update? Optimistic or pessimistic?

They are good questions. But an engineer with more experience does not stop
there. The questions change.

![How the question changes](recap-7-mindset.svg)

| Level | The question | The work |
| --- | --- | --- |
| Junior engineer | Which locking strategy do I use? | Fix the symptom |
| Senior engineer | Which price fits this workload: retries or waiting? | Compare the trade-offs |
| Staff engineer | Why do all these requests want the same row? | Remove the bottleneck |
| Architect | How do I design the data so that the bottleneck does not exist? | Design the data model again |

Databases, frameworks and languages will change. This way to think will not:
question the assumptions, find the real bottleneck, and change the design
when more tuning does not help.

> Great architects do not make locks smarter. They design systems where
> locks matter less.

## What you have now

![The data layer: complete](recap-8-complete.svg)

1. **The lost update.** Two valid requests, and money is missing with no
   error.
2. **Optimistic locking.** Find the conflict with a version number, and try
   again.
3. **Pessimistic locking.** Prevent the conflict with a row lock, and wait.
4. **Trade-offs.** Retries or waiting. The workload decides.
5. **The limit of optimistic locking.** On a hot row, the retries are the
   bottleneck.
6. **Balance sharding.** Divide the hot row, and write to one shard.

You now have a payment system that handles requests at the same time, keeps
the balance correct, and stays fast with heavy write traffic.

## What comes next

One question is still open. The balance is correct. But can you **prove** it?

An auditor asks you why the balance of a store is exactly this amount. Can
you show each payment that is part of it? Each debit and each credit? Can
you build the full history again, months or years later?

A balance cannot answer these questions. It is only a number.

The next section goes past balances, to one of the most important ideas in
financial systems: the **double-entry ledger**. Banks and payment companies
use it to keep a history that cannot be changed, where each transaction can
be traced and the numbers must add up.
