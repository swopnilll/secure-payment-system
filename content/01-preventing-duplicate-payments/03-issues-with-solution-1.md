---
lede: The race window, and why a time-based rule blocks valid payments.
quiz:
  - q: Two requests both see "no payment found". Which one made a mistake?
    options:
      - Request A
      - Request B
      - Neither. Each decided correctly on what it saw, but they decided at the same time
    answer: 2
    why: Both read the database before either one wrote to it. That gap is the race window.
  - q: What is the second problem with a "no payments in the last 60 seconds" rule?
    options:
      - It is too slow
      - It rejects legitimate, separate payments
      - It needs Redis
    answer: 1
    why: A user who really wants to make two payments within a minute has the second one blocked. That is a false positive.
---

# Issues with Solution 1

Checking for a recent payment before processing another one has **two major
problems**.

## 1. Race Condition

The solution performs two separate operations:

1. Check whether a recent payment exists.
2. Process the payment and create the payment record.

The problem occurs when two requests arrive at almost the same time — the user
double-tapped, or the app retried because the network was slow.

### Example Timeline

| Time | Request A | Request B |
|---|---|---|
| T1 | Checks database → *no payment found* | |
| T2 | | Checks database → *no payment found* |
| T3 | Charges $50 | |
| T4 | | Charges another $50 |
| **Result** | **Customer charged $100 instead of $50** | |

```mermaid
sequenceDiagram
    participant A as Request A
    participant B as Request B
    participant DB as Database
    participant PSP as Payment Processor

    rect rgb(255, 235, 235)
    Note over A,DB: Race window — both read before either writes
    A->>DB: Any recent payment?
    DB-->>A: No payment found
    B->>DB: Any recent payment?
    DB-->>B: No payment found
    end

    A->>PSP: Charge $50
    B->>PSP: Charge $50
    Note over A,PSP: Customer charged $100
```

Both requests check the database **before either one creates a payment record**,
so both get the same answer: *no payment found*. Both proceed. Total charge:
$100.

### The Race Window

The **race window** is the gap between checking the database and writing the
payment.

What makes this so hard to spot is that **neither request did anything wrong**.
Each made the correct decision based on the information it had at that moment.
The problem is that they made those decisions *at the same time*.

- The code looks correct.
- The logic looks correct.
- It passes code review and it passes testing.
- Under concurrency, it breaks.

## 2. False Positives

The second problem is the opposite failure: the system rejects **legitimate**
payments.

Imagine a user genuinely wants to make two separate $50 payments:

- Buying two different products.
- Making two separate donations.
- Paying two different invoices.

The "no payments in the last 60 seconds" rule blocks the second payment even
though it is completely valid.

You have solved one problem by creating another — which is why this design is
not production-ready.

## Key Takeaways

- Checking for a recent payment does **not** prevent concurrent requests from
  both processing a payment.
- Two requests can read the database before either one writes.
- The gap between checking and acting is the **race window**, and that is where
  the bug lives.
- A time-based rule blocks legitimate, separate payments.
- A good solution must prevent duplicate payments **without** blocking valid
  ones.

This failure may work perfectly for weeks or months. It only shows up when
multiple requests arrive at the same time — and that is when customers start
getting charged twice.

Once you understand the root cause, you will start noticing **check-then-act**
in many other scenarios, not just payments.
