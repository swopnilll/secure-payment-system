---
title: "Solution 3: Idempotency keys in the database"
lede: The same key, stored in a table. The primary key refuses duplicates and a transaction makes the writes all-or-nothing.
quiz:
  - q: What stops two requests from both inserting the same idempotency key?
    options:
      - A Redis lock taken before the insert
      - The primary key on the table
      - A check in the application code
    answer: 1
    why: The database allows each (user_id, key) pair once. No extra checking code is needed.
  - q: Request A has inserted the key but has not committed. Request B inserts the same key. What happens to B?
    options:
      - B gets an error at once
      - B's insert succeeds and both charge the card
      - B waits until A commits or rolls back
    answer: 2
    why: The database holds B's insert until A finishes. If A commits, B inserts nothing and returns A's saved response. If A rolls back, B's insert succeeds.
  - q: Which UUID does the database create?
    options:
      - The payment ID
      - The idempotency key
      - Both
    answer: 0
    why: The app creates the idempotency key, because only the app knows that two requests are the same purchase. The database creates the payment ID when it inserts the row.
  - q: Why must BEGIN and COMMIT run on one client taken from the pool?
    options:
      - It is faster
      - A transaction lives on one connection, and the pool can give each query a different one
      - The pool does not support INSERT
    answer: 1
    why: If BEGIN runs on one connection and the INSERT on another, the INSERT is not inside the transaction.
  - q: When is the database the better choice than Redis for idempotency keys?
    options:
      - When speed matters more than anything else
      - When there is no database
      - When losing a record after a crash is not acceptable
    answer: 2
    why: A committed row survives a crash. Redis is faster, but a key can be lost before it reaches disk.
---

# Solution 3: Idempotency Keys in the Database

Redis keeps its data in memory. If it restarts before a key reaches disk, the
key is gone and a retry charges the customer again. For many systems that risk
is acceptable. For money, often it is not.

This lesson stores the key in the database, next to the payment itself.

## Start in the app

The key is not created when the user opens the cart. It is created on the
**ready-to-pay** screen, when the order is final.

![Cart, ready to pay, paying, and the API call.](db-1-app-screens.svg)

```tsx
function ReviewAndPay({ order }: { order: Order }) {
  // The order is final on this screen, so the intent to pay starts here.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  async function onPay() {
    setPaying(true); // screen 3: "Processing payment"
    try {
      setReceipt(await pay(order, idempotencyKey)); // POST /payments, with retries
    } finally {
      setPaying(false);
    }
  }

  if (receipt) return <ReceiptScreen receipt={receipt} />;
  if (paying) return <ProcessingScreen />;
  return <button onClick={onPay}>Pay now</button>;
}
```

`pay()` is the function from [the last lesson](05-solution-2-idempotency-keys-with-redis.md).
The app does not change. Only the server does.

## The table

![The idempotency_keys table. The primary key refuses a second row.](db-2-table.svg)

```sql
CREATE TABLE idempotency_keys (
  user_id       text        NOT NULL,
  key           uuid        NOT NULL,              -- made by the app
  request_hash  text        NOT NULL,              -- what was asked for
  status_code   int,                               -- the saved response...
  response_body jsonb,                             -- ...filled in before COMMIT
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)                       -- the database refuses a second row
);

CREATE TABLE payments (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(), -- made by the database
  user_id             text        NOT NULL,
  amount_cents        int         NOT NULL,
  currency            text        NOT NULL,
  processor_charge_id text        NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
```

## How the transaction starts

A transaction lives on **one connection**. Take one client from the pool, and
use it for every query until the end.

```ts
const db = await pool.connect();   // 1. one connection, for this request only
try {
  await db.query('BEGIN');         // 2. the transaction starts here
  // ... every query below uses db, not pool ...
  await db.query('COMMIT');        // 3. everything becomes real together
} catch {
  await db.query('ROLLBACK');      //    or nothing does
} finally {
  db.release();                    // 4. give the connection back
}
```

> [!WARNING]
> Do not write `pool.query('BEGIN')`. The pool can give every query a different
> connection, so the `INSERT` that follows would run outside the transaction.

![After COMMIT all three writes exist. After ROLLBACK none of them do.](db-4-all-or-nothing.svg)

Press play. This is the lost response from the first lesson again.

```flow
{
  "title": "A lost response: the retry finds the committed row",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "db", "label": "Database", "icon": "database" },
    { "id": "psp", "label": "Payment processor", "icon": "bank" }
  ],
  "steps": [
    { "title": "The user taps Pay $50 on the ready-to-pay screen.", "text": "The key was made when this screen opened.", "focus": "phone",
      "status": { "phone": { "text": "Key 7c9e…0ae7", "tone": "info" } } },
    { "title": "The request reaches the API, with its key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "api": { "text": "Processing", "tone": "info" } } },
    { "title": "The API starts a transaction.", "text": "It takes one connection from the pool and sends BEGIN.", "from": "api", "to": "db", "label": "BEGIN",
      "status": { "db": { "text": "Transaction open", "tone": "info" } } },
    { "title": "The API inserts the key.", "text": "The key is new, so the insert adds 1 row. Nobody else can see the row yet.", "from": "api", "to": "db", "label": "INSERT key",
      "status": { "db": { "text": "Key row, not committed", "tone": "warn" } } },
    { "title": "The processor charges $50.", "from": "api", "to": "psp", "label": "Charge $50", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" } } },
    { "title": "Success comes back to the API.", "from": "psp", "to": "api", "label": "Success" },
    { "title": "The API inserts the payment.", "text": "The database creates the payment ID and returns it.", "from": "api", "to": "db", "label": "INSERT payment" },
    { "title": "The API saves the response on the key row.", "from": "api", "to": "db", "label": "UPDATE key" },
    { "title": "COMMIT.", "text": "The key, the payment and the response are on disk together.", "from": "api", "to": "db", "label": "COMMIT",
      "status": { "db": { "text": "Committed", "tone": "ok" }, "api": { "text": "Payment succeeded", "tone": "ok" } } },
    { "title": "The response never arrives.", "text": "The network dropped.", "from": "api", "to": "phone", "label": "200 OK", "lost": true,
      "status": { "phone": { "text": "Still spinning…", "tone": "warn" } } },
    { "title": "The app retries with the same key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Retrying", "tone": "warn" }, "api": { "text": "Checking the key", "tone": "info" } } },
    { "title": "The API inserts the key again.", "text": "The row already exists. The insert adds 0 rows.", "from": "api", "to": "db", "label": "INSERT key" },
    { "title": "The API reads the saved response.", "text": "The payment is already done. There is nothing to charge.", "from": "db", "to": "api", "label": "saved response",
      "status": { "api": { "text": "Replaying", "tone": "ok" } } },
    { "title": "The phone gets the original receipt.", "text": "The processor was not called a second time.", "from": "api", "to": "phone", "label": "200 OK (saved)",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" }, "api": { "text": "One payment", "tone": "ok" } } }
  ]
}
```

## The INSERT is the lock

With Redis, a second request got `409` while the first one was still working.
Here it is simpler: the second request **waits**.

![Request B's INSERT waits for request A, then finds the saved response.](db-3-insert-is-the-lock.svg)

How the database holds B is explained step by step in
[Two requests, one key: who waits?](/learn/database-basics/two-requests-one-key)

```flow
{
  "title": "A double tap: request B waits for request A",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "db", "label": "Database", "icon": "database" },
    { "id": "psp", "label": "Payment processor", "icon": "bank" }
  ],
  "steps": [
    { "title": "The user double-taps Pay. Tap 1 reaches the API.", "text": "This is request A.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "api": { "text": "Request A", "tone": "info" } } },
    { "title": "A starts a transaction and inserts the key.", "text": "The insert adds 1 row. A now holds that row.", "from": "api", "to": "db", "label": "A: INSERT key",
      "status": { "db": { "text": "A holds the key row", "tone": "warn" } } },
    { "title": "Tap 2 reaches the API.", "text": "This is request B. Same order, same key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "api": { "text": "A working, B arrives", "tone": "info" } } },
    { "title": "B inserts the same key.", "text": "Same primary key. The database makes B wait until A finishes.", "from": "api", "to": "db", "label": "B: INSERT key",
      "status": { "db": { "text": "B is waiting", "tone": "warn" } } },
    { "title": "A charges $50.", "text": "B is still waiting. It cannot reach the processor.", "from": "api", "to": "psp", "label": "Charge $50", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" } } },
    { "title": "Success comes back to the API.", "from": "psp", "to": "api", "label": "Success" },
    { "title": "A saves the payment and the response, then commits.", "from": "api", "to": "db", "label": "A: COMMIT",
      "status": { "db": { "text": "Committed", "tone": "ok" } } },
    { "title": "B's insert returns: 0 rows.", "text": "A committed, so B adds nothing. B reads the response that A saved.", "from": "db", "to": "api", "label": "B: 0 rows",
      "status": { "api": { "text": "B reads A's result", "tone": "ok" } } },
    { "title": "Tap 1 gets its receipt.", "from": "api", "to": "phone", "label": "200 OK",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" } } },
    { "title": "Tap 2 gets the same receipt.", "text": "Two taps, two requests, one charge. No 409 and no asking again.", "from": "api", "to": "phone", "label": "200 OK (same)",
      "status": { "api": { "text": "One payment", "tone": "ok" } } }
  ]
}
```

## The code

```ts
import express from 'express';
import { createHash } from 'node:crypto';
import { Pool } from 'pg';

type Receipt = {
  status: 'succeeded';
  transactionId: string;
  receiptUrl: string;
  amount: number; // in cents
  currency: string;
};

// Not shown: currentUserId(req) reads the user from the session,
// and processor is the client for your payment provider.
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const app = express();
app.use(express.json());

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

app.post('/payments', async (req, res) => {
  const idempotencyKey = req.header('Idempotency-Key');
  if (!idempotencyKey || !UUID.test(idempotencyKey)) {
    return res.status(400).json({ error: 'Idempotency-Key header must be a UUID' });
  }
  const userId = currentUserId(req);
  const { orderId, amount, currency } = req.body;
  const requestHash = createHash('sha256')
    .update(JSON.stringify({ orderId, amount, currency }))
    .digest('hex');

  // One connection for the whole transaction.
  const db = await pool.connect();
  try {
    await db.query('BEGIN');

    // THE GUARD: the primary key lets only one transaction insert this row.
    const claim = await db.query(
      `INSERT INTO idempotency_keys (user_id, key, request_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, key) DO NOTHING`,
      [userId, idempotencyKey, requestHash],
    );

    if (claim.rowCount === 0) {
      // SEEN BEFORE: the row is already there. Return what it holds.
      const { rows } = await db.query(
        `SELECT request_hash, status_code, response_body
           FROM idempotency_keys
          WHERE user_id = $1 AND key = $2`,
        [userId, idempotencyKey],
      );
      await db.query('COMMIT');
      const saved = rows[0];
      if (saved.request_hash !== requestHash) {
        return res.status(422).json({ error: 'This key was used for a different request' });
      }
      return res.status(saved.status_code).json(saved.response_body);
    }

    // NEW REQUEST: only one transaction for each key ever gets here.
    const charge = await processor.charge({ amount, currency, idempotencyKey });

    const payment = await db.query(
      `INSERT INTO payments (user_id, amount_cents, currency, processor_charge_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id`, // the database made this UUID
      [userId, amount, currency, charge.id],
    );

    const body: Receipt = {
      status: 'succeeded',
      transactionId: payment.rows[0].id,
      receiptUrl: charge.receiptUrl,
      amount,
      currency,
    };
    await db.query(
      `UPDATE idempotency_keys
          SET status_code = 200, response_body = $3
        WHERE user_id = $1 AND key = $2`,
      [userId, idempotencyKey, JSON.stringify(body)],
    );

    await db.query('COMMIT'); // key, payment and response become real together
    return res.status(200).json(body);
  } catch {
    await db.query('ROLLBACK'); // none of it happened: the key is free again
    return res.status(503).json({ error: 'Payment did not go through. Retry with the same key.' });
  } finally {
    db.release();
  }
});
```

### Reading the code

1. **The transaction starts first.** `pool.connect()`, then `BEGIN`. Nothing is
   written and no money moves before that.
2. **The guard is one INSERT.** `ON CONFLICT ... DO NOTHING` means: if the row
   exists, add nothing and do not raise an error. `rowCount` tells us which
   case we are in: `1` is a new request, `0` is a repeat.
3. **Why not a plain INSERT?** A plain `INSERT` of a duplicate raises a
   unique-violation error, and in Postgres an error stops the whole
   transaction. `ON CONFLICT DO NOTHING` keeps the transaction usable.
4. **A repeat returns the stored row.** A committed row always has its
   response, because both were committed together. That is why this table
   needs no `STARTED` state.
5. **The request hash.** The same key with a different body gets `422`, not
   the receipt of the earlier request.
6. **Any error rolls everything back.** The key row disappears with the rest,
   so the next retry is a new request. No `FAILED` state either.

## Where each UUID is made

There are two UUIDs in this design. They are made in different places, for
different reasons.

![The app makes the idempotency key. The database makes the payment ID.](db-5-two-uuids.svg)

The database makes the payment ID through the column default. The code never
sends an `id`; it asks for the new one back:

```sql
-- in the table
id uuid PRIMARY KEY DEFAULT gen_random_uuid()

-- in the handler
INSERT INTO payments (user_id, amount_cents, currency, processor_charge_id)
VALUES ('u_81', 5000, 'usd', 'ch_3Pq')
RETURNING id;   -- 6b483b56-e396-4295-a2da-50fffa528e67
```

`gen_random_uuid()` is built into Postgres 13 and later. It returns a version 4
UUID, the same kind that `crypto.randomUUID()` makes in the app.

## When the charge fails

The processor is down. Watch what `ROLLBACK` does to the key.

```flow
{
  "title": "The processor is down: ROLLBACK frees the key",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "db", "label": "Database", "icon": "database" },
    { "id": "psp", "label": "Payment processor", "icon": "bank" }
  ],
  "steps": [
    { "title": "The request reaches the API, with its key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Waiting…", "tone": "info" }, "api": { "text": "Processing", "tone": "info" } } },
    { "title": "The API starts a transaction and inserts the key.", "from": "api", "to": "db", "label": "BEGIN, INSERT key",
      "status": { "db": { "text": "Key row, not committed", "tone": "warn" } } },
    { "title": "The API asks the processor to charge $50.", "from": "api", "to": "psp", "label": "Charge $50",
      "status": { "psp": { "text": "Down", "tone": "bad" } } },
    { "title": "The processor refuses.", "text": "It is unavailable. No money moved.", "from": "psp", "to": "api", "label": "Error: unavailable",
      "status": { "api": { "text": "Charge failed", "tone": "bad" } } },
    { "title": "ROLLBACK.", "text": "The key row is removed as if it was never written. There is no FAILED state to store.", "from": "api", "to": "db", "label": "ROLLBACK",
      "status": { "db": { "text": "No rows", "tone": "info" } } },
    { "title": "The app is told to retry.", "from": "api", "to": "phone", "label": "503: retry",
      "status": { "phone": { "text": "Retrying", "tone": "warn" } } },
    { "title": "The app retries with the same key.", "text": "A few seconds later. The processor is up again.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "api": { "text": "Processing", "tone": "info" }, "psp": { "text": "Up again", "tone": "info" } } },
    { "title": "The key inserts again.", "text": "The first attempt left nothing behind, so this is a new request.", "from": "api", "to": "db", "label": "BEGIN, INSERT key",
      "status": { "db": { "text": "Key row, not committed", "tone": "warn" } } },
    { "title": "The processor charges $50.", "from": "api", "to": "psp", "label": "Charge $50", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" } } },
    { "title": "Success comes back to the API.", "from": "psp", "to": "api", "label": "Success" },
    { "title": "The API saves everything and commits.", "from": "api", "to": "db", "label": "COMMIT",
      "status": { "db": { "text": "Committed", "tone": "ok" } } },
    { "title": "The phone gets its receipt.", "text": "Two attempts, one charge.", "from": "api", "to": "phone", "label": "200 OK",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" }, "api": { "text": "One payment", "tone": "ok" } } }
  ]
}
```

## Redis or the database?

Both solutions work. Neither is "better". The question is which trade-off fits
the system.

![Redis and a SQL database compared, row by row.](db-6-redis-vs-sql.svg)

Rows in a table do not expire. Delete the old ones on a schedule:

```sql
DELETE FROM idempotency_keys
WHERE created_at < now() - interval '24 hours';
```

## What this does not solve yet

A rollback undoes our rows. It cannot undo a charge.

- The server charges the card, and then **crashes before COMMIT**. The
  database rolls back, so there is no key and no payment row. The customer has
  paid, and a retry looks like a new request.
- The transaction stays open while the API waits for the processor. A slow
  processor means many open transactions and a busy connection pool.

No success, no failure, only silence. That is the next lesson.
