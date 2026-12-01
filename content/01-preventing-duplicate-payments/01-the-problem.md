---
title: The duplicate payment problem
lede: A flaky network, a lost response, and a retry that charges the customer twice.
quiz:
  - q: The customer was charged twice. What actually failed?
    options:
      - The payment processor charged the wrong amount
      - The response to the phone was lost, so the user retried a payment that had already succeeded
      - The API rejected the first request
    answer: 1
    why: The first charge succeeded on the server. Only the confirmation was lost, so the phone and the server disagreed about what had happened.
  - q: Why did the API process the second tap?
    options:
      - It had no way to tell a retry from a brand new payment
      - The payment processor asked it to
      - The first payment had been refunded
    answer: 0
    why: With no protection, every POST /payments looks like a new request.
---

# Preventing Duplicate Payments

## The Problem

Start with the simplest possible setup: a mobile app on one side, an API on the
other. It sounds easy right up until you realise how many ways there are to get
it wrong.

A user opens the app and taps **Pay $50**.

1. The request leaves the phone and reaches the payment API.
2. The API calls the payment processor, which successfully charges $50.
3. The processor returns a success response to the API.
4. The API tries to send the confirmation back to the phone — **and the response
   never arrives.**

The network dropped. Maybe the user walked into an elevator. The reason does not
matter. What matters is the split in state:

| Component | Believes |
|---|---|
| Server | The payment succeeded |
| Phone | Nothing — it is still spinning |

The user sees no receipt and no success message, so they do what anyone would
do: they tap **Pay $50** again.

The mobile app treats this as a brand new request. The API has no protection, so
the payment processor charges another $50.

**The customer has been charged $100 instead of $50.** This is the classic
double payment bug.

## Sequence Diagram

```mermaid
sequenceDiagram
    actor User
    participant App as Mobile App
    participant API as Payment API
    participant PSP as Payment Processor

    User->>App: Taps "Pay $50"
    App->>API: POST /payments
    API->>PSP: Charge $50
    PSP-->>API: Success
    API--xApp: Response lost (flaky network)
    Note over User,App: Spinner forever — user panics

    User->>App: Taps "Pay $50" again
    App->>API: POST /payments (treated as new request)
    API->>PSP: Charge $50
    PSP-->>API: Success
    API-->>App: Success
    Note over User,PSP: Customer charged $100 instead of $50
```

## What to Solve For

**How do you design the system so the customer is charged only once, even when
the user retries the request or multiple requests arrive at the same time?**

> Before reading on, sketch your own answer using what you already know — HTTP,
> databases, Redis, whatever you have worked with. Thirty seconds is enough.
