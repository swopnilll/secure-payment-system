---
title: "Solution 2: Idempotency keys with Redis"
lede: One key for every intent to pay, and one Redis command that lets only one request through.
quiz:
  - q: When should the app create a new idempotency key?
    options:
      - Every time the user taps Pay
      - Every time a request is sent, retries included
      - Once for each purchase the user wants to make
    answer: 2
    why: The key names the intent to pay. A double tap or a retry is the same intent, so it must carry the same key.
  - q: Why does SET with NX not have the race from Solution 1?
    options:
      - Redis is faster than a database
      - The check and the write are one command, so there is no gap between them
      - Redis keeps the key for 24 hours
    answer: 1
    why: Solution 1 used two commands, and a second request could run between them. SET NX does both in one step.
  - q: A request arrives and its key is in the STARTED state. What does the API send back?
    options:
      - 409 Conflict, because another request is still processing this payment
      - 200 OK with an empty body
      - It charges the card again
    answer: 0
    why: STARTED means another request owns the key right now. The client waits a moment and asks again with the same key.
  - q: Why does the server save the whole response and not only an "already paid" flag?
    options:
      - It uses less memory
      - Redis cannot store flags
      - So that a retry gets back exactly what the first request got
    answer: 2
    why: The app expects a transaction ID and a receipt link. With the full response saved, it cannot tell a retry from the first request.
---

# Solution 2: Idempotency Keys with Redis

Solution 1 broke because two requests could both check the database before
either one wrote to it. This lesson removes that gap.

## What "idempotent" means

An operation is **idempotent** if doing it many times has the same effect as
doing it once. In maths: `f(f(x)) = f(x)`.

> [!ANALOGY]
> A lift button. Press it once and the lift comes. Press it five more times and
> still one lift comes.

| HTTP method | Idempotent? | Why |
|---|---|---|
| `GET` | Yes | Reading twice changes nothing |
| `PUT` | Yes | Writing the same value twice leaves the same value |
| `DELETE` | Yes | Delete twice: the resource is still just gone |
| `POST` | **No** | Each call creates something new: a second payment |

`POST /payments` is not idempotent by nature. We have to make it so.

## The contract: one key for every intent to pay

The client and the server agree on one rule.

- **The client** attaches a unique key to every payment it wants to make.
- **The server** promises that one key never creates more than one payment.

![The checkout screen creates the key once and sends it in the Idempotency-Key header.](idem-1-intent-screen.svg)

The key is created for the **intent**, not for the tap.

![A double tap and a retry reuse the key. A new order gets a new key.](idem-2-intent-not-tap.svg)

The third card is the false positive from Solution 1, now fixed: two real
purchases have two keys, so both go through.

### In the app

```tsx
function Checkout({ order }: { order: Order }) {
  // Created once, when the checkout for this order opens.
  // Re-renders, double taps and retries all reuse it.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  return <button onClick={() => pay(order, idempotencyKey)}>Pay now</button>;
}
```

```ts
export async function pay(order: Order, idempotencyKey: string): Promise<Receipt> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch('/payments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey, // the same key on every attempt
      },
      body: JSON.stringify({ orderId: order.id, amount: order.total, currency: 'usd' }),
    }).catch(() => null); // null: the network dropped

    if (res?.ok) return res.json();

    const retriable = !res || res.status === 409 || res.status >= 500;
    if (!retriable) throw new Error(`Payment rejected: ${res.status}`);
    await sleep(1000 * 2 ** attempt); // wait 1s, 2s, 4s, 8s
  }
  throw new Error('Payment status unknown. Ask the user to check their orders.');
}
```

> [!TIP]
> If a payment attempt must survive an app restart, save the key next to the
> pending order. A key that lives only in memory is lost when the app closes.

## How is the key unique?

`crypto.randomUUID()` returns a **version 4 UUID**: 128 bits, of which 122 are
random.

![A version 4 UUID has 122 random bits.](idem-3-uuid.svg)

Three things make it safe:

1. **The numbers are too big to collide.** No central counter and no server
   round trip are needed. Every phone can make its own keys.
2. **The randomness is secure.** `crypto.randomUUID()` reads from the operating
   system's secure random generator. Do not build keys from `Math.random()` or
   from the time.
3. **The server adds the user.** The Redis key is `idem:{userId}:{key}`, so one
   user's key can never touch another user's payment.

> [!WARNING]
> A client bug can send the same key with a *different* amount. Save a hash of
> the request body with the key, and reject a mismatch with `422`. Do not return
> the old response for a different request.

## Every key has a state

The server tracks each key. It is always in exactly one of three states.

![The three states of a key, and what a second request gets in each one.](idem-4-states.svg)

The same picture as an [XState](https://stately.ai/docs) machine:

```ts
import { setup, getNextSnapshot } from 'xstate';

export type KeyState = 'STARTED' | 'COMPLETED' | 'FAILED';

type KeyEvent =
  | { type: 'CHARGE_SUCCEEDED' }
  | { type: 'CHARGE_FAILED' } // a temporary error: timeout, processor down
  | { type: 'RETRY' };        // the same key arrives again

export const keyMachine = setup({
  types: { events: {} as KeyEvent },
}).createMachine({
  id: 'idempotencyKey',
  initial: 'STARTED', // entered only by winning SET NX
  states: {
    STARTED: {
      on: { CHARGE_SUCCEEDED: 'COMPLETED', CHARGE_FAILED: 'FAILED' },
    },
    COMPLETED: { type: 'final' }, // no way out: the payment never runs again
    FAILED: {
      on: { RETRY: 'STARTED' },
    },
  },
});

export function next(state: KeyState, event: KeyEvent): KeyState {
  const from = keyMachine.resolveState({ value: state });
  return getNextSnapshot(keyMachine, from, event).value as KeyState;
}

next('STARTED', { type: 'CHARGE_SUCCEEDED' }); // 'COMPLETED'
next('FAILED', { type: 'RETRY' });             // 'STARTED'
next('COMPLETED', { type: 'RETRY' });          // 'COMPLETED': a retry changes nothing
```

The machine is the specification. The state itself is stored in Redis, because
every API server must see the same value.

## One winner: SET with NX

This is the Redis command that replaces "check, then act":

```bash
SET idem:u_81:7c9e6679-7425-40de-944b-e07fc1f90ae7 STARTED NX EX 60
```

- `NX`: create the key **only if it does not exist**. Redis answers `OK` if it
  created the key and `nil` if the key was already there.
- `EX 60`: delete the key after 60 seconds if nobody updates it. A server that
  crashes in the middle of a payment cannot block the key for ever.

This is the operation people call **SETNX**. The old `SETNX` command still
exists, but `SET ... NX` also sets the expiry in the same step.

![Check-then-act has a gap between two commands. SET NX has no gap.](idem-5-check-vs-setnx.svg)

Press play. This is the double tap from [Issues with Solution 1](03-issues-with-solution-1.md), now with a key.

```flow
{
  "title": "A double tap: two requests, one key",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "redis", "label": "Redis", "icon": "database" },
    { "id": "psp", "label": "Payment processor", "icon": "bank" }
  ],
  "steps": [
    { "title": "The checkout screen opens.", "text": "The app creates one key for this order. Nothing has been sent yet.", "focus": "phone",
      "status": { "phone": { "text": "Key 7c9e…0ae7", "tone": "info" } } },
    { "title": "The user double-taps Pay. Tap 1 reaches the API.", "text": "This is request A. It carries the key in a header.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "api": { "text": "Request A", "tone": "info" } } },
    { "title": "Request A asks Redis to create the key.", "text": "Create it only if it does not exist. It does not exist, so Redis creates it.", "from": "api", "to": "redis", "label": "SET key NX",
      "status": { "redis": { "text": "STARTED", "tone": "warn" } } },
    { "title": "Redis answers OK. Request A owns the key.", "text": "Only one request can ever get this answer for this key.", "from": "redis", "to": "api", "label": "OK",
      "status": { "api": { "text": "A owns the key", "tone": "ok" } } },
    { "title": "Tap 2 reaches the API.", "text": "This is request B, a few milliseconds later. Same order, same key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "api": { "text": "A working, B arrives", "tone": "info" } } },
    { "title": "Request B asks Redis to create the same key.", "text": "The key is already there. There was no gap for B to slip through.", "from": "api", "to": "redis", "label": "SET key NX" },
    { "title": "Redis answers nil. Request B stops.", "text": "B reads the key, sees STARTED, and knows another request is at work.", "from": "redis", "to": "api", "label": "nil",
      "status": { "api": { "text": "B refused", "tone": "warn" } } },
    { "title": "B gets 409 Conflict.", "text": "No charge was made for B. The app waits and asks again later with the same key.", "from": "api", "to": "phone", "label": "409 Conflict",
      "status": { "phone": { "text": "Tap 2: wait", "tone": "warn" } } },
    { "title": "Request A charges $50.", "text": "Only the owner of the key reaches the payment processor.", "from": "api", "to": "psp", "label": "Charge $50", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" }, "api": { "text": "A charging", "tone": "info" } } },
    { "title": "Success comes back to the API.", "from": "psp", "to": "api", "label": "Success" },
    { "title": "A saves the full response in Redis.", "text": "The key moves from STARTED to COMPLETED and now holds the receipt.", "from": "api", "to": "redis", "label": "save response",
      "status": { "redis": { "text": "COMPLETED + receipt", "tone": "ok" } } },
    { "title": "The phone gets its receipt.", "text": "Two taps, two requests, one charge.", "from": "api", "to": "phone", "label": "200 OK",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" }, "api": { "text": "One payment", "tone": "ok" } } }
  ]
}
```

## The code

```ts
import express from 'express';
import { createClient } from 'redis';

type Receipt = {
  status: 'succeeded';
  transactionId: string;
  receiptUrl: string;
  amount: number; // in cents
  currency: string;
};
type KeyRecord =
  | { state: 'STARTED' }
  | { state: 'FAILED' }
  | { state: 'COMPLETED'; httpStatus: number; body: Receipt };

// Not shown: currentUserId(req) reads the user from the session,
// and processor is the client for your payment provider.
const redis = createClient({ url: process.env.REDIS_URL });
const app = express();
app.use(express.json());

const LOCK_SECONDS = 60;           // how long one attempt may hold the key
const KEEP_SECONDS = 60 * 60 * 24; // how long a finished result is replayed

const STARTED = JSON.stringify({ state: 'STARTED' });
const FAILED = JSON.stringify({ state: 'FAILED' });

// FAILED -> STARTED, only if the key still says FAILED. One step inside Redis.
const CLAIM_RETRY = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  end
  return false`;

app.post('/payments', async (req, res) => {
  const idempotencyKey = req.header('Idempotency-Key');
  if (!idempotencyKey) {
    return res.status(400).json({ error: 'Idempotency-Key header is required' });
  }

  // Who is paying + which intent to pay.
  const cacheKey = `idem:${currentUserId(req)}:${idempotencyKey}`;

  // ATOMIC: create the key only if it does not exist yet.
  const won = await redis.set(cacheKey, STARTED, { NX: true, EX: LOCK_SECONDS });

  if (won === null) {
    // DISPATCH: another request created this key first. What state is it in?
    const raw = await redis.get(cacheKey);
    const record: KeyRecord | null = raw ? JSON.parse(raw) : null;

    if (record?.state === 'COMPLETED') {
      return res.status(record.httpStatus).json(record.body); // the same response as the first time
    }
    if (record?.state === 'FAILED') {
      const claimed = await redis.eval(CLAIM_RETRY, {
        keys: [cacheKey],
        arguments: [FAILED, STARTED, String(LOCK_SECONDS)],
      });
      if (!claimed) return res.status(409).json({ error: 'Payment is still processing' });
      // This request won the retry. It continues to the charge below.
    } else {
      return res.status(409).json({ error: 'Payment is still processing' });
    }
  }

  // Only one request for each key ever gets here.
  const { amount, currency } = req.body;
  let charge;
  try {
    charge = await processor.charge({ amount, currency, idempotencyKey });
  } catch {
    await redis.set(cacheKey, FAILED, { EX: KEEP_SECONDS });
    return res.status(503).json({ error: 'Payment did not go through. Retry with the same key.' });
  }

  const body: Receipt = {
    status: 'succeeded',
    transactionId: charge.id,
    receiptUrl: charge.receiptUrl,
    amount,
    currency,
  };
  const done: KeyRecord = { state: 'COMPLETED', httpStatus: 200, body };
  await redis.set(cacheKey, JSON.stringify(done), { EX: KEEP_SECONDS });
  return res.status(200).json(body);
});
```

### Reading the code

1. **Where the key comes from.** `req.header('Idempotency-Key')`. The server
   does **not** make the key. It is the UUID the app created on the checkout
   screen. No key, no payment: `400`.
2. **How the Redis key is built.** `idem:` + the user + the client's UUID. The
   user comes from the session, never from the request body. The `idem:` prefix
   keeps these keys apart from everything else in Redis.
3. **Atomic.** `redis.set(..., { NX: true, EX })` is the one line that replaces
   the broken check-then-act. `'OK'` means this request won. `null` means the
   key already existed.
4. **Dispatch.** When the request did not win, it reads the state. `COMPLETED`
   replays the saved response. `STARTED` returns `409`. `FAILED` tries to take
   the key over.
5. **The retry must win atomically too.** Two retries can both see `FAILED`. A
   plain "read, then write" would be the same race again. `CLAIM_RETRY` is a
   small script that Redis runs as a single step, so only one retry gets the key.
6. **The processor gets the key as well.** `processor.charge({ ..., idempotencyKey })`.
   If our lock expires while a charge is still running, the processor is the
   second line of defence.

> [!NOTE]
> A declined card is not a temporary error. Save it as `COMPLETED` with its
> `402` response, so that a retry gets the same decline and not a second attempt.

## The lost response, with a key

This is the failure from the first lesson: the charge succeeds and the response
is lost. Watch what the retry gets this time.

```flow
{
  "title": "A lost response, then a retry with the same key",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "redis", "label": "Redis", "icon": "database" },
    { "id": "psp", "label": "Payment processor", "icon": "bank" }
  ],
  "steps": [
    { "title": "The user taps Pay $50.", "text": "One tap. The app shows a spinner.", "focus": "phone",
      "status": { "phone": { "text": "Waiting…", "tone": "info" } } },
    { "title": "The request reaches the API, with its key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "api": { "text": "Processing", "tone": "info" } } },
    { "title": "Redis creates the key.", "text": "It did not exist, so this request owns it.", "from": "api", "to": "redis", "label": "SET key NX",
      "status": { "redis": { "text": "STARTED", "tone": "warn" } } },
    { "title": "The processor charges $50.", "from": "api", "to": "psp", "label": "Charge $50", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" } } },
    { "title": "Success comes back to the API.", "from": "psp", "to": "api", "label": "Success" },
    { "title": "The API saves the full response in Redis.", "text": "The receipt is stored under the key before anything is sent to the phone.", "from": "api", "to": "redis", "label": "save response",
      "status": { "redis": { "text": "COMPLETED + receipt", "tone": "ok" }, "api": { "text": "Payment succeeded", "tone": "ok" } } },
    { "title": "The response never arrives.", "text": "The network dropped, exactly as in the first lesson.", "from": "api", "to": "phone", "label": "200 OK", "lost": true,
      "status": { "phone": { "text": "Still spinning…", "tone": "warn" } } },
    { "title": "The app retries with the same key.", "text": "Same order, same intent, so the same key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Retrying", "tone": "warn" }, "api": { "text": "Checking the key", "tone": "info" } } },
    { "title": "The API asks Redis to create the key again.", "text": "The key exists, so Redis refuses. The API reads what is stored there.", "from": "api", "to": "redis", "label": "SET key NX" },
    { "title": "Redis returns COMPLETED and the saved receipt.", "text": "The payment is already done. There is nothing to charge.", "from": "redis", "to": "api", "label": "COMPLETED",
      "status": { "api": { "text": "Replaying", "tone": "ok" } } },
    { "title": "The phone gets the original receipt.", "text": "The processor was not called a second time. The customer paid $50.", "from": "api", "to": "phone", "label": "200 OK (saved)",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" }, "api": { "text": "One payment", "tone": "ok" } } }
  ]
}
```

## Why save the whole response?

Why not store a small "already paid" flag?

![A flag breaks the app on a retry. The full response gives the retry the same receipt.](idem-6-full-response.svg)

The app was written to receive a transaction ID and a receipt link. If a retry
gets a different shape back, the user sees an error for a payment that worked.

## Recap

![Four pieces: a key for each intent, three states, SET NX, and the saved response.](idem-7-recap.svg)

## What this does not solve yet

Everything above depends on Redis remembering the key.

- What if Redis restarts and the key is gone before the retry arrives?
- What if Redis is down when the request comes in?

The next lesson moves the key into the database, next to the payment itself.
