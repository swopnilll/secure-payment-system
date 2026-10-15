# Agentic Notes

Personal notes on how agentic coding tools work, from the fundamentals up. Each note is a short lecture-style write-up, organised by level.

## Contents

### Intro: the agentic loop

| # | Note | Topics |
|---|------|--------|
| 1 | [How Claude Code works](agentic-loop/intro/1-how-claude-code-works.md) | Harness vs. model, choosing a model, stateless model, the assembled prompt, the agentic loop |
| 2 | [Claude.md and Skills](agentic-loop/intro/2-skill-settings.md) | Harness vs. model, choosing a model, stateless model, the assembled prompt, the agentic loop |

### [Payment system design](payment-system-design/readme.md)

Staff-engineer interview simulations on money-handling systems.

| # | Note | Topics |
|---|------|--------|
| 1 | [Interview question: duplicate payments](payment-system-design/preventing_duplicate_payment/question.md) | Flaky network, lost response, the retry that charges twice |
| 2 | [Solution 1: check recent payments](payment-system-design/preventing_duplicate_payment/1-solution-1.md) | The common answer, time-window query, check-then-act |
| 3 | [Issues with solution 1](payment-system-design/preventing_duplicate_payment/1-solution-2-issue.md) | Race conditions, the race window, false positives |

## How to read these notes

- Start with the **Intro** notes and go in numbered order.
- Each note ends with a quick recap you can use for revision.
