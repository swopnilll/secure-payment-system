---
title: "Two requests, one key: who waits?"
lede: Two requests insert the same key at the same moment. PostgreSQL makes the second one sleep. MongoDB refuses it at once.
quiz:
  - q: In PostgreSQL, request A has inserted a row but has not committed. When is the row written to the table?
    options:
      - At COMMIT
      - At once, marked with A's transaction, which is still in progress
      - Never, until B has finished
    answer: 1
    why: The row and its index entry are written by the INSERT. COMMIT only changes the status of the transaction.
  - q: What exactly is request B waiting for in PostgreSQL?
    options:
      - A lock on the whole table
      - A timer of a few seconds
      - A lock on A's transaction, which A holds until COMMIT or ROLLBACK
    answer: 2
    why: B cannot know whether the row will stay until A's transaction ends, so it waits for that transaction and nothing else.
  - q: While B waits in PostgreSQL, what happens in the Node.js server?
    options:
      - The whole server is blocked
      - Only B's handler is paused at its await, and other requests are served
      - B's handler polls the database every second
    answer: 1
    why: The query is one pending promise. The thread is free. B does keep one pool connection for the whole wait.
  - q: In MongoDB, with no transactions, B inserts an _id that A has just inserted. What does B get?
    options:
      - It waits until A has finished the payment
      - Error E11000 duplicate key, at once
      - A second document with the same _id
    answer: 1
    why: A's insert was saved as one complete step. The answer is already known, so there is nothing to wait for.
  - q: Why does the MongoDB version need a STARTED state, when the PostgreSQL version does not?
    options:
      - MongoDB has no unique keys
      - The key is visible to others before the payment is done, so they must be able to tell that it is not finished
      - MongoDB cannot store JSON
    answer: 1
    why: In PostgreSQL nobody can see the row until the whole payment is committed. In MongoDB the document is visible at once.
---

# Two Requests, One Key: Who Waits?

Request A inserts a key. A moment later request B inserts **the same key**.
The database must not accept both. But what does it do with B *while A is still
working*?

There are two possible answers: **make B wait**, or **refuse B at once**.
PostgreSQL does the first. MongoDB does the second. This lesson shows both.

The example is the idempotency key from
[Solution 3](/learn/preventing-duplicate-payments/solution-3-idempotency-keys-in-the-database),
but the mechanism is the same for any unique key.

## PostgreSQL: B waits

Both requests run this, each in its own transaction:

```sql
BEGIN;
INSERT INTO idempotency_keys (user_id, key, request_hash)
VALUES ('u_81', '7c9e6679-7425-40de-944b-e07fc1f90ae7', '9f2c…')
ON CONFLICT (user_id, key) DO NOTHING;
```

### Step 1: A inserts

![A's row and index entry are written at once, marked with transaction 754.](pg-1-uncommitted-row.svg)

### Step 2: B inserts the same key

![B finds A's entry, cannot decide, and goes to sleep in the queue for transaction 754.](pg-2-b-waits.svg)

### Step 3: A finishes

![COMMIT gives B 0 rows. ROLLBACK gives B 1 row.](pg-3-two-endings.svg)

Press play. Request A is on the left, request B on the right.

```flow
{
  "title": "PostgreSQL: A commits, so B inserts nothing",
  "actors": [
    { "id": "a", "label": "Request A", "icon": "server" },
    { "id": "db", "label": "PostgreSQL", "icon": "database" },
    { "id": "b", "label": "Request B", "icon": "server" }
  ],
  "steps": [
    { "title": "A starts a transaction.", "text": "PostgreSQL will give it a number when it first writes: 754.", "from": "a", "to": "db", "label": "BEGIN",
      "status": { "a": { "text": "In transaction", "tone": "info" } } },
    { "title": "A inserts the key.", "text": "The row and its index entry are written now, marked: transaction 754, in progress.", "from": "a", "to": "db", "label": "INSERT key",
      "status": { "db": { "text": "Row by txn 754, not committed", "tone": "warn" } } },
    { "title": "PostgreSQL answers: 1 row.", "text": "A owns the key. It goes off to charge the card.", "from": "db", "to": "a", "label": "1 row",
      "status": { "a": { "text": "Charging the card…", "tone": "info" } } },
    { "title": "B inserts the same key.", "text": "PostgreSQL finds A's index entry. Transaction 754 has not finished, so it cannot say yet whether this is a duplicate.", "from": "b", "to": "db", "label": "INSERT key",
      "status": { "b": { "text": "Waiting for the database", "tone": "warn" } } },
    { "title": "B goes to sleep.", "text": "B asks for the lock on transaction 754. A holds it. B's INSERT simply does not return.", "focus": ["db", "b"],
      "status": { "db": { "text": "B asleep, waits for txn 754", "tone": "warn" }, "b": { "text": "Asleep in the queue", "tone": "warn" } } },
    { "title": "A is still charging the card.", "text": "This can take seconds. B waits for all of it.", "focus": "a" },
    { "title": "A commits.", "text": "Transaction 754 is committed and its lock is released.", "from": "a", "to": "db", "label": "COMMIT",
      "status": { "db": { "text": "Txn 754 committed", "tone": "ok" }, "a": { "text": "Done", "tone": "ok" } } },
    { "title": "B wakes up: 0 rows.", "text": "The row is real, so this is a duplicate. ON CONFLICT DO NOTHING adds nothing.", "from": "db", "to": "b", "label": "0 rows",
      "status": { "b": { "text": "Awake: a duplicate", "tone": "info" } } },
    { "title": "B reads the row.", "from": "b", "to": "db", "label": "SELECT response" },
    { "title": "B returns the response that A saved.", "text": "One charge. B waited, but it did not have to ask twice.", "from": "db", "to": "b", "label": "saved response",
      "status": { "b": { "text": "Returns A's result", "tone": "ok" } } }
  ]
}
```

And the other ending:

```flow
{
  "title": "PostgreSQL: A rolls back, so B's insert goes in",
  "actors": [
    { "id": "a", "label": "Request A", "icon": "server" },
    { "id": "db", "label": "PostgreSQL", "icon": "database" },
    { "id": "b", "label": "Request B", "icon": "server" }
  ],
  "steps": [
    { "title": "A inserts the key inside a transaction.", "from": "a", "to": "db", "label": "BEGIN, INSERT key",
      "status": { "db": { "text": "Row by txn 755, not committed", "tone": "warn" }, "a": { "text": "Charging the card…", "tone": "info" } } },
    { "title": "B inserts the same key and goes to sleep.", "from": "b", "to": "db", "label": "INSERT key",
      "status": { "db": { "text": "B asleep, waits for txn 755", "tone": "warn" }, "b": { "text": "Asleep in the queue", "tone": "warn" } } },
    { "title": "A's charge fails.", "text": "The processor is down. A gives up on this attempt.", "focus": "a",
      "status": { "a": { "text": "Charge failed", "tone": "bad" } } },
    { "title": "A rolls back.", "text": "Transaction 755 is aborted. Its row is dead and its lock is released. The same happens if A's server dies.", "from": "a", "to": "db", "label": "ROLLBACK",
      "status": { "db": { "text": "Txn 755 aborted", "tone": "info" } } },
    { "title": "B wakes up: 1 row.", "text": "There is no duplicate any more, so B's own insert goes in.", "from": "db", "to": "b", "label": "1 row",
      "status": { "b": { "text": "Owns the key", "tone": "ok" }, "db": { "text": "Row by B, not committed", "tone": "warn" } } },
    { "title": "B runs the payment itself.", "focus": "b",
      "status": { "b": { "text": "Charging the card…", "tone": "info" } } }
  ]
}
```

### Where is B waiting?

Not in your code. B's `INSERT` is one query that has not returned yet.

![Node.js is free, one pool connection is taken, and B's PostgreSQL session is asleep.](pg-4-where-b-waits.svg)

By default the wait has no limit. Give it one:

```ts
await db.query('BEGIN');
await db.query(`SET LOCAL lock_timeout = '5s'`); // for this transaction only

try {
  const claim = await db.query(
    `INSERT INTO idempotency_keys (user_id, key, request_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, key) DO NOTHING`,
    [userId, idempotencyKey, requestHash],
  );
  // claim.rowCount: 1 = this request owns the key, 0 = a duplicate
} catch (err) {
  if ((err as { code?: string }).code === '55P03') {
    // B waited 5 seconds and A is still not finished.
    await db.query('ROLLBACK');
    return res.status(409).set('Retry-After', '5').json({ status: 'processing' });
  }
  throw err;
}
```

## MongoDB: B is refused at once

In MongoDB the usual design has **no multi-document transaction**. The key is
the document's `_id`, which is unique in every collection.

![A's insert is saved at once. B's insert fails immediately with E11000.](mongo-1-fail-fast.svg)

```flow
{
  "title": "MongoDB: B is refused at once and asks again",
  "actors": [
    { "id": "a", "label": "Request A", "icon": "server" },
    { "id": "db", "label": "MongoDB", "icon": "database" },
    { "id": "b", "label": "Request B", "icon": "server" }
  ],
  "steps": [
    { "title": "A inserts the key document.", "text": "One document, one step. It is saved now, with the state STARTED.", "from": "a", "to": "db", "label": "insertOne",
      "status": { "db": { "text": "Doc saved: STARTED", "tone": "warn" } } },
    { "title": "MongoDB answers: inserted.", "text": "A owns the key. It goes off to charge the card.", "from": "db", "to": "a", "label": "ok",
      "status": { "a": { "text": "Charging the card…", "tone": "info" } } },
    { "title": "B inserts the same _id.", "from": "b", "to": "db", "label": "insertOne" },
    { "title": "MongoDB refuses at once.", "text": "The document is already there, so the answer is known. B does not wait.", "from": "db", "to": "b", "label": "E11000 duplicate key",
      "status": { "b": { "text": "Refused", "tone": "bad" } } },
    { "title": "B reads the document.", "from": "b", "to": "db", "label": "findOne" },
    { "title": "It says STARTED.", "text": "Somebody is working on this payment. B answers 409: ask again in a moment.", "from": "db", "to": "b", "label": "STARTED",
      "status": { "b": { "text": "Answers 409", "tone": "warn" } } },
    { "title": "A finishes and saves the response.", "from": "a", "to": "db", "label": "updateOne",
      "status": { "db": { "text": "Doc: COMPLETED", "tone": "ok" }, "a": { "text": "Done", "tone": "ok" } } },
    { "title": "The app asks again. B inserts once more.", "text": "A new request with the same key, one second later.", "from": "b", "to": "db", "label": "insertOne",
      "status": { "b": { "text": "Second try", "tone": "info" } } },
    { "title": "Refused again, at once.", "from": "db", "to": "b", "label": "E11000 duplicate key" },
    { "title": "B reads the document: COMPLETED.", "text": "It returns the saved response. One charge.", "from": "db", "to": "b", "label": "COMPLETED + response",
      "status": { "b": { "text": "Returns A's result", "tone": "ok" } } }
  ]
}
```

```ts
import { MongoClient, MongoServerError } from 'mongodb';

type KeyDoc =
  | { _id: string; state: 'STARTED'; createdAt: Date }
  | { _id: string; state: 'COMPLETED'; createdAt: Date; httpStatus: number; body: Receipt };

const mongo = new MongoClient(process.env.MONGO_URL!);
const keys = mongo.db('shop').collection<KeyDoc>('idempotency_keys');

// _id is unique in every collection: MongoDB refuses a second document with the same _id.
// Old keys are removed by a TTL index:
//   await keys.createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 });

app.post('/payments', async (req, res) => {
  const idempotencyKey = req.header('Idempotency-Key');
  if (!idempotencyKey) {
    return res.status(400).json({ error: 'Idempotency-Key header is required' });
  }
  const _id = `${currentUserId(req)}:${idempotencyKey}`;

  try {
    // THE GUARD: one insert. It is saved at once, so there is nothing to wait for.
    await keys.insertOne({ _id, state: 'STARTED', createdAt: new Date() });
  } catch (err) {
    if (!(err instanceof MongoServerError) || err.code !== 11000) throw err;

    // E11000: the key is already there. MongoDB said so immediately.
    const saved = await keys.findOne({ _id });
    if (saved?.state === 'COMPLETED') {
      return res.status(saved.httpStatus).json(saved.body);
    }
    return res.status(409).set('Retry-After', '1').json({ status: 'processing' });
  }

  // Only one request for each key ever gets here.
  const { amount, currency } = req.body;
  let charge;
  try {
    charge = await processor.charge({ amount, currency, idempotencyKey });
  } catch {
    await keys.deleteOne({ _id, state: 'STARTED' }); // free the key for a retry
    return res.status(503).json({ error: 'Payment did not go through. Retry with the same key.' });
  }

  const body: Receipt = {
    status: 'succeeded',
    transactionId: charge.id,
    receiptUrl: charge.receiptUrl,
    amount,
    currency,
  };
  await keys.updateOne(
    { _id, state: 'STARTED' },
    { $set: { state: 'COMPLETED', httpStatus: 200, body } },
  );
  return res.status(200).json(body);
});
```

This is the same shape as the
[Redis solution](/learn/preventing-duplicate-payments/solution-2-idempotency-keys-with-redis):
an atomic "create if absent", a `STARTED` state, and `409` for the request that
lost. `insertOne` on a unique `_id` plays the part of `SET ... NX`.

> [!WARNING]
> If A's server dies, the document stays `STARTED`. Nothing rolls it back. It
> needs the age check from
> [When the server crashes mid-payment](/learn/preventing-duplicate-payments/when-the-server-crashes-mid-payment).

### And with MongoDB transactions?

MongoDB also has multi-document transactions (on a replica set). What B gets
then depends on whether B is in a transaction too.

![Three cases: refused at once, write conflict and retry, or wait.](mongo-2-three-cases.svg)

The times in the picture come from one run on MongoDB 7. They show the kind of
behaviour, not a promise about speed.

## Side by side

![PostgreSQL and MongoDB compared, row by row.](compare.svg)

## Key takeaways

- A unique key means the database must give one of two requests a "no". The
  real question is **when** it gives that answer.
- **PostgreSQL waits.** The first row is written at once but is not official.
  The second writer sleeps on the first one's transaction, and gets its answer
  when that transaction ends.
- **MongoDB answers at once.** A single-document insert is finished the moment
  it runs, so the second writer gets `E11000` immediately. Your code handles
  the "in progress" case with a state field.
- Waiting costs a connection for each waiter. Failing fast costs a retry. Both
  are correct. Know which one your database does.
