# Secure Payment System

A practical, lesson-by-lesson guide to designing systems that handle money: the
failure modes that show up in production, and how to design around them.

The notes are plain markdown in `content/`. A Next.js app turns them into a
tutorial site: a course menu, progress, diagrams, code blocks and quizzes.

## Run it

    npm install
    npm run dev

Then open http://localhost:3000.

## Add a note

1. Put a `.md` file in a section folder under `content/`. That is all: it is
   now a lesson. The number at the start of the file name sets its place.
2. Paste pictures next to the note and link them the usual way:
   `![caption](image.png)`.

```
content/
  01-preventing-duplicate-payments/     a section
    section.json                        its title, blurb and icon
    01-the-problem.md                   a lesson
    02-solution-1-check-recent-payments.md
    image.png                           a picture used by a note
  02-protecting-money/                  a section with no notes yet: "Coming soon"
```

For a new section, add a folder with a `section.json`:

```json
{ "title": "Protecting money", "blurb": "One line about it.", "icon": "shield" }
```

`icon` is the name of a file in `public/icons/` or `public/logos/`.

### What a note can use

| Markdown | Becomes |
|---|---|
| `# Heading` (the first one) | The lesson title |
| ```` ```mermaid ```` | A drawn diagram |
| ```` ```flow ```` | An animated walk-through with a play button. The format is at the top of `components/Flow.tsx`; `01-the-problem.md` has an example |
| ```` ```js ````, ```` ```sql ```` ... | A highlighted code block with a copy button |
| `> text` | A highlighted quote |
| `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` | A labelled callout |
| `![caption](image.png)` | A picture that opens full size when clicked |
| `[next](02-other-note.md)` | A link to that lesson |
| A table | A scrollable table |

Optional settings go at the top of the note:

```yaml
---
title: A title different from the first heading
lede: One sentence shown under the title.
mins: 4               # reading time; worked out from the length if left out
status: draft         # or: planned
quiz:
  - q: The question?
    options: [First answer, Second answer]
    answer: 1         # counts from 0
    why: Shown when the reader picks the right one.
---
```

## Deploy to Vercel

Import the repository at https://vercel.com/new. Vercel detects Next.js; no
settings are needed. Every page is built ahead of time from `content/`, so a
push with a new note publishes it.

## Layout

| Path | What it is |
|---|---|
| `content/` | The notes and their pictures |
| `app/` | Pages: the overview (`page.tsx`) and a lesson (`learn/[section]/[lesson]`) |
| `components/` | The frame, the markdown renderer, diagrams, quiz, progress |
| `lib/content.ts` | Reads `content/` into sections and lessons |
| `public/logos/` | Brand logos (from simple-icons) |
| `public/icons/` | Section icons |

Progress and the light or dark theme are stored in the browser only.
