# Payment System Design

Notes on designing money-handling systems, written up from staff-engineer
interview simulations.

## Table of Contents

### 1. Preventing Duplicate Payments

| Note | What it covers |
|---|---|
| [Interview Question](preventing_duplicate_payment/question.md) | The flaky-network retry that charges a customer twice |
| [Solution 1: Check Recent Payments](preventing_duplicate_payment/1-solution-1.md) | The answer most candidates give — check the DB, then charge |
| [Issues with Solution 1](preventing_duplicate_payment/1-solution-2-issue.md) | The race window, and why time-based rules block valid payments |

### 2. Protecting Money

Content to be added.
