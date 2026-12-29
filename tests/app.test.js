'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createServer,
  sm2Review,
  calculateStreaks,
  toISODate,
  addDays,
} = require('../server');

async function startTestServer(options = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagepulse-test-'));
  const dataFile = path.join(tempDir, 'store.json');
  const server = createServer({ dataFile, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    baseUrl,
    tempDir,
    dataFile,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

describe('SM-2 spaced repetition unit tests', () => {
  it('advances intervals on Good ratings and boosts EF on Easy', () => {
    const today = '2026-01-10';
    let card = {
      id: 'c1',
      front: 'Q',
      back: 'A',
      repetitions: 0,
      interval: 0,
      easeFactor: 2.5,
      dueDate: today,
    };

    card = sm2Review(card, 'good', today);
    assert.equal(card.repetitions, 1);
    assert.equal(card.interval, 1);
    assert.equal(card.dueDate, '2026-01-11');

    card = sm2Review(card, 'good', card.dueDate);
    assert.equal(card.repetitions, 2);
    assert.equal(card.interval, 6);
    assert.equal(card.dueDate, '2026-01-17');

    card = sm2Review(card, 'easy', card.dueDate);
    assert.equal(card.repetitions, 3);
    assert.ok(card.interval > 6);
    assert.equal(card.easeFactor, 2.6);
  });

  it('resets repetitions and schedules immediate review on Again while flooring EF at 1.3', () => {
    const today = '2026-01-10';
    let card = {
      id: 'c2',
      front: 'Q',
      back: 'A',
      repetitions: 4,
      interval: 22,
      easeFactor: 1.4,
      dueDate: today,
    };

    card = sm2Review(card, 'again', today);
    assert.equal(card.repetitions, 0);
    assert.equal(card.interval, 0);
    assert.equal(card.dueDate, today);
    assert.equal(card.easeFactor, 1.3);

    card = sm2Review(card, 'again', today);
    assert.equal(card.easeFactor, 1.3);
  });
});

describe('Streak calculation unit tests', () => {
  it('computes current streak, longest streak, and 14-day history', () => {
    const today = toISODate();
    const sessions = [
      { date: addDays(today, -6), pagesRead: 10, minutes: 12 },
      { date: addDays(today, -5), pagesRead: 20, minutes: 25 },
      { date: addDays(today, -4), pagesRead: 30, minutes: 35 },
      { date: addDays(today, -1), pagesRead: 15, minutes: 20 },
      { date: today, pagesRead: 28, minutes: 30 },
    ];

    const stats = calculateStreaks(sessions, 25, today);
    assert.equal(stats.todayPages, 28);
    assert.equal(stats.currentStreak, 2);
    assert.equal(stats.longestStreak, 3);
    assert.equal(stats.goalProgress, 100);
    assert.equal(stats.history.length, 14);
    assert.equal(stats.history[13].goalMet, true);
  });
});

describe('PagePulse HTTP server, static assets, and REST API', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestServer({ seed: true });
  });

  afterEach(async () => {
    if (ctx) await ctx.close();
  });

  it('serves static HTML, CSS, JS and blocks path traversal', async () => {
    const htmlRes = await fetch(`${ctx.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type'), /text\/html/);
    const html = await htmlRes.text();
    assert.match(html, /PagePulse/);

    const cssRes = await fetch(`${ctx.baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type'), /text\/css/);

    const jsRes = await fetch(`${ctx.baseUrl}/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get('content-type'), /javascript/);

    const missRes = await fetch(`${ctx.baseUrl}/nonexistent.js`);
    assert.equal(missRes.status, 404);

    // Send raw path traversal request using node:http so URL normalization doesn't strip '..'
    const http = require('node:http');
    const port = ctx.server.address().port;
    const traversalStatus = await new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/../server.js' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
    });
    assert.equal(traversalStatus, 403);
  });

  it('manages books CRUD and cascades deletion cleanly', async () => {
    const stateRes = await fetch(`${ctx.baseUrl}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.ok(state.books.length >= 3);

    // Validation check
    const badRes = await fetch(`${ctx.baseUrl}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '', totalPages: 100 }),
    });
    assert.equal(badRes.status, 400);

    // Create book
    const createRes = await fetch(`${ctx.baseUrl}/api/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Deep Work',
        author: 'Cal Newport',
        totalPages: 296,
        currentPage: 50,
      }),
    });
    assert.equal(createRes.status, 201);
    const { book } = await createRes.json();
    assert.equal(book.status, 'reading');

    // Update book to completed
    const patchRes = await fetch(`${ctx.baseUrl}/api/books/${book.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPage: 296 }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.book.status, 'completed');

    // Delete book
    const delRes = await fetch(`${ctx.baseUrl}/api/books/${book.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  });

  it('logs reading sessions, updates book progress, and persists highlights', async () => {
    const booksRes = await fetch(`${ctx.baseUrl}/api/books`);
    const { books } = await booksRes.json();
    const target = books.find((b) => b.status === 'reading');
    const beforePage = target.currentPage;

    const sessRes = await fetch(`${ctx.baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookId: target.id,
        pagesRead: 12,
        minutes: 15,
        note: 'Great chapter',
      }),
    });
    assert.equal(sessRes.status, 201);
    const sessBody = await sessRes.json();
    assert.equal(sessBody.book.currentPage, Math.min(target.totalPages, beforePage + 12));
    assert.ok(sessBody.streaks.todayPages >= 12);

    // Highlights create + filter + delete
    const hlRes = await fetch(`${ctx.baseUrl}/api/highlights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookId: target.id,
        page: 101,
        quote: 'Spacing out practice produces stronger long-term retention.',
        note: 'Review every few days.',
      }),
    });
    assert.equal(hlRes.status, 201);
    const { highlight } = await hlRes.json();

    const listRes = await fetch(`${ctx.baseUrl}/api/highlights?bookId=${encodeURIComponent(target.id)}`);
    const { highlights } = await listRes.json();
    assert.ok(highlights.some((h) => h.id === highlight.id));

    const delHl = await fetch(`${ctx.baseUrl}/api/highlights/${highlight.id}`, { method: 'DELETE' });
    assert.equal(delHl.status, 200);
  });

  it('creates and reviews recall cards via SM-2 and persists to store.json', async () => {
    const booksRes = await fetch(`${ctx.baseUrl}/api/books`);
    const { books } = await booksRes.json();
    const book = books[0];

    const createCardRes = await fetch(`${ctx.baseUrl}/api/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookId: book.id,
        front: 'What is interleaving?',
        back: 'Mixing related topics or problem types during practice instead of blocking one at a time.',
      }),
    });
    assert.equal(createCardRes.status, 201);
    const { card } = await createCardRes.json();
    assert.equal(card.isDue, true);

    const reviewRes = await fetch(`${ctx.baseUrl}/api/cards/${card.id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 'good' }),
    });
    assert.equal(reviewRes.status, 200);
    const reviewed = await reviewRes.json();
    assert.equal(reviewed.card.repetitions, 1);
    assert.equal(reviewed.card.interval, 1);
    assert.equal(reviewed.card.isDue, false);

    // Verify persisted on disk
    const rawDisk = JSON.parse(fs.readFileSync(ctx.dataFile, 'utf8'));
    const saved = rawDisk.cards.find((c) => c.id === card.id);
    assert.equal(saved.repetitions, 1);
    assert.equal(saved.interval, 1);
  });

  it('generates recall cards in offline fallback mode and with mocked Sarvam AI', async () => {
    const prevKey = process.env.SARVAM_API_KEY;
    delete process.env.SARVAM_API_KEY;

    try {
      const booksRes = await fetch(`${ctx.baseUrl}/api/books`);
      const { books } = await booksRes.json();
      const book = books[0];

      const offRes = await fetch(`${ctx.baseUrl}/api/ai/generate-recall`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookId: book.id,
          chapter: 'Ch. 3',
          text: 'Spaced repetition leverages the spacing effect so memories consolidate across sleep cycles. Testing yourself forces active reconstruction.',
          save: true,
        }),
      });
      assert.equal(offRes.status, 200);
      const offBody = await offRes.json();
      assert.equal(offBody.provider, 'offline');
      assert.ok(offBody.summary.length >= 1);
      assert.ok(offBody.cards.length >= 2);
      assert.equal(offBody.savedCards.length, offBody.cards.length);
    } finally {
      if (prevKey !== undefined) process.env.SARVAM_API_KEY = prevKey;
    }

    // Now verify Sarvam AI path with mocked fetch
    process.env.SARVAM_API_KEY = 'test_sarvam_key';
    const sarvamCtx = await startTestServer({
      seed: true,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: ['Sarvam takeaway 1', 'Sarvam takeaway 2'],
                  cards: [
                    { front: 'Sarvam Q1?', back: 'Sarvam A1' },
                    { front: 'Sarvam Q2?', back: 'Sarvam A2' },
                  ],
                }),
              },
            },
          ],
        }),
      }),
    });

    try {
      const res = await fetch(`${sarvamCtx.baseUrl}/api/ai/generate-recall`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookTitle: 'Make It Stick',
          text: 'Testing retrieval strengthens long-term memory.',
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.provider, 'sarvam');
      assert.equal(body.cards[0].front, 'Sarvam Q1?');
      assert.ok(body.retentionAnalysis);
    } finally {
      delete process.env.SARVAM_API_KEY;
      await sarvamCtx.close();
    }
  });

  it('serves Sarvam suite capabilities and TTS fallback', async () => {
    const prevKey = process.env.SARVAM_API_KEY;
    delete process.env.SARVAM_API_KEY;
    try {
      const capRes = await fetch(`${ctx.baseUrl}/api/sarvam/capabilities`);
      assert.equal(capRes.status, 200);
      const cap = await capRes.json();
      assert.equal(cap.ok, true);
      assert.equal(cap.models.chat, 'sarvam-105b');

      const ttsRes = await fetch(`${ctx.baseUrl}/api/sarvam/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Read 20 pages today.' }),
      });
      assert.equal(ttsRes.status, 200);
      const tts = await ttsRes.json();
      assert.equal(tts.provider, 'browser-fallback');
    } finally {
      if (prevKey !== undefined) process.env.SARVAM_API_KEY = prevKey;
    }
  });
});
