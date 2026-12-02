---
title: "Who makes the key? The server-made key trap"
lede: A design where the server makes the idempotency key looks complete, and needs no change in the app. It still charges twice when a response is lost.
quiz:
  - q: The server makes a new order code for each request and sends it to the gateway as the idempotency key. A response is lost and the app sends the request again. What does the gateway see?
    options:
      - The same key two times, so it charges one time
      - Two different keys, so it charges two times
      - No key at all
    answer: 1
    why: The second request gets a new order and a new code. To the gateway these are two separate payments.
  - q: The server refuses a new order while the customer has a pending one. Why does this guard not catch the retry of a lost response?
    options:
      - The guard is too slow
      - The first order is already paid, so there is no pending order to find
      - The retry comes from a different phone
    answer: 1
    why: A response can only be lost after the work is done. By then the order has left the pending state.
  - q: Why can the server not work out by itself that a request is a retry?
    options:
      - A retry and a real second purchase can be the same request, byte for byte
      - The server has no clock
      - Retries use a different URL
    answer: 0
    why: Only the app knows if this is the same intent or a new one. The key is how the app says so.
  - q: Your API calls the payment gateway. Who makes the idempotency key for that call?
    options:
      - The mobile app, always
      - The gateway
      - Your API, because it is the caller. It uses an id that it saved before the call
    answer: 2
    why: The rule is "the caller makes the key". For this hop the caller is your API, so a server-made key is correct here.
  - q: An HTTP library retries a failed request automatically. For which request is that safe?
    options:
      - Any request, if the error was a network error
      - A GET, or a POST that carries an idempotency key
      - Any POST, if the retry is fast
    answer: 1
    why: A network error does not tell you if the server did the work. Without a key, a second POST is a second action.
---

# Who Makes the Key?

Every lesson so far said: *the app makes the idempotency key.* This lesson is
about a design that does not do that. It is a real pattern. Good teams build
it, because it has one large advantage: **the app does not have to change.**

It works in almost every case. It fails in exactly the case that
[lesson 1](01-the-problem.md) started with.

## A design that looks finished

The app sends a plain `POST /orders`. No key. The server does all the work:

1. **Save the order first**, with the status `PENDING` and a new random order
   code, for example `K7P2QX4M`.
2. **Charge the card**, and send the order code to the gateway as the
   idempotency key.
3. **Mark the order `PAID`** and answer with the receipt.
4. **A guard:** before step 1, look for a `PENDING` order of the same customer
   for the same items. If there is one, refuse the request with a `422`.

This is a careful design, and it does protect against a lot:

| Failure | Is the customer safe? | Why |
|---|---|---|
| The gateway times out, and the server calls it again | Yes | The same order code goes with both calls. The gateway charges one time. |
| The server dies between the charge and step 3 | Yes | The order is saved. A recovery job finds it and asks the gateway what happened. |
| The customer taps Pay two times, fast | Yes | The second request finds the `PENDING` order and is refused. |
| **The response is lost, and the request is sent again** | **No** | See below. |

## The lost response

The first request does everything correctly. The order is saved, the card is
charged, the order is `PAID`. The server sends the receipt. Then the connection
drops, and the receipt does not arrive.

The app has no answer, so the request is sent again.

![With a server-made key, the two requests get two different keys and two charges. With an app-made key, the second request is recognised.](srv-1-two-keys.svg)

```flow
{
  "title": "A lost response, with a key that the server makes",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Order API", "icon": "server" },
    { "id": "db", "label": "Orders", "icon": "database" },
    { "id": "psp", "label": "Payment gateway", "icon": "bank" }
  ],
  "steps": [
    { "title": "The app sends the order. There is no key in it.", "from": "phone", "to": "api", "label": "POST /orders",
      "status": { "phone": { "text": "Placing order…", "tone": "info" } } },
    { "title": "The guard finds no pending order. The server saves one.", "text": "It makes a new order code: K7P2QX4M.", "from": "api", "to": "db", "label": "order K7P2QX4M",
      "status": { "db": { "text": "K7P2QX4M: PENDING", "tone": "warn" } } },
    { "title": "The server charges the card.", "text": "The idempotency key for the gateway is the order code.", "from": "api", "to": "psp", "label": "charge, key K7P2QX4M", "count": 50,
      "status": { "psp": { "text": "1 charge", "tone": "ok" } } },
    { "title": "The order is marked PAID.", "from": "api", "to": "db", "label": "PAID",
      "status": { "db": { "text": "K7P2QX4M: PAID", "tone": "ok" } } },
    { "title": "The receipt is lost on the way.", "text": "The work is done. Only the answer is missing.", "from": "api", "to": "phone", "label": "200 + receipt", "lost": true,
      "status": { "phone": { "text": "No answer", "tone": "bad" } } },
    { "title": "The request is sent again.", "text": "By the user, or by the HTTP library on its own. It is the same request, byte for byte.", "from": "phone", "to": "api", "label": "POST /orders",
      "status": { "phone": { "text": "Sending again", "tone": "warn" } } },
    { "title": "The guard looks for a pending order.", "text": "There is none. The first order is PAID, so the guard lets the request through.", "from": "api", "to": "db", "label": "any PENDING?",
      "status": { "api": { "text": "Guard: nothing found", "tone": "warn" } } },
    { "title": "The server saves a second order.", "text": "A new request gets a new code: R3T9WB6C.", "from": "api", "to": "db", "label": "order R3T9WB6C",
      "status": { "db": { "text": "2 orders", "tone": "bad" } } },
    { "title": "The server charges the card again.", "text": "A different key. For the gateway this is a different payment.", "from": "api", "to": "psp", "label": "charge, key R3T9WB6C", "count": 100,
      "status": { "psp": { "text": "2 charges", "tone": "bad" } } },
    { "title": "The app gets a receipt.", "text": "The customer sees one order on the screen. The bank statement shows two.", "from": "api", "to": "phone", "label": "200 + receipt",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" } } }
  ]
}
```

Nothing crashed. No code had a bug in the usual sense. Each part did what it
was written to do.

## Why the guard does not catch it

The guard asks: *is there a pending order?* That question has the right answer
only for a short time.

![A retry while the first order is pending is refused. A retry after it is paid finds no pending order and makes a second one.](srv-2-guard-hole.svg)

A response can be lost only **after** the server has finished. And when the
server has finished, the order is not pending any more. So the guard is active
in the window where a lost response cannot happen, and blind in the window
where it does.

You could make the guard wider: *refuse if there is a paid order for the same
items in the last 10 minutes.* Now look at what that is. It is
[Solution 1](02-solution-1-check-recent-payments.md), "check recent payments",
and it has [the same problems](03-issues-with-solution-1.md): it refuses a
customer who really wants a second one, and it lets through a retry that
arrives after the window.

## What happens when the server makes the key

The trouble is not the order code. The trouble is **when** the key is made.

A server-made key is made *after the request arrives*. So each request gets its
own key. Two requests can never have the same key, and a check for "have I seen
this key?" always answers no.

An idempotency key has one job: to say *"these two requests are the same
intent."* A key that is new for each request cannot say that.

And the server cannot work it out from the request either.

![A retry and a real second purchase send the same request. Only the key is different.](srv-3-same-bytes.svg)

The customer who retries and the customer who buys a second bag send the same
bytes. The difference between them is in the customer's head, and the only
program that knows it is the app. The app knows that the user is still on the
same checkout screen, with the same cart, and has not seen a receipt.

> [!IMPORTANT]
> The key is information that only the caller has: **"I have asked for this
> before."** The server can store that information and act on it. It cannot
> invent it.

## The retry you did not write

"Our app does not retry payments" is often not true.

Many HTTP client libraries, and the interceptors that teams add to them, send a
request again on their own when the connection fails. A typical rule is: *if the
connection closed before the response arrived, send the request again.*

Read that rule again. "The connection closed before the response arrived" is
the exact description of a lost response. For a `GET` the rule is harmless. For
a `POST /orders` with no key, it is an automatic second order.

| The request | Safe to send again automatically? |
|---|---|
| `GET`, `PUT`, `DELETE` | Yes. Doing it two times gives the same result as one time. |
| `POST` **with** an idempotency key | Yes. The server recognises the key. |
| `POST` **without** a key | **No.** The second one is a second action. |

```ts
// In the HTTP client: retry only what is safe to repeat.
function mayRetry(request: { method: string; headers: Headers }): boolean {
  const safeMethod = ['GET', 'HEAD', 'PUT', 'DELETE'].includes(request.method);
  return safeMethod || request.headers.has('Idempotency-Key');
}
```

Look in your own client for a retry interceptor before you say that the app
does not retry.

## The fix

Three small changes. None of them removes what the server already does.

### 1. The app makes one key for each checkout

```ts
// Made when the checkout screen opens. NOT when the button is tapped.
const idempotencyKey = crypto.randomUUID();

async function placeOrder(cart: Cart) {
  return fetch('/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(cart),
  });
}

// A new key is made only when the customer starts a NEW purchase:
// after a receipt, or after the cart changes.
```

### 2. The server stores the key with the order

The key becomes a column on the order, with a unique index. The index is
*partial*: it covers only rows that have a key. Old versions of the app send no
key, and they must still work.

```sql
ALTER TABLE orders ADD COLUMN idempotency_key uuid;

CREATE UNIQUE INDEX orders_user_key
  ON orders (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
```

```ts
app.post('/orders', async (req, res) => {
  const userId = currentUserId(req);
  const key = req.header('Idempotency-Key') ?? null; // null: an old app version

  if (!key) await refuseIfPendingOrderExists(userId, req.body); // the old guard stays as the fallback

  // THE GUARD: one INSERT. 1 row = this request owns the order. 0 rows = the key was used before.
  const claim = await db.query(
    `INSERT INTO orders (user_id, code, status, total, idempotency_key)
     VALUES ($1, $2, 'PENDING', $3, $4)
     ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
     RETURNING id, code`,
    [userId, randomCode(8), priceOf(req.body), key],
  );

  if (claim.rowCount === 0) {
    const { rows } = await db.query(
      `SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, key],
    );
    const existing = rows[0];
    if (existing.status === 'PAID') return res.status(200).json(receiptOf(existing)); // the lost receipt, again
    return res.status(409).set('Retry-After', '1').json({ status: 'processing' });
  }

  const order = claim.rows[0];
  // The server still makes ITS key for ITS call: the order code goes to the gateway.
  const charge = await gateway.charge({ amount: priceOf(req.body), idempotencyKey: order.code });
  // ... mark the order PAID, save the charge id, answer with the receipt
});
```

On PostgreSQL 18, the second `INSERT` with the same user and key adds 0 rows,
and two orders with no key are both accepted:

```text
INSERT … key 7c9e6679…  →  1 row   (order K7P2QX4M)
INSERT … key 7c9e6679…  →  0 rows  (the key is known)
INSERT … no key, twice  →  2 rows  (old app versions still work)
```

### 3. The HTTP client retries only what is safe

The `mayRetry` function above. With the key in place, an automatic retry of
`POST /orders` becomes safe, and useful: the customer gets the lost receipt
without doing anything.

> [!NOTE]
> The order code does not go away. The server still sends it to the gateway.
> There are now **two keys for two hops**: the app's key protects the call from
> the app to the API, and the server's key protects the call from the API to
> the gateway.

## So is the app always the right place?

For a payment that a customer starts: **yes.** But "the app" is not the rule.
The rule is this:

> **The caller makes the key, before the first attempt, and keeps it until it
> has an answer.**

The caller is the party that will retry, so it is the only party that knows
"this is the same thing again". For a tap on a Pay button, the caller is the
app. For other calls it is somebody else, and a server-made key is then exactly
right.

![Who makes the key for a customer payment, a gateway call, a nightly job and a webhook.](srv-4-who-makes-the-key.svg)

| Case | Who is the caller | What the key is |
|---|---|---|
| A customer taps Pay | The app | A random UUID, made when the checkout opens |
| Your API calls the gateway | Your API | The id of the order that it saved **before** the call |
| A scheduled job pays the stores | The job | Built from what the payment is for: `payout:store-812:2026-12-01` |
| A webhook event arrives | The sender of the event | The event id. You do not make it. You store it, and skip an id you have seen |
| A message from a queue | The producer | The message id, or a business id inside the message |

Three points about this table.

**A random key and a derived key are both fine.** The app uses a random UUID,
because "this checkout" has no natural name. The nightly job builds its key
from the business meaning, because the rule is "one payout for each store for
each day". If the job runs two times, it builds the same key two times. That is
the purpose.

**A server-made key works when the server is the caller.** In the design at the
top of this lesson, the order code was a perfectly good key *for the gateway
call*. It was saved before the call, and every retry of that call used it. The
mistake was to expect that key to protect the hop before it, from the app to
the API.

**The server can also hand out the key first.** There is one more correct
design, in two steps:

1. `POST /checkout-sessions`. The server makes an id and returns it. Making a
   session two times is harmless: the extra one is never used.
2. `POST /checkout-sessions/{id}/pay`. The app sends the id. Every retry sends
   the same id.

The id is made by the server, but the app has it **before** the risky step, and
that is what counts. Payment gateways work this way: first you make a payment
object, then you confirm it. The price is one more request.

### What the server must still do with a key from the app

The server does not trust the app. It only uses the key to compare.

- **Scope the key to the user.** The unique index is on `(user_id, key)`, so
  one customer can never get another customer's order by guessing a key.
- **Check the format** and the length. Refuse a key that is not a UUID.
- **Compare the request.** The same key with a different cart is a bug in the
  client. Answer `422`, as in
  [Solution 2](05-solution-2-idempotency-keys-with-redis.md).
- **Never use the app's key for the money amount or for access.** It names an
  attempt. It gives no rights.

## Key takeaways

- A key that the server makes for each request **cannot connect two
  requests**. Every request looks new.
- A guard on pending orders protects only while the first payment is
  unfinished. A **lost response happens after it is finished.**
- A retry and a real second purchase can be **the same bytes**. Only the caller
  knows which one it is, and the key is how it says so.
- Look for **automatic retries** in the HTTP client. A `POST` without a key
  must never be sent again automatically.
- The rule is not "the app makes the key". It is **"the caller makes the key,
  before the first attempt"**. For a customer payment the caller is the app.
  For a gateway call, a job or a webhook, it is a different party.
- A system usually needs **one key for each hop**: the app's key for the API,
  the API's key for the gateway.
