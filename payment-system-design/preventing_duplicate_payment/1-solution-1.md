# Solution 1: Check Recent Payments

This is the answer most candidates give — including experienced ones. It is not
a *bad* answer. It is a smart answer. It is just not a **complete** answer.

## Proposed Solution

> "Before processing the payment, I will check whether this user has already
> made a payment recently. If they have, I reject the second request.
> Otherwise, I continue."

- If a recent payment exists → reject the new request.
- If no recent payment exists → proceed with the charge.

At first glance this sounds perfectly reasonable.

## Sequence Diagram

```mermaid
sequenceDiagram
    actor User
    participant App as Mobile App
    participant API as Payment API
    participant DB as Database
    participant PSP as Payment Processor

    User->>App: Taps "Pay $50"
    App->>API: POST /payments
    API->>DB: Any payment by this user in the last minute?

    alt No rows returned
        DB-->>API: No recent payment
        API->>PSP: Charge $50
        PSP-->>API: Success
        API-->>App: 200 OK
    else Rows returned
        DB-->>API: Recent payment found
        API-->>App: 409 Conflict — recent payment detected
    end
```

## Database Query

Check whether the user has made a payment in the last 60 seconds.

```sql
SELECT *
FROM payments
WHERE user_id = :user_id
  AND created_at >= NOW() - INTERVAL '1 minute';
```

## In Code

```javascript
async function createPayment(userId, amount) {
  // Step 1: check
  const recent = await db.query(
    `SELECT * FROM payments
     WHERE user_id = $1
       AND created_at >= NOW() - INTERVAL '1 minute'`,
    [userId]
  );

  if (recent.rows.length > 0) {
    throw new ConflictError('Recent payment detected');
  }

  // Step 2: act
  const charge = await paymentProcessor.charge(userId, amount);
  return db.insertPayment(userId, amount, charge.id);
}
```

The logic is simple, clean, and easy to explain. Most developers would approve
this in code review without a second thought.

## Why This Is Dangerous

The bug is hiding **in the gap between the two steps** — checking the database
and creating the payment.

Everything works in testing. It breaks under real traffic, when multiple
requests arrive at the same time.

This design relies on a pattern that shows up everywhere in distributed systems:

> **Check, then act.**

The tiny gap between *checking* and *acting* is where things fall apart. The
next note walks through exactly how.

➡️ [Issues with Solution 1](1-solution-2-issue.md)
