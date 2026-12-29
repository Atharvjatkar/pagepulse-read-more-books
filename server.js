'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sarvamSuite = require('./sarvam-suite');

const DEFAULT_PORT = Number(process.env.PORT) || 3001;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_FILE = process.env.PAGEPULSE_DATA_FILE
  ? path.resolve(process.env.PAGEPULSE_DATA_FILE)
  : path.join(__dirname, 'data', 'store.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const VALID_BOOK_STATUSES = new Set(['reading', 'completed', 'want']);

function toISODate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return toISODate(dt);
}

function generateId(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Compute SM-2 spaced repetition next state.
 * Supports rating strings ('again' | 'good' | 'easy') or numeric quality (0..5).
 */
function sm2Review(card, rating, today = toISODate()) {
  const ratingMap = {
    again: 1,
    hard: 3,
    good: 4,
    easy: 5,
  };

  const quality =
    typeof rating === 'number'
      ? Math.max(0, Math.min(5, Math.round(rating)))
      : ratingMap[String(rating || '').toLowerCase()];

  if (quality === undefined) {
    throw new Error('Invalid rating. Expected "again", "good", "easy", or 0-5.');
  }

  let repetitions = Number.isFinite(card.repetitions) ? card.repetitions : 0;
  let interval = Number.isFinite(card.interval) ? card.interval : 0;
  let easeFactor = Number.isFinite(card.easeFactor) ? card.easeFactor : 2.5;

  if (quality < 3) {
    repetitions = 0;
    interval = 0;
    easeFactor = Math.max(1.3, +(easeFactor - 0.2).toFixed(2));
  } else {
    if (repetitions === 0) {
      interval = quality === 5 ? 4 : 1;
    } else if (repetitions === 1) {
      interval = quality === 5 ? 8 : 6;
    } else {
      const multiplier = quality === 5 ? easeFactor * 1.3 : easeFactor;
      interval = Math.max(1, Math.round(interval * multiplier));
    }
    repetitions += 1;
    const efDelta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
    easeFactor = Math.max(1.3, +(easeFactor + efDelta).toFixed(2));
  }

  const dueDate = interval === 0 ? today : addDays(today, interval);

  return {
    ...card,
    repetitions,
    interval,
    easeFactor,
    dueDate,
    lastReviewedAt: new Date().toISOString(),
    reviewCount: (card.reviewCount || 0) + 1,
  };
}

/**
 * Preview next intervals for Again / Good / Easy without mutating the card.
 */
function getReviewPreviews(card, today = toISODate()) {
  return {
    again: sm2Review(card, 'again', today).interval,
    good: sm2Review(card, 'good', today).interval,
    easy: sm2Review(card, 'easy', today).interval,
  };
}

/**
 * Calculate reading streaks, daily totals, and 14-day history.
 */
function calculateStreaks(sessions, dailyGoal = 25, today = toISODate()) {
  const byDate = new Map();
  for (const s of sessions) {
    const dateKey = (s.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const prev = byDate.get(dateKey) || { pages: 0, minutes: 0, count: 0 };
    byDate.set(dateKey, {
      pages: prev.pages + (Number(s.pagesRead) || 0),
      minutes: prev.minutes + (Number(s.minutes) || 0),
      count: prev.count + 1,
    });
  }

  const todayStats = byDate.get(today) || { pages: 0, minutes: 0, count: 0 };

  // Current streak: counts consecutive days with >0 pages ending today (or yesterday if not logged yet today)
  let currentStreak = 0;
  let cursor = today;
  if (!byDate.has(today) || byDate.get(today).pages <= 0) {
    cursor = addDays(today, -1);
  }
  while (byDate.has(cursor) && byDate.get(cursor).pages > 0) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  // Longest streak across all recorded dates
  const activeDates = Array.from(byDate.entries())
    .filter(([, v]) => v.pages > 0)
    .map(([d]) => d)
    .sort();

  let longestStreak = 0;
  let run = 0;
  let prevDate = null;
  for (const d of activeDates) {
    if (prevDate && addDays(prevDate, 1) === d) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
    prevDate = d;
  }

  // Last 14 days history (oldest to newest)
  const history = [];
  for (let offset = 13; offset >= 0; offset -= 1) {
    const date = addDays(today, -offset);
    const entry = byDate.get(date) || { pages: 0, minutes: 0, count: 0 };
    history.push({
      date,
      pages: entry.pages,
      minutes: entry.minutes,
      goalMet: entry.pages >= dailyGoal,
    });
  }

  const totalPagesRead = sessions.reduce((sum, s) => sum + (Number(s.pagesRead) || 0), 0);
  const totalMinutes = sessions.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

  return {
    todayPages: todayStats.pages,
    todayMinutes: todayStats.minutes,
    dailyGoal,
    goalProgress: dailyGoal > 0 ? Math.min(100, Math.round((todayStats.pages / dailyGoal) * 100)) : 100,
    currentStreak,
    longestStreak,
    totalPagesRead,
    totalMinutes,
    history,
  };
}

/**
 * Built-in offline recall & takeaway synthesizer when SARVAM_API_KEY is absent or unavailable.
 */
function generateOfflineRecall({ bookTitle = 'Your Book', author = '', text = '', chapter = '' }) {
  const cleanText = String(text || '').trim();
  const sentences = cleanText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);

  const contextLabel = chapter ? `${bookTitle} (${chapter})` : bookTitle;

  // Extract salient keywords for cloze / concept recall
  const stopWords = new Set([
    'about', 'above', 'after', 'again', 'against', 'among', 'because', 'before',
    'being', 'below', 'between', 'could', 'doing', 'during', 'every', 'first',
    'found', 'great', 'having', 'however', 'might', 'never', 'other', 'should',
    'since', 'small', 'still', 'study', 'their', 'there', 'these', 'thing',
    'think', 'those', 'through', 'under', 'until', 'using', 'where', 'which',
    'while', 'without', 'would', 'years', 'people', 'system', 'systems', 'makes',
  ]);

  const wordFreq = new Map();
  for (const token of cleanText.toLowerCase().match(/[a-z]{5,}/g) || []) {
    if (!stopWords.has(token)) {
      wordFreq.set(token, (wordFreq.get(token) || 0) + 1);
    }
  }
  const topTerms = Array.from(wordFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([w]) => w);

  const summary = [];
  if (sentences.length > 0) {
    summary.push(sentences[0]);
  }
  if (sentences.length > 1) {
    summary.push(sentences[Math.min(sentences.length - 1, Math.floor(sentences.length / 2))]);
  }
  if (topTerms.length > 0) {
    summary.push(`Key concepts anchored in ${contextLabel}: ${topTerms.join(', ')}.`);
  }
  if (summary.length === 0) {
    summary.push(`Core reflection from ${contextLabel}${author ? ` by ${author}` : ''}.`);
  }

  const cards = [];

  if (sentences.length >= 1) {
    const primary = sentences[0];
    const focusTerm = topTerms[0];
    if (focusTerm && primary.toLowerCase().includes(focusTerm)) {
      const cloze = primary.replace(new RegExp(`\\b(${focusTerm})\\b`, 'i'), '_____');
      cards.push({
        front: `[${bookTitle}] Complete the core idea: "${cloze}"`,
        back: `${focusTerm.toUpperCase()} — ${primary}`,
      });
    } else {
      cards.push({
        front: `What is the central insight captured in ${contextLabel}?`,
        back: primary,
      });
    }
  }

  if (sentences.length >= 2) {
    cards.push({
      front: `In ${contextLabel}, what supporting mechanism or consequence follows from the main argument?`,
      back: sentences[1],
    });
  } else {
    cards.push({
      front: `How would you apply or test the idea from ${contextLabel} in practice?`,
      back: cleanText || `Connect the main takeaway of ${contextLabel} to a real decision or habit this week.`,
    });
  }

  cards.push({
    front: `Active Synthesis (${bookTitle}): Explain "${topTerms[0] || 'this passage'}" in your own words without looking back.`,
    back: cleanText.length > 260 ? `${cleanText.slice(0, 257)}...` : cleanText || `Summarize ${contextLabel} in two sentences.`,
  });

  return {
    provider: 'offline',
    summary: summary.slice(0, 3),
    cards: cards.slice(0, 3),
  };
}

function computeOfflineRetentionAnalysis(text) {
  const clean = String(text || '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const technicalTerms = words.filter((w) => w.length >= 8).length;
  const difficulty =
    wordCount > 45 || technicalTerms >= 5
      ? 'Dense'
      : wordCount > 20 || technicalTerms >= 2
      ? 'Intermediate'
      : 'Foundational';
  const clarityScore = wordCount >= 12 && wordCount <= 90 ? 4 : 3;
  const retentionPriority = Math.min(0.95, Math.max(0.55, +(0.6 + Math.min(0.3, technicalTerms * 0.04)).toFixed(2)));
  return {
    provider: 'offline',
    highRetentionValue: retentionPriority >= 0.65,
    retentionConfidence: retentionPriority,
    difficulty,
    clarityScore,
  };
}

/**
 * Generate recall cards, summary, Prism retention analysis, and optional Indic translation
 * via Sarvam AI when SARVAM_API_KEY is configured, falling back gracefully offline.
 */
async function generateRecallWithAI(input, fetchImpl = globalThis.fetch) {
  const apiKey = (process.env.SARVAM_API_KEY || '').trim();
  const targetLanguage = String(input.targetLanguage || 'en-IN').trim() || 'en-IN';
  const offlineRetention = computeOfflineRetentionAnalysis(input.text);

  if (!apiKey || typeof fetchImpl !== 'function') {
    return {
      ...generateOfflineRecall(input),
      retentionAnalysis: offlineRetention,
      targetLanguage,
      translatedSummary: null,
    };
  }

  const systemPrompt =
    'You are an expert reading memory coach. Given a book title, optional chapter, and passage or notes, respond ONLY with valid JSON matching: {"summary":["bullet 1","bullet 2","bullet 3"],"cards":[{"front":"question","back":"concise answer"}]}. Generate 2 to 3 crisp active-recall flashcards.';

  const userPrompt = [
    `Book: ${input.bookTitle || 'Untitled'}`,
    input.author ? `Author: ${input.author}` : '',
    input.chapter ? `Section/Page: ${input.chapter}` : '',
    `Passage/Notes:\n${input.text}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const chatPromise = fetchImpl('https://api.sarvam.ai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': apiKey,
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'sarvam-105b',
        reasoning_effort: 'low',
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(12000),
    });

    const prismPromise = sarvamSuite
      .decide({
        apiKey,
        fetchImpl,
        state: `Book: ${input.bookTitle || 'Untitled'}. Passage: ${String(input.text || '').slice(0, 900)}`,
        questions: {
          high_retention_value: {
            type: 'noul',
            instructions: 'Is this passage high-leverage conceptual knowledge worth turning into spaced-repetition flashcards?',
          },
          difficulty: {
            type: 'choice',
            instructions: 'Estimate cognitive difficulty for active recall',
            criteria: {
              Foundational: 'Simple intuitive idea',
              Intermediate: 'Requires synthesis of 2+ concepts',
              Dense: 'Technical or nuanced multi-step logic',
            },
          },
          clarity_score: {
            type: 'score',
            instructions: 'Rate clarity of this passage from 1 to 5',
            criteria: ['1 - Very murky', '2 - Abstract', '3 - Clear', '4 - Crisp', '5 - Crystal clear'],
          },
        },
        timeoutMs: 10000,
      })
      .catch(() => null);

    const [response, prismResult] = await Promise.all([chatPromise, prismPromise]);

    if (!response.ok) {
      const offline = generateOfflineRecall(input);
      return {
        ...offline,
        retentionAnalysis: offlineRetention,
        targetLanguage,
        translatedSummary: null,
        fallback: true,
        fallbackReason: `Sarvam API returned HTTP ${response.status}`,
      };
    }

    const payload = await response.json();
    const rawContent = payload?.choices?.[0]?.message?.content || '';
    const parsed = sarvamSuite.parseJsonFromLLM(rawContent);
    if (!parsed) {
      const offline = generateOfflineRecall(input);
      return {
        ...offline,
        retentionAnalysis: offlineRetention,
        targetLanguage,
        translatedSummary: null,
        fallback: true,
        fallbackReason: 'Could not parse JSON from Sarvam AI response',
      };
    }
    const summary = Array.isArray(parsed.summary)
      ? parsed.summary.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
      : [];
    const cards = Array.isArray(parsed.cards)
      ? parsed.cards
          .filter((c) => c && c.front && c.back)
          .map((c) => ({ front: String(c.front).trim(), back: String(c.back).trim() }))
          .slice(0, 4)
      : [];

    if (cards.length === 0) {
      const offline = generateOfflineRecall(input);
      return {
        ...offline,
        retentionAnalysis: offlineRetention,
        targetLanguage,
        translatedSummary: null,
        fallback: true,
        fallbackReason: 'Sarvam AI returned no recall cards',
      };
    }

    const finalSummary = summary.length > 0 ? summary : generateOfflineRecall(input).summary;
    const prismAnswers = prismResult?.answers;
    const retentionAnalysis =
      prismAnswers && prismAnswers.difficulty
        ? {
            provider: 'sarvam-prism',
            highRetentionValue: (prismAnswers.high_retention_value?.noul ?? 0.7) >= 0.5,
            retentionConfidence: Number((prismAnswers.high_retention_value?.noul ?? 0.7).toFixed(2)),
            difficulty: prismAnswers.difficulty?.choice || offlineRetention.difficulty,
            clarityScore: Number(prismAnswers.clarity_score?.score || offlineRetention.clarityScore),
          }
        : offlineRetention;

    let translatedSummary = null;
    if (targetLanguage && targetLanguage !== 'en-IN') {
      try {
        const joined = finalSummary.join(' ');
        const tr = await sarvamSuite.translateText({
          apiKey,
          fetchImpl,
          input: joined,
          sourceLanguageCode: 'en-IN',
          targetLanguageCode: targetLanguage,
        });
        translatedSummary = tr.translatedText || null;
      } catch {
        translatedSummary = null;
      }
    }

    return {
      provider: 'sarvam',
      model: 'sarvam-105b',
      summary: finalSummary,
      cards,
      retentionAnalysis,
      targetLanguage,
      translatedSummary,
    };
  } catch (err) {
    const offline = generateOfflineRecall(input);
    return {
      ...offline,
      retentionAnalysis: offlineRetention,
      targetLanguage,
      translatedSummary: null,
      fallback: true,
      fallbackReason: err.message || 'Network error calling Sarvam AI',
    };
  }
}

function createSeedData(today = toISODate()) {
  const book1Id = 'book_atomic';
  const book2Id = 'book_moonwalking';
  const book3Id = 'book_design';

  const hl1Id = 'hl_systems';
  const hl2Id = 'hl_palace';
  const hl3Id = 'hl_affordance';

  return {
    settings: {
      dailyGoal: 25,
    },
    books: [
      {
        id: book1Id,
        title: 'Make It Stick',
        author: 'Peter C. Brown, Henry L. Roediger III',
        totalPages: 336,
        currentPage: 184,
        status: 'reading',
        color: '#c97b4b',
        createdAt: addDays(today, -12),
      },
      {
        id: book2Id,
        title: 'Moonwalking with Einstein',
        author: 'Joshua Foer',
        totalPages: 307,
        currentPage: 307,
        status: 'completed',
        color: '#5fb894',
        createdAt: addDays(today, -28),
      },
      {
        id: book3Id,
        title: 'The Design of Everyday Things',
        author: 'Don Norman',
        totalPages: 368,
        currentPage: 62,
        status: 'reading',
        color: '#6b8fd4',
        createdAt: addDays(today, -5),
      },
    ],
    sessions: [
      { id: 'sess_1', bookId: book1Id, date: addDays(today, -4), pagesRead: 26, minutes: 32, note: 'Chapter 2 on retrieval practice' },
      { id: 'sess_2', bookId: book1Id, date: addDays(today, -3), pagesRead: 30, minutes: 38, note: 'Interleaving vs blocked drills' },
      { id: 'sess_3', bookId: book3Id, date: addDays(today, -2), pagesRead: 28, minutes: 34, note: 'Signifiers & conceptual models' },
      { id: 'sess_4', bookId: book1Id, date: addDays(today, -1), pagesRead: 32, minutes: 40, note: 'Desirable difficulties' },
      { id: 'sess_5', bookId: book3Id, date: today, pagesRead: 18, minutes: 22, note: 'Gulf of execution and evaluation' },
    ],
    highlights: [
      {
        id: hl1Id,
        bookId: book1Id,
        page: 43,
        quote: 'Retrieval practice—recalling facts or concepts or events from memory—is a more effective learning strategy than review by rereading.',
        note: 'Fluency from rereading tricks us into mistaking familiarity for mastery.',
        createdAt: addDays(today, -3),
      },
      {
        id: hl2Id,
        bookId: book2Id,
        page: 94,
        quote: 'Our brains are exceptionally good at remembering spatial locations and vivid, bizarre imagery.',
        note: 'Use familiar rooms as anchors in a memory palace.',
        createdAt: addDays(today, -10),
      },
      {
        id: hl3Id,
        bookId: book3Id,
        page: 14,
        quote: 'Affordances determine what actions are possible. Signifiers communicate where the action should take place.',
        note: 'A flat plate on a door signifies pushing; a handle affords pulling.',
        createdAt: today,
      },
    ],
    cards: [
      {
        id: 'card_1',
        bookId: book1Id,
        highlightId: hl1Id,
        front: 'Why does rereading a chapter create an "illusion of competence" compared to active recall?',
        back: 'Rereading increases text fluency and familiarity without forcing the brain to reconstruct pathways, whereas retrieval strengthens memory traces.',
        repetitions: 0,
        interval: 0,
        easeFactor: 2.5,
        dueDate: today,
        reviewCount: 0,
      },
      {
        id: 'card_2',
        bookId: book2Id,
        highlightId: hl2Id,
        front: 'What two human cognitive strengths does the Method of Loci (Memory Palace) exploit?',
        back: 'Spatial navigation memory (familiar routes/places) paired with vivid, unusual visual imagery.',
        repetitions: 1,
        interval: 1,
        easeFactor: 2.5,
        dueDate: today,
        reviewCount: 1,
      },
      {
        id: 'card_3',
        bookId: book3Id,
        highlightId: hl3Id,
        front: 'How do affordances differ from signifiers according to Don Norman?',
        back: 'Affordances are the possible interactions between an object and an actor; signifiers are the perceivable cues indicating where and how to act.',
        repetitions: 0,
        interval: 0,
        easeFactor: 2.5,
        dueDate: today,
        reviewCount: 0,
      },
    ],
  };
}

function createEmptyData() {
  return {
    settings: { dailyGoal: 25 },
    books: [],
    sessions: [],
    highlights: [],
    cards: [],
  };
}

class JsonStore {
  constructor(filePath, { seed = true } = {}) {
    this.filePath = filePath;
    this.seed = seed;
    this.data = this._load();
  }

  _load() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(this.filePath)) {
      const initial = this.seed ? createSeedData() : createEmptyData();
      this._writeSync(initial);
      return initial;
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      settings: parsed.settings || { dailyGoal: 25 },
      books: Array.isArray(parsed.books) ? parsed.books : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      highlights: Array.isArray(parsed.highlights) ? parsed.highlights : [],
      cards: Array.isArray(parsed.cards) ? parsed.cards : [],
    };
  }

  _writeSync(data) {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  save() {
    this._writeSync(this.data);
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  let relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  // Block path traversal attempts
  if (relPath.includes('..') || path.isAbsolute(relPath)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  const resolved = path.resolve(PUBLIC_DIR, relPath);
  const publicRoot = path.resolve(PUBLIC_DIR);
  if (!resolved.startsWith(publicRoot + path.sep) && resolved !== publicRoot) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    sendText(res, 404, 'Not Found');
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(resolved);
  res.writeHead(200, {
    'Content-Type': mimeType,
    'Content-Length': content.length,
  });
  res.end(content);
}

function createServer(options = {}) {
  const dataFile = options.dataFile ? path.resolve(options.dataFile) : DEFAULT_DATA_FILE;
  const seed = options.seed !== undefined ? Boolean(options.seed) : true;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const store = new JsonStore(dataFile, { seed });

  const buildDashboardState = () => {
    const today = toISODate();
    const dailyGoal = Number(store.data.settings?.dailyGoal) || 25;
    const streaks = calculateStreaks(store.data.sessions, dailyGoal, today);
    const cardsWithPreview = store.data.cards.map((c) => ({
      ...c,
      isDue: !c.dueDate || c.dueDate <= today,
      previews: getReviewPreviews(c, today),
    }));
    const dueCards = cardsWithPreview.filter((c) => c.isDue);

    return {
      today,
      aiMode: process.env.SARVAM_API_KEY ? 'sarvam' : 'offline',
      settings: { dailyGoal },
      streaks,
      books: store.data.books,
      sessions: [...store.data.sessions].sort((a, b) => (b.date || '').localeCompare(a.date || '')),
      highlights: [...store.data.highlights].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      cards: cardsWithPreview,
      dueCards,
    };
  };

  const server = http.createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    const rawUrlPath = (req.url || '/').split('?')[0];
    if (/(^|[\\/])\.\.([\\/]|$)/i.test(rawUrlPath) || /%2e%2e/i.test(rawUrlPath)) {
      sendText(res, 403, 'Forbidden');
      return;
    }
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    try {
      // Static assets & root UI
      if (!pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendText(res, 405, 'Method Not Allowed');
          return;
        }
        serveStatic(pathname, res);
        return;
      }

      // Sarvam AI Full Suite endpoints
      if (
        await sarvamSuite.handleSarvamRoutes(req, res, pathname, method, {
          appName: 'PagePulse',
          appRole: 'reading memory & active recall coach',
        })
      ) {
        return;
      }

      // Health
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          service: 'pagepulse',
          aiMode: process.env.SARVAM_API_KEY ? 'sarvam' : 'offline',
        });
        return;
      }

      // Full dashboard state
      if (pathname === '/api/state' && method === 'GET') {
        sendJson(res, 200, buildDashboardState());
        return;
      }

      // Settings (daily page goal)
      if (pathname === '/api/settings' && method === 'PATCH') {
        const body = await readJsonBody(req);
        const goal = Number(body.dailyGoal);
        if (!Number.isFinite(goal) || goal < 1 || goal > 500) {
          sendJson(res, 400, { error: 'dailyGoal must be between 1 and 500.' });
          return;
        }
        store.data.settings = { ...store.data.settings, dailyGoal: Math.round(goal) };
        store.save();
        sendJson(res, 200, { settings: store.data.settings, streaks: calculateStreaks(store.data.sessions, store.data.settings.dailyGoal) });
        return;
      }

      // Books collection
      if (pathname === '/api/books' && method === 'GET') {
        sendJson(res, 200, { books: store.data.books });
        return;
      }

      if (pathname === '/api/books' && method === 'POST') {
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        const author = String(body.author || '').trim() || 'Unknown Author';
        const totalPages = Number(body.totalPages);
        const currentPage = Math.max(0, Number(body.currentPage) || 0);
        const status = VALID_BOOK_STATUSES.has(body.status) ? body.status : currentPage > 0 ? 'reading' : 'want';

        if (!title) {
          sendJson(res, 400, { error: 'Book title is required.' });
          return;
        }
        if (!Number.isFinite(totalPages) || totalPages < 1) {
          sendJson(res, 400, { error: 'totalPages must be a positive number.' });
          return;
        }

        const clampedPage = Math.min(Math.round(totalPages), Math.round(currentPage));
        const finalStatus = clampedPage >= Math.round(totalPages) ? 'completed' : status;
        const palette = ['#c97b4b', '#5fb894', '#6b8fd4', '#b983d4', '#d4a64f'];
        const color = body.color || palette[store.data.books.length % palette.length];

        const book = {
          id: generateId('book'),
          title,
          author,
          totalPages: Math.round(totalPages),
          currentPage: clampedPage,
          status: finalStatus,
          color,
          createdAt: toISODate(),
        };
        store.data.books.unshift(book);
        store.save();
        sendJson(res, 201, { book });
        return;
      }

      // Book item
      const bookMatch = pathname.match(/^\/api\/books\/([^/]+)$/);
      if (bookMatch) {
        const bookId = decodeURIComponent(bookMatch[1]);
        const idx = store.data.books.findIndex((b) => b.id === bookId);
        if (idx === -1) {
          sendJson(res, 404, { error: 'Book not found.' });
          return;
        }

        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const book = { ...store.data.books[idx] };
          if (body.title !== undefined) {
            const t = String(body.title).trim();
            if (!t) {
              sendJson(res, 400, { error: 'Book title cannot be empty.' });
              return;
            }
            book.title = t;
          }
          if (body.author !== undefined) book.author = String(body.author).trim() || book.author;
          if (body.totalPages !== undefined) {
            const tp = Number(body.totalPages);
            if (!Number.isFinite(tp) || tp < 1) {
              sendJson(res, 400, { error: 'totalPages must be a positive number.' });
              return;
            }
            book.totalPages = Math.round(tp);
          }
          if (body.currentPage !== undefined) {
            const cp = Number(body.currentPage);
            if (!Number.isFinite(cp) || cp < 0) {
              sendJson(res, 400, { error: 'currentPage must be 0 or greater.' });
              return;
            }
            book.currentPage = Math.min(book.totalPages, Math.round(cp));
          }
          if (body.status !== undefined && VALID_BOOK_STATUSES.has(body.status)) {
            book.status = body.status;
          }
          if (book.currentPage >= book.totalPages) {
            book.status = 'completed';
          }
          store.data.books[idx] = book;
          store.save();
          sendJson(res, 200, { book });
          return;
        }

        if (method === 'DELETE') {
          const [removed] = store.data.books.splice(idx, 1);
          store.data.highlights = store.data.highlights.filter((h) => h.bookId !== bookId);
          store.data.cards = store.data.cards.filter((c) => c.bookId !== bookId);
          store.data.sessions = store.data.sessions.filter((s) => s.bookId !== bookId);
          store.save();
          sendJson(res, 200, { deleted: removed });
          return;
        }
      }

      // Reading sessions & streaks
      if (pathname === '/api/sessions' && method === 'GET') {
        const dailyGoal = Number(store.data.settings?.dailyGoal) || 25;
        sendJson(res, 200, {
          sessions: store.data.sessions,
          streaks: calculateStreaks(store.data.sessions, dailyGoal),
        });
        return;
      }

      if (pathname === '/api/sessions' && method === 'POST') {
        const body = await readJsonBody(req);
        const bookId = String(body.bookId || '').trim();
        const pagesRead = Number(body.pagesRead);
        const minutes = Math.max(0, Math.round(Number(body.minutes) || 0));
        const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || ''))
          ? String(body.date)
          : toISODate();
        const note = String(body.note || '').trim();

        const bookIdx = store.data.books.findIndex((b) => b.id === bookId);
        if (bookIdx === -1) {
          sendJson(res, 404, { error: 'Referenced book not found.' });
          return;
        }
        if (!Number.isFinite(pagesRead) || pagesRead < 1) {
          sendJson(res, 400, { error: 'pagesRead must be at least 1.' });
          return;
        }

        const session = {
          id: generateId('sess'),
          bookId,
          date,
          pagesRead: Math.round(pagesRead),
          minutes,
          note,
        };
        store.data.sessions.push(session);

        // Advance the book's current page & status automatically
        const book = { ...store.data.books[bookIdx] };
        book.currentPage = Math.min(book.totalPages, (book.currentPage || 0) + session.pagesRead);
        book.status = book.currentPage >= book.totalPages ? 'completed' : 'reading';
        store.data.books[bookIdx] = book;

        store.save();
        const dailyGoal = Number(store.data.settings?.dailyGoal) || 25;
        sendJson(res, 201, {
          session,
          book,
          streaks: calculateStreaks(store.data.sessions, dailyGoal),
        });
        return;
      }

      // Highlights
      if (pathname === '/api/highlights' && method === 'GET') {
        const bookId = urlObj.searchParams.get('bookId');
        const list = bookId
          ? store.data.highlights.filter((h) => h.bookId === bookId)
          : store.data.highlights;
        sendJson(res, 200, { highlights: list });
        return;
      }

      if (pathname === '/api/highlights' && method === 'POST') {
        const body = await readJsonBody(req);
        const bookId = String(body.bookId || '').trim();
        const quote = String(body.quote || '').trim();
        const note = String(body.note || '').trim();
        const page = body.page !== undefined && body.page !== '' ? Math.max(1, Math.round(Number(body.page) || 1)) : null;

        if (!store.data.books.some((b) => b.id === bookId)) {
          sendJson(res, 404, { error: 'Referenced book not found.' });
          return;
        }
        if (!quote) {
          sendJson(res, 400, { error: 'Highlight quote is required.' });
          return;
        }

        const highlight = {
          id: generateId('hl'),
          bookId,
          page,
          quote,
          note,
          createdAt: toISODate(),
        };
        store.data.highlights.unshift(highlight);
        store.save();
        sendJson(res, 201, { highlight });
        return;
      }

      const hlMatch = pathname.match(/^\/api\/highlights\/([^/]+)$/);
      if (hlMatch && method === 'DELETE') {
        const hlId = decodeURIComponent(hlMatch[1]);
        const idx = store.data.highlights.findIndex((h) => h.id === hlId);
        if (idx === -1) {
          sendJson(res, 404, { error: 'Highlight not found.' });
          return;
        }
        const [removed] = store.data.highlights.splice(idx, 1);
        store.save();
        sendJson(res, 200, { deleted: removed });
        return;
      }

      // Recall cards
      if (pathname === '/api/cards' && method === 'GET') {
        const today = toISODate();
        const dueOnly = urlObj.searchParams.get('due') === 'true';
        const mapped = store.data.cards.map((c) => ({
          ...c,
          isDue: !c.dueDate || c.dueDate <= today,
          previews: getReviewPreviews(c, today),
        }));
        sendJson(res, 200, {
          cards: dueOnly ? mapped.filter((c) => c.isDue) : mapped,
        });
        return;
      }

      if (pathname === '/api/cards' && method === 'POST') {
        const body = await readJsonBody(req);
        const bookId = String(body.bookId || '').trim();
        const front = String(body.front || '').trim();
        const back = String(body.back || '').trim();
        const highlightId = body.highlightId ? String(body.highlightId) : null;

        if (!store.data.books.some((b) => b.id === bookId)) {
          sendJson(res, 404, { error: 'Referenced book not found.' });
          return;
        }
        if (!front || !back) {
          sendJson(res, 400, { error: 'Both card front (question) and back (answer) are required.' });
          return;
        }

        const today = toISODate();
        const card = {
          id: generateId('card'),
          bookId,
          highlightId,
          front,
          back,
          repetitions: 0,
          interval: 0,
          easeFactor: 2.5,
          dueDate: today,
          reviewCount: 0,
        };
        store.data.cards.unshift(card);
        store.save();
        sendJson(res, 201, {
          card: { ...card, isDue: true, previews: getReviewPreviews(card, today) },
        });
        return;
      }

      const cardReviewMatch = pathname.match(/^\/api\/cards\/([^/]+)\/review$/);
      if (cardReviewMatch && method === 'POST') {
        const cardId = decodeURIComponent(cardReviewMatch[1]);
        const idx = store.data.cards.findIndex((c) => c.id === cardId);
        if (idx === -1) {
          sendJson(res, 404, { error: 'Card not found.' });
          return;
        }
        const body = await readJsonBody(req);
        let updated;
        try {
          updated = sm2Review(store.data.cards[idx], body.rating);
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }
        store.data.cards[idx] = updated;
        store.save();
        const today = toISODate();
        sendJson(res, 200, {
          card: {
            ...updated,
            isDue: !updated.dueDate || updated.dueDate <= today,
            previews: getReviewPreviews(updated, today),
          },
        });
        return;
      }

      const cardMatch = pathname.match(/^\/api\/cards\/([^/]+)$/);
      if (cardMatch && method === 'DELETE') {
        const cardId = decodeURIComponent(cardMatch[1]);
        const idx = store.data.cards.findIndex((c) => c.id === cardId);
        if (idx === -1) {
          sendJson(res, 404, { error: 'Card not found.' });
          return;
        }
        const [removed] = store.data.cards.splice(idx, 1);
        store.save();
        sendJson(res, 200, { deleted: removed });
        return;
      }

      // AI Recall & Summary Generator
      if (pathname === '/api/ai/generate-recall' && method === 'POST') {
        const body = await readJsonBody(req);
        const text = String(body.text || '').trim();
        if (!text) {
          sendJson(res, 400, { error: 'Passage or notes text is required.' });
          return;
        }

        const book = store.data.books.find((b) => b.id === body.bookId);
        const bookTitle = String(body.bookTitle || book?.title || 'Your Book').trim();
        const author = String(body.author || book?.author || '').trim();
        const chapter = String(body.chapter || '').trim();
        const targetLanguage = String(body.targetLanguage || 'en-IN').trim();

        const generated = await generateRecallWithAI(
          { bookTitle, author, chapter, text, targetLanguage },
          fetchImpl
        );

        let savedCards = [];
        if (body.save === true && book) {
          const today = toISODate();
          savedCards = generated.cards.map((c) => ({
            id: generateId('card'),
            bookId: book.id,
            highlightId: body.highlightId || null,
            front: c.front,
            back: c.back,
            repetitions: 0,
            interval: 0,
            easeFactor: 2.5,
            dueDate: today,
            reviewCount: 0,
          }));
          store.data.cards.unshift(...savedCards);
          store.save();
        }

        sendJson(res, 200, {
          ...generated,
          savedCards,
        });
        return;
      }

      sendJson(res, 404, { error: 'API route not found.' });
    } catch (err) {
      const status = err.statusCode || 500;
      sendJson(res, status, { error: err.message || 'Internal server error' });
    }
  });

  server.store = store;
  return server;
}

if (require.main === module) {
  sarvamSuite.loadDotEnv(path.join(__dirname, '.env'));
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const server = createServer();
  server.listen(port, () => {
    const mode = process.env.SARVAM_API_KEY ? 'Sarvam AI enabled' : 'Offline synthesis mode';
    console.log(`PagePulse running at http://localhost:${port} (${mode})`);
  });
}

module.exports = {
  createServer,
  sm2Review,
  getReviewPreviews,
  calculateStreaks,
  generateOfflineRecall,
  generateRecallWithAI,
  toISODate,
  addDays,
};
