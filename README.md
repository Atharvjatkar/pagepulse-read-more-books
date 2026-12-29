# PagePulse — Read More Books & Remember It

> **Track 1 — Resolution 01: "Read More Books"**  
> *Build something that helps people read more and remember it.*

PagePulse pairs a focused, dark-ink editorial reading desk with a multi-model **Sarvam AI** active-recall engine and **SM-2 spaced-repetition flashcards**. Instead of letting books vanish after you close the cover, PagePulse turns your daily reading habit into durable knowledge.

---

## Sarvam AI Deep Integration

| Sarvam Capability | Model / Endpoint | Role in PagePulse |
| --- | --- | --- |
| **Recall & Summary Synthesis** | `sarvam-105b` (`/v1/chat/completions`) | Distills book passages or chapter notes into 3-point key takeaways and 2–3 active-recall Q&A cards (`POST /api/ai/generate-recall`). |
| **Retention Difficulty & Priority** | `sarvam-prism` (`/v2/systemone`) | Scores cognitive difficulty (`Foundational` / `Intermediate` / `Dense`), clarity (`1–5`), and flashcard retention confidence. |
| **Multilingual Summaries** | `sarvam-translate:v1` (`/translate`) | Translates distilled book takeaways into 10+ Indian languages (`hi-IN`, `ta-IN`, `te-IN`, `bn-IN`, `mr-IN`, etc.). |
| **Audio Recall Narration** | `bulbul:v4-flash` (`/text-to-speech`) | Reads distilled summaries aloud with **Listen (Bulbul v4)** directly in AI Recall Studio. |
| **Voice & Copilot Drawer** | `sarvam-105b-conversations`, `saaras:v4` | Embedded **Sarvam AI Studio** drawer (`public/sarvam-widget.js`) for book Q&A, voice notes (STT), and translation (`/api/sarvam/*`). |

When `SARVAM_API_KEY` is unset or offline, every core feature automatically falls back to PagePulse's deterministic synthesis engine.

---

## Features

- **Editorial Book Shelf**: Track books across *Currently Reading*, *Completed*, and *Want to Read* with real-time progress bars and page milestones.
- **Daily Reading Streak & 14-Day Rhythm**: Log daily pages and reading minutes, customize your daily page goal, and monitor streak momentum.
- **Highlight & Reflection Vault**: Save resonant passages with page numbers and reflections, and convert any highlight into AI recall cards in one click.
- **SM-2 Spaced-Repetition Recall Quiz**: Interactive flip-card review queue (**Again / Good / Easy**, keyboard shortcuts `Space`, `1/2/3`) with dynamic interval scheduling.
- **AI Recall Studio**: Generates takeaways, flashcards, Prism retention scores, Indic translations, and Bulbul v4 audio narration.
- **Zero External Dependencies**: Pure Node.js v22 built-ins (`http`, `fs`, `path`, `crypto`, `node:test`, `node:assert`) with atomic JSON persistence (`data/store.json`).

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
| `SARVAM_API_KEY` | *(unset)* | Sarvam AI subscription key (also auto-loaded from `.env`). |
| `PAGEPULSE_DATA_FILE` | `./data/store.json` | Override path for JSON persistence |

---

## 2-Minute Demo Walkthrough

1. **Log a Session**: On **Reading Desk**, select *Atomic Habits*, log `25` pages, and watch the 14-day rhythm chart and daily goal ring update.
2. **Generate AI Recall Pack**: Open the **AI Recall Studio** tab, pick a **Summary Language** (e.g., `Hindi` or `English`), and click **Load Demo Passage** (or paste your own notes).
3. **Inspect Multi-Model Output**: Review the **Sarvam Prism Retention Assessment**, 3 key takeaways from `sarvam-105b`, optional Indic translation, and click **Listen (Bulbul v4)** to play the audio summary.
4. **Save & Review with SM-2**: Click **Add All Cards to Deck**, switch to **Recall Quiz**, press `Space` to flip, and rate `Good` (`2`) or `Easy` (`3`) to schedule the next review interval.
5. **CLI Smoke Test**:
   ```bash
   curl -X POST http://localhost:3001/api/ai/generate-recall \
     -H "Content-Type: application/json" \
     -d '{"bookTitle":"Make It Stick","targetLanguage":"hi-IN","text":"Retrieval practice forces active memory reconstruction and beats passive rereading."}'
   ```

---

## Running Tests

```bash
npm test
# Optional live Sarvam SDK check:
python sarvam_test.py
```

---

## Project Structure

```text
01-read-more-books/
├── package.json
├── README.md
├── server.js                 # HTTP server, SM-2 engine, REST API, Sarvam AI + offline fallback
├── sarvam-suite.js           # Unified Sarvam AI client (105B, Prism, Bulbul v4, Saaras v4, Translate)
├── sarvam_test.py            # Python SDK live sanity check
├── .env.example              # Environment variable template
├── data/store.json           # Auto-created persisted state
├── public/
│   ├── index.html            # Editorial dark-ink reading UI
│   ├── styles.css            # Layout, card flip & heatmap styling
│   ├── app.js                # Client state, SM-2 quiz, AI recall & Bulbul audio
│   └── sarvam-widget.js      # Embedded Sarvam AI Studio drawer
└── tests/app.test.js         # Automated API, static, SM-2 & Sarvam tests
```
