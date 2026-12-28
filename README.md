# PagePulse

> **Track 1 — Resolution 01: "Read More Books"**  
> *Build something that helps people read more and remember it.*

PagePulse pairs a focused, dark-ink editorial reading desk with an active-recall memory engine. Instead of letting books vanish after you close the cover, PagePulse turns your daily reading habit into durable knowledge through page-goal streaks, quote capture, and **SM-2 spaced-repetition flashcards**.

---

## Features

- **Editorial Book Shelf**: Track books across *Currently Reading*, *Completed*, and *Want to Read* with real-time progress bars and page milestones.
- **Daily Reading Streak & Velocity Tracker**: Log daily pages and reading minutes, customize your daily page goal, and visualize your 14-day reading momentum and streak count.
- **Highlight & Reflection Vault**: Save memorable passages with page numbers and personal notes, filterable by book, with one-click conversion to recall cards.
- **SM-2 Spaced-Repetition Recall Quiz**: Interactive flip-card review queue powered by the SuperMemo-2 algorithm (**Again / Good / Easy**), dynamically scheduling intervals and adjusting ease factors.
- **AI Recall & Summary Generator**: Distills passages or chapter notes into a concise 3-point takeaway summary and active-recall Q&A cards. Uses **Sarvam AI** (`SARVAM_API_KEY`) when configured, with a seamless built-in offline synthesis engine when no API key is present.
- **Zero External Dependencies**: Built purely on Node.js v22 built-in modules (`http`, `fs`, `path`, `crypto`, `node:test`, `node:assert`) with atomic JSON file persistence (`data/store.json`).

---

## Quick Start

### Prerequisites

- **Node.js v22+**

### Run Locally

```bash
npm start
```

Open **http://localhost:3001** in your browser.

### Optional Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | HTTP server port |
| `SARVAM_API_KEY` | *(unset)* | Optional Sarvam AI API subscription key for live AI recall card & summary generation. When unset or offline, PagePulse automatically uses its built-in offline recall generator. |
| `PAGEPULSE_DATA_FILE` | `./data/store.json` | Override path for the JSON persistence file |

Example with Sarvam AI enabled:

```bash
SARVAM_API_KEY=your_api_key_here PORT=3001 npm start
```

---

## Running Tests

```bash
npm test
```

Runs the `node:test` suite covering static file serving, path traversal protection, Books/Sessions/Highlights/Cards REST APIs, streak calculation, SM-2 scheduling math, and AI recall generation (both offline fallback and mocked Sarvam API).

---

## Project Structure

```text
01-read-more-books/
├── package.json
├── README.md
├── server.js          # HTTP static server, REST API, SM-2 engine, JSON store, Sarvam AI + offline fallback
├── data/
│   └── store.json     # Auto-created persisted state on first run
├── public/
│   ├── index.html     # Editorial dark-ink reading UI
│   ├── styles.css     # Custom typography, layout, card flip & heatmap styling
│   └── app.js         # Client state, API sync, SM-2 quiz, AI recall generator
└── tests/
    └── app.test.js    # Automated API, static, and SM-2 tests (node:test + node:assert)
```
