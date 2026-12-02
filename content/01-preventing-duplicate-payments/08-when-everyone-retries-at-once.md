---
title: "When everyone retries at once: jitter"
lede: Every server is healthy, but 10,000 apps retry in the same instant. A random part in each wait turns the wall into a wave. With the full NestJS and Prisma code.
quiz:
  - q: The gateway paused for one second, and then it was healthy again. Why was the API still overloaded three seconds later?
    options:
      - The gateway was still slow
      - Every app waited exactly the same time, so all the retries arrived together, again and again
      - The database lost its connections
    answer: 1
    why: The servers were not broken. The retry rule put 10,000 requests into the same instant, and the ones that failed did it again.
  - q: What does jitter change?
    options:
      - The number of retries
      - The size of each request
      - Only the timing. Each client waits a slightly different time
    answer: 2
    why: The same clients send the same requests. A random part in the wait spreads them out.
  - q: What does backoff add to jitter?
    options:
      - The wait doubles each time, so each window is wider and the rate of arrivals halves
      - It makes the first retry faster
      - It removes the need for an idempotency key
    answer: 0
    why: One window of half a second is still crowded. Windows of 1, 2 and 4 seconds are not.
  - q: backoffWithJitter(2, { baseMs 1000, maxMs 8000 }) is called. Which results are possible?
    options:
      - Exactly 4,000 ms
      - Any value from 4,000 to 6,000 ms
      - Any value from 0 to 8,000 ms
    answer: 1
    why: The backoff for attempt 2 is 1,000 × 2² = 4,000 ms. The jitter adds a random part of up to half of that.
  - q: The gateway answers "card declined" (a 402). Should the NestJS service retry the call?
    options:
      - Yes, with backoff and jitter
      - Yes, but only one time
      - No. The answer will be the same, and a retry only adds load
    answer: 2
    why: Retry what can succeed next time - no answer, a 429 or a 5xx. A declined card will be declined again.
  - q: Why is it safe for the service to call the gateway a second time after a timeout?
    options:
      - The gateway is fast
      - The same idempotency key goes with every attempt, so the gateway charges one time
      - A timeout means the charge did not happen
    answer: 1
    why: A timeout tells you nothing about the charge. The key makes the second call safe in both cases.
---

# When Everyone Retries at Once

In the [last lesson](07-when-the-server-crashes-mid-payment.md) a server died.
This time **every server is healthy**. The problem comes from the users. More
exactly: from thousands of apps that retry at the same moment.

## A healthy system takes itself down

It is the lunch peak. The payment gateway pauses for one second. That is a
small problem: one second, and it is over.

But 10,000 payments were in flight in that second. All 10,000 fail **at the
same instant**. And every app has the same rule: *wait one second, then try
again*.

![Normal traffic is 1,000 requests each second. After the pause, 10,000 retries arrive in the same second, and again in the next.](herd-1-spike.svg)

Press play. The servers can take 3,000 requests each second.

```flow
{
  "title": "A one-second pause, and a fixed wait of one second",
  "counter": { "label": "Requests in this second", "expected": 3000 },
  "actors": [
    { "id": "phones", "label": "10,000 apps", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "psp", "label": "Payment gateway", "icon": "bank" }
  ],
  "steps": [
    { "title": "Normal traffic: 1,000 payments each second.", "from": "phones", "to": "api", "label": "1,000 payments", "count": 1000,
      "status": { "api": { "text": "Healthy", "tone": "ok" }, "psp": { "text": "Healthy", "tone": "ok" }, "phones": { "text": "Paying", "tone": "info" } } },
    { "title": "The gateway pauses for one second.", "text": "A small network problem. 10,000 payments are in flight.", "focus": "psp",
      "status": { "psp": { "text": "Paused for 1 s", "tone": "warn" } } },
    { "title": "All 10,000 fail at the same instant.", "from": "api", "to": "phones", "label": "10,000 errors",
      "status": { "phones": { "text": "10,000 failed", "tone": "bad" } } },
    { "title": "The gateway is healthy again.", "text": "The real problem is over. It lasted one second.", "focus": "psp",
      "status": { "psp": { "text": "Healthy", "tone": "ok" } } },
    { "title": "Every app waits exactly one second.", "text": "The same code, the same number. 10,000 timers end at the same instant.", "focus": "phones",
      "status": { "phones": { "text": "Waiting 1.000 s", "tone": "warn" } } },
    { "title": "10,000 retries arrive together.", "text": "On top of the normal 1,000. The servers can take 3,000.", "from": "phones", "to": "api", "label": "10,000 retries", "count": 11000,
      "status": { "api": { "text": "Overloaded", "tone": "bad" } } },
    { "title": "Most of them get no answer.", "text": "The API answers some and times out on the rest.", "from": "api", "to": "phones", "label": "timeouts", "lost": true,
      "status": { "phones": { "text": "8,000 failed again", "tone": "bad" } } },
    { "title": "They wait exactly one second. Again.", "focus": "phones",
      "status": { "phones": { "text": "Waiting 1.000 s", "tone": "warn" } } },
    { "title": "The next wall arrives.", "text": "The gateway has been healthy for seconds. Nothing is broken. The retry rule is the problem now.", "from": "phones", "to": "api", "label": "8,000 retries", "count": 9000,
      "status": { "api": { "text": "Still overloaded", "tone": "bad" } } }
  ]
}
```

This is the **thundering herd**. The original problem lasted one second. The
retries made a much larger one, and they keep it alive.

> [!IMPORTANT]
> The server was not broken. **The retry rule broke it.** A fixed wait keeps
> all the clients in step: they failed together, so they come back together.

## Jitter: add a random part to the wait

The fix is small. Each app adds a **random extra wait** to its one second. One
app waits 1.04 seconds, the next 1.31, the next 1.48.

![With a fixed wait, 10,000 requests arrive in one instant. With a random extra wait, about 1,000 arrive in each 50 milliseconds.](herd-2-jitter.svg)

That random part is the **jitter**. Nothing else changes: the same apps, the
same requests, the same servers. Only the timing is different. The wall
becomes a wave.

## One window is not enough: backoff

Look at the numbers again. 10,000 retries in half a second is still a rate of
20,000 each second. The servers can take 3,000. Jitter alone made the wall
lower, but not low enough.

So the wait also **doubles** on each retry: 1, 2, 4, 8 seconds. This is
**exponential backoff**. The random part grows with the wait, so each window
is two times as wide as the one before.

![The wait doubles from 1 to 8 seconds. Each window is wider, so the rate of arrivals halves each time.](herd-3-backoff.svg)

| | What it does | Without it |
|---|---|---|
| **Backoff** | Makes each wait longer than the last | The clients retry at full speed for ever |
| **Jitter** | Makes each client's wait different | The clients stay in step, and arrive together |

The picture shows the worst case, where nobody succeeds. In practice some
payments go through in every round, those apps stop retrying, and the herd gets
smaller.

### The formula

```text
backoff = min(maxMs, baseMs × 2^attempt)     1 s, 2 s, 4 s, 8 s, 8 s …
wait    = max(backoff, what the server asked for)
delay   = wait + random(0 … wait / 2)        the jitter
```

There is more than one way to add the random part.

| Kind | Delay for a wait of 4 s | Use it when |
|---|---|---|
| No jitter | Exactly 4 s | Never, for many clients |
| **Wait plus a random half** (this lesson) | 4 s to 6 s | The server gave a minimum wait that you must respect |
| Full jitter: `random(0 … wait)` | 0 s to 4 s | Nobody gave a minimum. It spreads the load the most |

## In NestJS with Prisma

A payment service waits and tries again in three places. Each one can make a
herd, so each one gets jitter.

![The app retries the API, the API retries the gateway, and the API retries a Prisma transaction. One function works out every wait.](herd-6-where.svg)

The code below was type-checked and run with NestJS 12, Prisma 7 and
PostgreSQL 18.

### 1. One function for every wait

This is the whole of the jitter. Everything else calls it.

```ts
// src/backoff.ts
export type BackoffOptions = {
  baseMs: number;   // the wait before the first retry
  maxMs: number;    // the wait never grows past this
  floorMs?: number; // a wait that the other side asked for (Retry-After)
};

/**
 * How long to wait before retry number `attempt` (0 is the first retry).
 * Backoff: the wait doubles each time. Jitter: a random extra of up to half the wait.
 */
export function backoffWithJitter(
  attempt: number,
  { baseMs, maxMs, floorMs = 0 }: BackoffOptions,
  random: () => number = Math.random, // a test can pass its own
): number {
  const backoff = Math.min(maxMs, baseMs * 2 ** attempt); // 1 s, 2 s, 4 s, 8 s, 8 s ...
  const wait = Math.max(backoff, floorMs);                // never sooner than we were told
  const jitter = random() * wait * 0.5;                   // different on every caller
  return Math.round(wait + jitter);
}
```

`random` is a parameter, so a test can fix it and check the two ends of the
window:

```ts
// src/backoff.spec.ts
import { backoffWithJitter } from './backoff';

const opts = { baseMs: 1000, maxMs: 8000 };

it('doubles the wait and adds up to half of it', () => {
  expect(backoffWithJitter(2, opts, () => 0)).toBe(4000); // the least
  expect(backoffWithJitter(2, opts, () => 1)).toBe(6000); // the most
});

it('stops growing at maxMs', () => {
  expect(backoffWithJitter(9, opts, () => 0)).toBe(8000);
});

it('respects a wait that the server asked for', () => {
  expect(backoffWithJitter(0, { ...opts, floorMs: 5000 }, () => 0.5)).toBe(6250);
});
```

> [!WARNING]
> Do not write `Math.max(serverAskedMs, jitteredDelay)`. If the server asks every
> client for 1,000 ms, most of the jittered values are replaced by exactly
> 1,000, and the clients are in step again. Put the jitter **on top of** the
> minimum, as the function does.

### 2. A retry helper

```ts
// src/retry.ts
import { setTimeout as sleep } from 'node:timers/promises';
import { backoffWithJitter, BackoffOptions } from './backoff';

export type RetryOptions = BackoffOptions & {
  attempts: number;                       // the first try counts as one
  isRetriable: (err: unknown) => boolean; // retry only what can succeed next time
};

/** Runs `fn`. When it fails with a retriable error, waits with backoff and jitter and runs it again. */
export async function retry<T>(fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const last = attempt + 1 >= opts.attempts;
      if (last || !opts.isRetriable(err)) throw err;
      await sleep(backoffWithJitter(attempt, opts));
    }
  }
}
```

Two rules are in this small function:

- **A limit.** `attempts` stops the loop. A retry without a limit is a herd
  that never goes home.
- **A filter.** `isRetriable` decides. A timeout can succeed next time. A
  declined card cannot.

### 3. The Prisma schema

The idempotency key is a table, as in
[Solution 3](06-solution-3-idempotency-keys-in-the-database.md). The primary
key is the guard: PostgreSQL refuses a second row with the same user and key.

```prisma
// prisma/schema.prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

enum KeyState {
  STARTED
  COMPLETED
}

model IdempotencyKey {
  userId     String
  key        String
  state      KeyState @default(STARTED)
  httpStatus Int?
  response   Json?
  createdAt  DateTime @default(now())

  @@id([userId, key])
}

model Payment {
  id        String   @id @default(uuid())
  userId    String
  amount    Int
  currency  String
  chargeId  String   @unique
  createdAt DateTime @default(now())
}
```

```ts
// src/prisma.service.ts
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  }
  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
```

> [!NOTE]
> This is the Prisma 7 form: the client is generated into your own `src` folder
> and connects through a driver adapter. In Prisma 6 and earlier, you import
> `PrismaClient` and `Prisma` from `@prisma/client` and call `super()` with no
> adapter. The rest of the lesson is the same. If your NestJS build is CommonJS,
> add `moduleFormat = "cjs"` to the generator.

### 4. The gateway, and what may be retried

```ts
// src/gateway.client.ts
export type Charge = { id: string; receiptUrl: string };

export class GatewayError extends Error {
  constructor(readonly status: number | null) { // null: no answer at all (timeout, network)
    super(`Gateway error: ${status ?? 'no response'}`);
  }
}

/** The payment gateway. The real class calls the provider's API. */
export abstract class GatewayClient {
  abstract charge(input: { amount: number; currency: string; idempotencyKey: string }): Promise<Charge>;
}

// Retry: no answer, "too many requests", or a server error.
// Never retry a 4xx such as a declined card: the answer will be the same.
export const isTransientGatewayError = (err: unknown) =>
  err instanceof GatewayError && (err.status === null || err.status === 429 || err.status >= 500);
```

### 5. The 409 carries a jittered wait

When the first request for a key is still running, the server answers `409`.
It also says **how long to wait**, and it gives every client a different
number. The server can break the herd before it forms.

```ts
// src/still-processing.ts
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { backoffWithJitter } from './backoff';

/** "The first request for this key is still running. Ask again in a moment." */
export class StillProcessingException extends HttpException {
  // Every waiting client gets a different number: 1000 to 1500 ms.
  readonly retryAfterMs = backoffWithJitter(0, { baseMs: 1000, maxMs: 1000 });

  constructor() {
    super('The payment is still processing', HttpStatus.CONFLICT);
  }
}

@Catch(StillProcessingException)
export class StillProcessingFilter implements ExceptionFilter {
  catch(err: StillProcessingException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    res
      .status(HttpStatus.CONFLICT)
      .set('Retry-After', String(Math.floor(err.retryAfterMs / 1000))) // the header takes whole seconds only
      .json({ status: 'processing', retryAfterMs: err.retryAfterMs });
  }
}
```

The `Retry-After` header can hold only whole seconds, which is too coarse for
jitter. So the exact number goes in the body as `retryAfterMs`.

### 6. The service

```ts
// src/payments.service.ts
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from './generated/prisma/client';
import { GatewayClient, isTransientGatewayError } from './gateway.client';
import { PrismaService } from './prisma.service';
import { retry } from './retry';
import { StillProcessingException } from './still-processing';

export type CreatePaymentDto = { amount: number; currency: string };
export type Receipt = { status: 'succeeded'; transactionId: string; receiptUrl: string; amount: number; currency: string };

// P2034: "Transaction failed due to a write conflict or a deadlock. Please retry your transaction."
const isPrismaConflict = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: GatewayClient,
  ) {}

  async pay(userId: string, key: string, dto: CreatePaymentDto): Promise<Receipt> {
    const where = { userId_key: { userId, key } };

    // THE GUARD. INSERT ... ON CONFLICT DO NOTHING: count is 1 for the owner, 0 for a duplicate.
    const claim = await this.prisma.idempotencyKey.createMany({
      data: [{ userId, key }],
      skipDuplicates: true,
    });

    if (claim.count === 0) {
      const saved = await this.prisma.idempotencyKey.findUnique({ where });
      if (saved?.state === 'COMPLETED') return saved.response as Receipt;
      throw new StillProcessingException(); // 409, with a jittered wait
    }

    // RETRY 1: the gateway. Short waits, few attempts, and the same key every time.
    let charge;
    try {
      charge = await retry(
        () => this.gateway.charge({ ...dto, idempotencyKey: key }),
        { attempts: 3, baseMs: 200, maxMs: 1000, isRetriable: isTransientGatewayError },
      );
    } catch {
      await this.prisma.idempotencyKey.deleteMany({ where: { userId, key, state: 'STARTED' } }); // free the key
      throw new ServiceUnavailableException('Payment did not go through. Retry with the same key.');
    }

    const receipt: Receipt = {
      status: 'succeeded',
      transactionId: charge.id,
      receiptUrl: charge.receiptUrl,
      amount: dto.amount,
      currency: dto.currency,
    };

    // RETRY 2: the transaction. The payment and the finished key are saved together.
    await retry(
      () =>
        this.prisma.$transaction([
          this.prisma.payment.create({ data: { userId, chargeId: charge.id, ...dto } }),
          this.prisma.idempotencyKey.update({
            where,
            data: { state: 'COMPLETED', httpStatus: 201, response: receipt },
          }),
        ]),
      { attempts: 3, baseMs: 50, maxMs: 500, isRetriable: isPrismaConflict },
    );

    return receipt;
  }
}
```

```ts
// src/payments.controller.ts
import { BadRequestException, Body, Controller, Headers, Post, UseFilters } from '@nestjs/common';
import { CreatePaymentDto, PaymentsService } from './payments.service';
import { StillProcessingFilter } from './still-processing';

@Controller('payments')
@UseFilters(StillProcessingFilter)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  create(
    @Headers('idempotency-key') key: string | undefined,
    @Headers('x-user-id') userId: string, // in a real app this comes from the auth guard
    @Body() dto: CreatePaymentDto,
  ) {
    if (!key) throw new BadRequestException('Idempotency-Key header is required');
    return this.payments.pay(userId, key, dto);
  }
}
```

### Reading the code

1. **The guard is `createMany` with `skipDuplicates`.** Prisma sends
   `INSERT ... ON CONFLICT DO NOTHING`. `count` is 1 for the request that owns
   the key and 0 for a duplicate. It does not throw, so there is no error to
   catch.
2. **A duplicate gets the saved response, or a 409 with a wait.** The wait is
   different for each client.
3. **The gateway call is retried, with jitter.** Three attempts, 200 ms and
   then 400 ms, each plus a random half. Many requests that failed in the same
   pause do not go back to the gateway together.
4. **The key goes with every attempt.** A timeout does not tell you if the card
   was charged. The same idempotency key makes the second call safe.
5. **The transaction is retried on `P2034` only.** That error means PostgreSQL
   rolled the transaction back because of a conflict or a deadlock. Two
   transactions that collided must not retry at the same instant, or they
   collide again. Jitter separates them.
6. **The gateway call is outside the transaction.** A Prisma transaction that
   waits for a slow HTTP call holds a database connection and can time out.
   This is why the key has a `STARTED` state here, the same shape as the
   [Redis solution](05-solution-2-idempotency-keys-with-redis.md).

> [!NOTE]
> To keep the jitter in view, this service leaves out the age check and the
> take-over from the [last lesson](07-when-the-server-crashes-mid-payment.md).
> A real service needs both: without them, a server that dies leaves the row in
> `STARTED`. `createdAt` is the timestamp for the age check.

### What a run looks like

Request A is sent. 50 ms later request B is sent with the same key. The test
gateway fails its first call with a `503`.

```text
B:        409  {"status":"processing","retryAfterMs":1090}
A:        201  {"status":"succeeded","transactionId":"ch_0", ...}
B again:  201  {"status":"succeeded","transactionId":"ch_0", ...}

gateway calls: 2    charges: 1    rows in Payment: 1
```

The gateway was called two times, because the service retried after the `503`.
There is one charge and one payment row. B was told to wait 1,090 ms. Another
client would get another number.

## And in the app

The herd starts on the phones, so the app needs the same function. In the
[last lesson](07-when-the-server-crashes-mid-payment.md) the app added
`Math.random() * 250` to its wait. That is too little: 10,000 retries in a
quarter of a second. The loop now uses `backoffWithJitter`, with the server's
number as the minimum.

```ts
import { backoffWithJitter } from './backoff';

let attempt = 0;

while (Date.now() - startedAt < GIVE_UP_MS) {
  const res = await postPayment(order, idempotencyKey).catch(() => null); // null: the network dropped
  if (res?.ok) return res.json();

  const retriable = !res || res.status === 409 || res.status === 429 || res.status >= 500;
  if (!retriable) throw new Error(`Payment rejected: ${res.status}`);

  // What the server asked for is the minimum. Our own backoff and jitter go on top.
  const askedMs = (await res?.json().catch(() => null))?.retryAfterMs ?? 0;
  await sleep(backoffWithJitter(attempt++, { baseMs: 1000, maxMs: 8000, floorMs: askedMs }));
}
```

## Three things to be careful about

- **Retries multiply.** The app tries 5 times. For each of those, the API tries
  the gateway 3 times. That is up to 15 calls to a gateway that is already in
  trouble. Retry many times at **one** layer, usually the client, and keep the
  other layers short.
- **Retry only what is safe and can succeed.** Safe: the request has an
  idempotency key. Can succeed: no answer, `429`, `5xx`, `P2034`. Do not retry
  a declined card or a `400`.
- **Jitter is the client's half.** A server must also protect itself: a rate
  limit, and a fast `503` with a wait when it is overloaded. Jitter makes the
  herd smaller. It does not replace a limit.

## One payment, from start to finish

Now put the whole section together. One customer, one payment, two taps.

![Request A inserts the key row and finishes at 202 ms. Request B is refused with 409 at 63 ms, retries after its jittered wait and gets the saved receipt.](herd-4-timeline.svg)

```flow
{
  "title": "One payment, two requests, one charge",
  "counter": { "label": "Customer charged", "prefix": "$", "expected": 50 },
  "actors": [
    { "id": "phone", "label": "Mobile app", "icon": "phone" },
    { "id": "api", "label": "Payment API", "icon": "server" },
    { "id": "db", "label": "Key table", "icon": "database" },
    { "id": "psp", "label": "Payment gateway", "icon": "bank" }
  ],
  "steps": [
    { "title": "t = 0 ms. The app sends request A.", "text": "With an idempotency key that the app made for this payment.", "from": "phone", "to": "api", "label": "POST /payments (A)",
      "status": { "phone": { "text": "Processing payment", "tone": "info" } } },
    { "title": "t = 11 ms. A inserts the key row.", "text": "1 row is added. A owns the key. The state is STARTED.", "from": "api", "to": "db", "label": "INSERT key",
      "status": { "db": { "text": "STARTED", "tone": "warn" }, "api": { "text": "A: charging", "tone": "info" } } },
    { "title": "t = 50 ms. The user taps again.", "text": "Request B, with the same key.", "from": "phone", "to": "api", "label": "POST /payments (B)" },
    { "title": "t = 61 ms. B inserts the same key.", "text": "0 rows are added. The key exists, and its state is STARTED.", "from": "api", "to": "db", "label": "INSERT key" },
    { "title": "t = 63 ms. B gets 409.", "text": "The first request is still running. Wait 1,150 ms. Another client would get another number.", "from": "api", "to": "phone", "label": "409, wait 1,150 ms",
      "status": { "phone": { "text": "Waiting 1,150 ms", "tone": "warn" } } },
    { "title": "t = 200 ms. The gateway confirms the charge.", "from": "psp", "to": "api", "label": "charged", "count": 50,
      "status": { "psp": { "text": "Charged $50", "tone": "ok" } } },
    { "title": "t = 201 ms. A saves the payment and the response.", "text": "One transaction. The state changes from STARTED to COMPLETED.", "from": "api", "to": "db", "label": "COMPLETED + response",
      "status": { "db": { "text": "COMPLETED", "tone": "ok" } } },
    { "title": "t = 202 ms. A answers with the receipt.", "from": "api", "to": "phone", "label": "201 + receipt",
      "status": { "api": { "text": "A: done", "tone": "ok" }, "phone": { "text": "Receipt: $50", "tone": "ok" } } },
    { "title": "t = 1,213 ms. The app retries B.", "text": "After its jittered wait. The same POST, the same key.", "from": "phone", "to": "api", "label": "POST /payments (B)" },
    { "title": "t = 1,224 ms. B reads the row: COMPLETED.", "from": "db", "to": "api", "label": "saved response" },
    { "title": "t = 1,226 ms. B answers with the same receipt.", "text": "The gateway is not called. The customer was charged one time.", "from": "api", "to": "phone", "label": "201 + receipt",
      "status": { "phone": { "text": "Receipt: $50", "tone": "ok" } } }
  ]
}
```

Two HTTP requests, a conflict and a retry. The customer sees one payment and
one receipt, and knows nothing about the rest.

## What we built

![The seven problems of this section and the mechanism that stops each one.](herd-5-recap.svg)

| Problem | Mechanism | Lesson |
|---|---|---|
| A retry looks like a new payment | An idempotency key for each intent to pay | [5](05-solution-2-idempotency-keys-with-redis.md) |
| Two requests check at the same instant | One atomic step: `SET` with `NX` | [5](05-solution-2-idempotency-keys-with-redis.md) |
| The key and the payment must agree | A unique key in the same transaction | [6](06-solution-3-idempotency-keys-in-the-database.md) |
| A server dies while it holds the key | The age of the key: wait, then take over | [7](07-when-the-server-crashes-mid-payment.md) |
| The dead server may have charged the card | The same key goes to the gateway | [7](07-when-the-server-crashes-mid-payment.md) |
| A state that nobody planned for | Every key expires after 24 hours | [7](07-when-the-server-crashes-mid-payment.md) |
| Everybody retries at the same instant | Backoff with jitter | This lesson |

All of these work together for one guarantee:

> The same key always gives the same result, however many retries arrive.

## Key takeaways

- A **thundering herd** is many clients that fail together and then retry
  together. A healthy system can overload itself this way.
- **Jitter** is a random part in each wait. It changes only the timing, and
  that is enough to turn a wall into a wave.
- **Backoff** doubles the wait. With jitter, each window is two times as wide,
  so the rate of arrivals halves.
- Keep it in **one function**, and use it in every place that waits: the app,
  the gateway call, the transaction retry, and the wait that the server sends.
- Put the jitter **on top of** the server's minimum. `Math.max` puts the
  clients back in step.
- Every retry needs a **limit**, a **filter** for what can succeed, and an
  **idempotency key** that makes it safe.

## What comes next

Every lesson so far said that the app makes the key. What if the server makes
it instead? That design looks complete, and it has a hole. See
[Who makes the key?](09-who-makes-the-key.md)
