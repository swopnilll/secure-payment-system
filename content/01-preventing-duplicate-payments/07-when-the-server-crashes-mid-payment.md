---
title: When the server crashes mid-payment
lede: A crash leaves the key stuck in STARTED. The age of the key decides what a retry gets - wait, keep waiting, or take over.
quiz:
  - q: A server takes the key, then crashes. What state is the key left in?
    options:
      - COMPLETED
      - FAILED
      - STARTED, and nobody is left to change it
    answer: 2
    why: Only the server that owned the key would have moved it to COMPLETED or FAILED. That server is gone.
  - q: A retry finds a STARTED key that is 4 seconds old. What does the server do?
    options:
      - Takes over and charges the card
      - Answers 409 with a short Retry-After, because the first request is probably still running
      - Deletes the key
    answer: 1
    why: Under 10 seconds is normal. Taking over now would run the payment twice at the same time.
  - q: The key is 30 seconds old. How does the app get its answer?
    options:
      - The user taps Pay again
      - The app polls - it sends the same POST with the same key, and waits longer between tries
      - The server pushes the result to the phone
    answer: 1
    why: The poll is the same request with the same key, so it is safe to repeat. The wait grows from 1 s to 8 s (backoff).
  - q: The key is 65 seconds old and two polls arrive at the same instant. How many take over?
    options:
      - Both
      - Neither
      - Exactly one, because the swap in Redis is atomic
    answer: 2
    why: The take-over replaces the old record only if it is unchanged. The second poll finds a new record and gets 409.
  - q: The first server charged the card and then died. The retry takes over and charges again with the same key. What happens?
    options:
      - The customer pays twice
      - The gateway recognises the key and returns the first charge
      - The gateway rejects the card
    answer: 1
    why: The gateway keeps its own record for each idempotency key. That is why the same key is passed all the way down.
---

# When the Server Crashes Mid-Payment

The Redis solution stops duplicate payments. Now a harder question: what if the
server crashes **in the middle** of a request? Not before it starts. Not after
it finishes.

## The failure

![The server takes the key, dies, and the key stays in STARTED.](crash-1-stuck.svg)

```flow
{
  "title": "The crash: a key stuck in STARTED",
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "redis", "label": "Redis", "icon": "database" },
    { "id": "psp", "label": "Payment gateway", "icon": "bank" }
  ],
  "steps": [
    { "title": "The request reaches the API, with its key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Waiting…", "tone": "info" }, "api": { "text": "Processing", "tone": "info" } } },
    { "title": "The server takes the key.", "text": "Redis creates it with the state STARTED.", "from": "api", "to": "redis", "label": "SET key NX",
      "status": { "redis": { "text": "STARTED", "tone": "warn" } } },
    { "title": "The server crashes.", "text": "Out of memory, a bad deploy, a lost machine. The payment was never finished.", "focus": "api",
      "status": { "api": { "text": "Crashed", "tone": "bad" } } },
    { "title": "The app retries. A healthy server answers.", "text": "Same order, same key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Retrying", "tone": "warn" }, "api": { "text": "New server", "tone": "info" } } },
    { "title": "The new server asks Redis for the key.", "text": "The key is already there.", "from": "api", "to": "redis", "label": "SET key NX" },
    { "title": "Redis says: STARTED.", "text": "As far as Redis knows, somebody is working on this payment.", "from": "redis", "to": "api", "label": "STARTED" },
    { "title": "The app is told to wait.", "from": "api", "to": "phone", "label": "409 Conflict",
      "status": { "phone": { "text": "Waiting…", "tone": "warn" } } },
    { "title": "The app retries again.", "from": "phone", "to": "api", "label": "POST + key 7c9e" },
    { "title": "409 again. And again.", "text": "The key will say STARTED for as long as it exists. Nothing is processing any more.", "from": "api", "to": "phone", "label": "409 Conflict",
      "status": { "phone": { "text": "Stuck", "tone": "bad" } } }
  ]
}
```

> [!NOTE]
> The code in [lesson 5](05-solution-2-idempotency-keys-with-redis.md) gave the
> `STARTED` key a 60-second expiry. That is the bluntest form of today's fix:
> it frees the key, but the server cannot say *why* it is waiting or for how
> long, and the record of the attempt is gone. This lesson replaces it.

## Look at the age of the key

Every `STARTED` record now carries a timestamp:

```json
{ "state": "STARTED", "startedAt": 1796120043000, "owner": "b1f0…" }
```

When a retry finds a `STARTED` key, the server works out how old it is. The age
decides the answer.

![Under 10 seconds: wait. 10 to 60 seconds: keep waiting. Over 60 seconds: take over.](crash-2-age-tiers.svg)

| Age of the key | What the server thinks | Server answers | The app |
|---|---|---|---|
| Under 10 s | A normal request, still running | `409`, `Retry-After: 1` | Polls after 1 s, 2 s, 4 s |
| 10 s to 60 s | Something is slow. Not sure yet | `409`, `Retry-After: 5` | Keeps polling, every 8 s |
| Over 60 s | The first server is dead | Takes over, then `200` | Shows the receipt |

In the first two bands the server sends the same thing, with a different wait:

```text
HTTP/1.1 409 Conflict
Retry-After: 5

{ "status": "processing", "retryAfterSeconds": 5 }
```

## What the app does from 10 seconds to 1 minute

Yes: it **polls with backoff**. The user does nothing.

![The four screens: processing, taking longer than usual, success, and the fallback.](crash-3-app-screens.svg)

There is no separate "status" request. The poll is the **same POST with the same
key**. That is the whole point of the key: sending it again is always safe.

![Polls at 1, 3, 7, 15 seconds and then every 8 seconds, until one takes over.](crash-4-polling.svg)

```ts
type Phase = 'processing' | 'slow' | 'unknown';

const SLOW_AFTER_MS = 10_000; // change the message on screen
const GIVE_UP_MS = 120_000;   // longer than the server's 60 s, so one poll can take over

export async function pay(
  order: Order,
  idempotencyKey: string,
  onPhase: (p: Phase) => void,
): Promise<Receipt> {
  const startedAt = Date.now();
  let backoff = 1000; // 1 s, 2 s, 4 s, 8 s, then 8 s

  while (Date.now() - startedAt < GIVE_UP_MS) {
    onPhase(Date.now() - startedAt < SLOW_AFTER_MS ? 'processing' : 'slow');

    // The poll is the same POST with the same key. It can never charge twice.
    const res = await fetch('/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ orderId: order.id, amount: order.total, currency: 'usd' }),
    }).catch(() => null); // null: the network dropped

    if (res?.ok) return res.json();

    const retriable = !res || res.status === 409 || res.status >= 500;
    if (!retriable) throw new Error(`Payment rejected: ${res.status}`);

    // Wait for the longer of: what the server asked for, and our own backoff.
    const asked = Number(res?.headers.get('Retry-After') ?? 0) * 1000;
    const jitter = Math.random() * 250; // so that many phones do not retry in the same instant
    await sleep(Math.max(asked, backoff) + jitter);
    backoff = Math.min(backoff * 2, 8000);
  }

  onPhase('unknown'); // keep the key: the user can check again later
  throw new Error('Payment status unknown');
}
```

- `onPhase('processing')` shows "Processing payment". `onPhase('slow')` shows
  "This is taking longer than usual". `onPhase('unknown')` shows the fallback
  screen.
- The app gives up after 2 minutes, not 1. If it stopped at 60 seconds, no poll
  would ever be old enough to take over.

## What the server does

```ts
type KeyRecord =
  | { state: 'STARTED'; startedAt: number; owner: string }
  | { state: 'FAILED' }
  | { state: 'COMPLETED'; httpStatus: number; body: Receipt };

const FRESH_MS = 10_000;           // younger: a normal request, still running
const STALE_MS = 60_000;           // older: the owner is presumed dead
const KEEP_SECONDS = 60 * 60 * 24; // the safety net: every key expires

const FAILED = JSON.stringify({ state: 'FAILED' });
const started = () =>
  JSON.stringify({ state: 'STARTED', startedAt: Date.now(), owner: randomUUID() });

// Replace the stored value only if it is still exactly what we read. One step inside Redis.
const SWAP_IF_SAME = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  end
  return false`;
const swap = (key: string, from: string, to: string) =>
  redis.eval(SWAP_IF_SAME, { keys: [key], arguments: [from, to, String(KEEP_SECONDS)] });

const stillProcessing = (res: express.Response, retryAfterSeconds: number) =>
  res
    .status(409)
    .set('Retry-After', String(retryAfterSeconds))
    .json({ status: 'processing', retryAfterSeconds });

app.post('/payments', async (req, res) => {
  const idempotencyKey = req.header('Idempotency-Key');
  if (!idempotencyKey) {
    return res.status(400).json({ error: 'Idempotency-Key header is required' });
  }
  const cacheKey = `idem:${currentUserId(req)}:${idempotencyKey}`;

  const mine = started(); // this attempt's own STARTED record
  const won = await redis.set(cacheKey, mine, { NX: true, EX: KEEP_SECONDS });

  if (won === null) {
    const raw = await redis.get(cacheKey);
    if (raw === null) return stillProcessing(res, 1); // it expired this instant: ask again
    const record: KeyRecord = JSON.parse(raw);

    if (record.state === 'COMPLETED') {
      return res.status(record.httpStatus).json(record.body);
    }
    if (record.state === 'STARTED') {
      const age = Date.now() - record.startedAt;
      if (age < FRESH_MS) return stillProcessing(res, 1); // under 10 s: normal
      if (age < STALE_MS) return stillProcessing(res, 5); // 10 s to 60 s: slow, keep waiting
      // over 60 s: the owner is presumed dead. Fall through and take over.
    }

    // TAKE OVER a dead owner's key (or a FAILED one). Only one retry can win this swap.
    const tookOver = await swap(cacheKey, raw, mine);
    if (!tookOver) return stillProcessing(res, 1); // another retry was faster
  }

  // This request owns the key.
  const { amount, currency } = req.body;
  let charge;
  try {
    // The same key goes to the gateway: it will not charge twice for it.
    charge = await processor.charge({ amount, currency, idempotencyKey });
  } catch {
    await swap(cacheKey, mine, FAILED);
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
  await swap(cacheKey, mine, JSON.stringify(done)); // only if this attempt still owns the key
  return res.status(200).json(body);
});
```

### Reading the code

1. **The record has an age.** `startedAt` is written when the key is created.
   `owner` is a random ID, so two attempts never write the same record.
2. **Under 10 seconds.** `409` and `Retry-After: 1`. Nothing else happens.
3. **10 to 60 seconds.** `409` and `Retry-After: 5`. The server still does not
   touch the key. It only tells the app to slow down.
4. **Over 60 seconds.** The request falls through to `swap`. The swap replaces
   the old record with this request's own `STARTED` record, but only if the old
   record is unchanged. Two polls at the same instant: one wins, one gets `409`.
5. **A slow owner cannot undo a take-over.** The last two writes also use
   `swap`. A server that was only slow, not dead, finds that the key is no
   longer its own and leaves it alone.
6. **Every key has a 24-hour TTL.** The 60-second lock expiry from lesson 5 is
   gone. The age check does that job now.

Press play to see the three bands in order.

```flow
{
  "title": "Recovery: the age of the key decides",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "redis", "label": "Redis", "icon": "database" },
    { "id": "psp", "label": "Payment gateway", "icon": "bank" }
  ],
  "steps": [
    { "title": "4 seconds after the crash: the app polls.", "text": "The first server is gone. A healthy one answers.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Processing payment", "tone": "info" }, "api": { "text": "New server", "tone": "info" }, "redis": { "text": "STARTED, 4 s old", "tone": "warn" } } },
    { "title": "The server reads the key: STARTED, 4 seconds old.", "text": "Under 10 seconds. Probably a normal request that is still running.", "from": "redis", "to": "api", "label": "STARTED · 4 s" },
    { "title": "409, ask again in 1 second.", "from": "api", "to": "phone", "label": "409 · Retry-After 1" },
    { "title": "25 seconds: another poll.", "text": "The app has polled several times by now, with longer waits.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "redis": { "text": "STARTED, 25 s old", "tone": "warn" } } },
    { "title": "The server reads the key: STARTED, 25 seconds old.", "text": "Between 10 and 60 seconds. Something is slow, but it is too early to act.", "from": "redis", "to": "api", "label": "STARTED · 25 s" },
    { "title": "409, ask again in 5 seconds.", "text": "The server does not take over. The app changes its message.", "from": "api", "to": "phone", "label": "409 · Retry-After 5",
      "status": { "phone": { "text": "Taking longer than usual", "tone": "warn" } } },
    { "title": "63 seconds: another poll.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "redis": { "text": "STARTED, 63 s old", "tone": "bad" } } },
    { "title": "The server reads the key: STARTED, 63 seconds old.", "text": "Over 60 seconds. The first server is presumed dead.", "from": "redis", "to": "api", "label": "STARTED · 63 s" },
    { "title": "This request takes over the key.", "text": "One atomic swap. If two polls arrive together, only one wins.", "from": "api", "to": "redis", "label": "swap: new owner",
      "status": { "redis": { "text": "STARTED, new owner", "tone": "warn" }, "api": { "text": "Took over", "tone": "ok" } } },
    { "title": "It charges $50, with the same key.", "from": "api", "to": "psp", "label": "Charge $50 + key", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" } } },
    { "title": "Success comes back.", "from": "psp", "to": "api", "label": "Success" },
    { "title": "The response is saved.", "from": "api", "to": "redis", "label": "save response",
      "status": { "redis": { "text": "COMPLETED", "tone": "ok" } } },
    { "title": "The phone gets its receipt.", "text": "About a minute late, with no second tap and one charge.", "from": "api", "to": "phone", "label": "200 OK",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" } } }
  ]
}
```

## Why a take-over is safe

"Presumed dead" is a guess. The first server may have charged the card one
instant before it died. Our server cannot know.

![In both cases the gateway makes sure there is one charge.](crash-5-gateway.svg)

```flow
{
  "title": "The worst case: the first server charged, then died",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "redis", "label": "Redis", "icon": "database" },
    { "id": "psp", "label": "Payment gateway", "icon": "bank" }
  ],
  "steps": [
    { "title": "The request reaches the API, with its key.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Processing payment", "tone": "info" }, "api": { "text": "Processing", "tone": "info" } } },
    { "title": "The server takes the key.", "from": "api", "to": "redis", "label": "SET key NX",
      "status": { "redis": { "text": "STARTED", "tone": "warn" } } },
    { "title": "The gateway charges $50.", "text": "The gateway stores the charge under the same key.", "from": "api", "to": "psp", "label": "Charge $50 + key", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" } } },
    { "title": "The server crashes before it saves the result.", "text": "The money moved. Redis still says STARTED.", "focus": "api",
      "status": { "api": { "text": "Crashed", "tone": "bad" } } },
    { "title": "The app polls for a minute: 409, 409, 409.", "text": "This is the poll at 63 seconds.", "from": "phone", "to": "api", "label": "POST + key 7c9e",
      "status": { "phone": { "text": "Taking longer than usual", "tone": "warn" }, "api": { "text": "New server", "tone": "info" }, "redis": { "text": "STARTED, 63 s old", "tone": "bad" } } },
    { "title": "The poll takes over the key.", "from": "api", "to": "redis", "label": "swap: new owner",
      "status": { "redis": { "text": "STARTED, new owner", "tone": "warn" }, "api": { "text": "Took over", "tone": "ok" } } },
    { "title": "It asks the gateway to charge $50, with the same key.", "text": "From our side this looks like a first attempt.", "from": "api", "to": "psp", "label": "Charge $50 + key" },
    { "title": "The gateway returns the first charge.", "text": "It has seen this key. It does not charge again.", "from": "psp", "to": "api", "label": "same charge",
      "status": { "psp": { "text": "Still 1 charge", "tone": "ok" } } },
    { "title": "The response is saved.", "from": "api", "to": "redis", "label": "save response",
      "status": { "redis": { "text": "COMPLETED", "tone": "ok" } } },
    { "title": "The phone gets its receipt.", "text": "Two servers asked for the charge. The customer paid once.", "from": "api", "to": "phone", "label": "200 OK",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" } } }
  ]
}
```

> [!IMPORTANT]
> The take-over is only as safe as the gateway. It must accept an idempotency
> key, and it must remember the key at least as long as you do.

## The last safety net: a TTL

Every key is written with `EX 86400`: Redis deletes it after 24 hours.

If everything works, the TTL is never needed. But if the recovery code has a
bug, or a state appears that nobody planned for, the key still goes away. The
recovery logic fixes problems fast. The TTL makes sure nothing is stuck for
ever.

## Choosing the numbers

10 and 60 are not magic. They come from one question: **how long can a healthy
request take?**

- Set a timeout on the gateway call, for example 30 seconds.
- The take-over age must be clearly longer than that: 60 seconds. Then a key
  older than 60 seconds cannot belong to a request that is still alive.
- The first band is the time in which almost every payment finishes.

> [!WARNING]
> The age is `Date.now() - startedAt`, and the two times can come from two
> different servers. Keep the server clocks in step, or read the time from
> Redis with the `TIME` command.

## And the database version?

The design from [lesson 6](06-solution-3-idempotency-keys-in-the-database.md)
has no stuck key. When a server dies, its database connection closes, the
transaction rolls back, and the key row disappears. A retry can run at once.

What it shares with Redis is case B: the charge may have happened before the
crash. The answer is the same. The key goes to the gateway, and the gateway
returns the first charge.

## Recap

![The age check, the key at the gateway, and the TTL.](crash-6-layers.svg)

## What comes next

Everything here assumed that one server died and the rest were healthy.

What if every server is healthy, and thousands of users retry at the same
moment? That is a different problem, and the next lesson.
