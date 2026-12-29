(() => {
  'use strict';

  const state = {
    data: null,
    activeTab: 'desk',
    shelfFilter: 'all',
    highlightBookFilter: 'all',
    quizFlipped: false,
    quizPracticeAll: false,
    lastAiOutput: null,
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, isError = false) {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload.error || `Request failed (${res.status})`);
    }
    return payload;
  }

  function formatInterval(days) {
    if (!days || days <= 0) return 'Today';
    if (days === 1) return '1 day';
    return `${days} days`;
  }

  function bookById(bookId) {
    return (state.data?.books || []).find((b) => b.id === bookId);
  }

  async function refreshState() {
    state.data = await api('/api/state');
    renderAll();
  }

  function renderAll() {
    if (!state.data) return;
    renderHeaderAndStats();
    renderBookSelects();
    renderRhythmChart();
    renderBookShelf();
    renderQuizStage();
    renderDeckList();
    renderHighlights();
  }

  function renderHeaderAndStats() {
    const { streaks, dueCards, cards, books, aiMode } = state.data;
    const badge = document.getElementById('ai-mode-badge');
    if (aiMode === 'sarvam') {
      badge.textContent = 'Sarvam AI Active';
      badge.classList.add('sarvam');
    } else {
      badge.textContent = 'Offline Synthesis';
      badge.classList.remove('sarvam');
    }

    document.getElementById('stat-streak').textContent = streaks.currentStreak;
    document.getElementById('stat-longest-streak').textContent = `Best: ${streaks.longestStreak} days`;
    document.getElementById('stat-today-pages').textContent = streaks.todayPages;
    document.getElementById('stat-daily-goal').textContent = streaks.dailyGoal;
    document.getElementById('stat-goal-bar').style.width = `${streaks.goalProgress}%`;

    document.getElementById('stat-due-cards').textContent = dueCards.length;
    document.getElementById('nav-due-count').textContent = dueCards.length;
    document.getElementById('stat-total-cards').textContent = `${cards.length} total in deck`;
    document.getElementById('stat-total-pages').textContent = streaks.totalPagesRead;

    const completedCount = books.filter((b) => b.status === 'completed').length;
    document.getElementById('stat-books-completed').textContent = `${completedCount} book${completedCount === 1 ? '' : 's'} finished`;

    const goalPill = document.getElementById('goal-status-pill');
    if (streaks.todayPages >= streaks.dailyGoal) {
      goalPill.textContent = 'Daily Goal Met';
      goalPill.classList.add('success');
    } else {
      const remaining = Math.max(0, streaks.dailyGoal - streaks.todayPages);
      goalPill.textContent = `${remaining}p left today`;
      goalPill.classList.remove('success');
    }
  }

  function renderBookSelects() {
    const books = state.data.books;
    const selectIds = [
      'session-book-select',
      'card-book-select',
      'highlight-book-select',
      'ai-book-select',
    ];

    for (const id of selectIds) {
      const sel = document.getElementById(id);
      if (!sel) continue;
      const prev = sel.value;
      if (books.length === 0) {
        sel.innerHTML = '<option value="">Add a book first</option>';
      } else {
        sel.innerHTML = books
          .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.title)}</option>`)
          .join('');
        if (books.some((b) => b.id === prev)) {
          sel.value = prev;
        }
      }
    }

    const filterSel = document.getElementById('highlight-filter-book');
    const prevFilter = state.highlightBookFilter;
    filterSel.innerHTML =
      '<option value="all">All Books</option>' +
      books.map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.title)}</option>`).join('');
    filterSel.value = books.some((b) => b.id === prevFilter) ? prevFilter : 'all';
  }

  function renderRhythmChart() {
    const container = document.getElementById('rhythm-chart');
    const history = state.data.streaks.history || [];
    const maxPages = Math.max(state.data.streaks.dailyGoal || 25, ...history.map((h) => h.pages), 1);

    container.innerHTML = history
      .map((day) => {
        const pct = day.pages > 0 ? Math.max(10, Math.round((day.pages / maxPages) * 100)) : 4;
        const cls = day.goalMet ? 'goal-met' : day.pages > 0 ? 'has-pages' : '';
        const shortDay = day.date.slice(8, 10);
        return `
          <div class="rhythm-day" title="${escapeHtml(day.date)}: ${day.pages} pages (${day.minutes} min)">
            <div class="rhythm-bar-wrap">
              <div class="rhythm-bar ${cls}" style="height: ${pct}%"></div>
            </div>
            <span class="rhythm-label">${escapeHtml(shortDay)}</span>
          </div>
        `;
      })
      .join('');
  }

  function renderBookShelf() {
    const container = document.getElementById('book-list');
    const books = state.data.books.filter((b) =>
      state.shelfFilter === 'all' ? true : b.status === state.shelfFilter
    );

    if (books.length === 0) {
      container.innerHTML = '<p class="muted">No books in this view yet. Add one to begin tracking.</p>';
      return;
    }

    container.innerHTML = books
      .map((b) => {
        const pct = b.totalPages > 0 ? Math.min(100, Math.round((b.currentPage / b.totalPages) * 100)) : 0;
        const statusLabel = b.status === 'completed' ? 'Completed' : b.status === 'want' ? 'Want to Read' : 'Reading';
        return `
          <div class="book-item" data-book-id="${escapeHtml(b.id)}">
            <div class="book-spine" style="background: ${escapeHtml(b.color || '#e0a96d')}"></div>
            <div>
              <div class="book-top">
                <div>
                  <div class="book-title">${escapeHtml(b.title)}</div>
                  <div class="book-author">${escapeHtml(b.author)}</div>
                </div>
                <span class="status-tag ${escapeHtml(b.status)}">${statusLabel}</span>
              </div>
              <div class="progress-row">
                <div class="progress-track">
                  <div class="progress-fill ${b.status === 'completed' ? 'done' : ''}" style="width: ${pct}%"></div>
                </div>
                <span class="progress-meta">${b.currentPage} / ${b.totalPages}p (${pct}%)</span>
              </div>
              <div class="book-actions">
                ${
                  b.status !== 'completed'
                    ? `<button class="btn btn-ghost btn-sm" data-action="quick-log" data-pages="15" data-id="${escapeHtml(b.id)}">+15p Today</button>`
                    : ''
                }
                <button class="btn btn-ghost btn-sm" data-action="set-page" data-id="${escapeHtml(b.id)}">Set Page</button>
                <button class="btn btn-danger-ghost btn-sm" data-action="delete-book" data-id="${escapeHtml(b.id)}">Remove</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function getActiveQuizQueue() {
    if (state.quizPracticeAll) return state.data.cards;
    return state.data.dueCards;
  }

  function renderQuizStage() {
    const stage = document.getElementById('quiz-stage');
    const label = document.getElementById('quiz-queue-label');
    const queue = getActiveQuizQueue();

    label.textContent = state.quizPracticeAll
      ? `${queue.length} practice`
      : `${state.data.dueCards.length} due`;

    if (queue.length === 0) {
      stage.innerHTML = `
        <div class="quiz-empty">
          <h3>All caught up for today</h3>
          <p class="muted" style="margin-bottom: 1rem;">Every scheduled card has been reviewed. Your memory intervals are locked in.</p>
          ${
            state.data.cards.length > 0
              ? '<button class="btn btn-ghost" id="btn-practice-all" type="button">Practice All Cards Anyway</button>'
              : ''
          }
        </div>
      `;
      return;
    }

    const card = queue[0];
    const book = bookById(card.bookId);
    const previews = card.previews || { again: 0, good: 1, easy: 4 };

    stage.innerHTML = `
      <div class="flashcard">
        <div class="flashcard-meta">
          <span>${escapeHtml(book ? book.title : 'General')}</span>
          <span>Rep ${card.repetitions || 0} &middot; EF ${Number(card.easeFactor || 2.5).toFixed(2)}</span>
        </div>
        <div class="flashcard-question">${escapeHtml(card.front)}</div>
        ${
          state.quizFlipped
            ? `<div class="flashcard-answer">
                 <span class="flashcard-answer-label">Recall Answer</span>
                 ${escapeHtml(card.back)}
               </div>`
            : `<div class="form-actions">
                 <button class="btn btn-accent" id="btn-flip-card" type="button">Reveal Answer</button>
               </div>`
        }
      </div>
      ${
        state.quizFlipped
          ? `<div class="sm2-controls">
               <button class="sm2-btn again" data-rate="again" data-card-id="${escapeHtml(card.id)}" type="button">
                 <strong>Again</strong>
                 <span>${formatInterval(previews.again)}</span>
               </button>
               <button class="sm2-btn good" data-rate="good" data-card-id="${escapeHtml(card.id)}" type="button">
                 <strong>Good</strong>
                 <span>${formatInterval(previews.good)}</span>
               </button>
               <button class="sm2-btn easy" data-rate="easy" data-card-id="${escapeHtml(card.id)}" type="button">
                 <strong>Easy</strong>
                 <span>${formatInterval(previews.easy)}</span>
               </button>
             </div>`
          : ''
      }
    `;
  }

  function renderDeckList() {
    const container = document.getElementById('deck-list');
    const cards = state.data.cards;
    if (cards.length === 0) {
      container.innerHTML = '<p class="muted">No recall cards yet. Create one above or generate them from highlights.</p>';
      return;
    }

    container.innerHTML = cards
      .map((c) => {
        const book = bookById(c.bookId);
        return `
          <div class="deck-item">
            <div class="deck-front">${escapeHtml(c.front)}</div>
            <div class="deck-back">${escapeHtml(c.back)}</div>
            <div class="item-footer">
              <span class="muted">${escapeHtml(book ? book.title : 'Book')} &middot; Due ${escapeHtml(c.dueDate || 'Today')} &middot; Int ${c.interval || 0}d</span>
              <button class="btn btn-danger-ghost btn-sm" data-action="delete-card" data-id="${escapeHtml(c.id)}">Delete</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderHighlights() {
    const container = document.getElementById('highlight-list');
    const list = state.data.highlights.filter((h) =>
      state.highlightBookFilter === 'all' ? true : h.bookId === state.highlightBookFilter
    );

    if (list.length === 0) {
      container.innerHTML = '<p class="muted">No highlights captured yet for this filter.</p>';
      return;
    }

    container.innerHTML = list
      .map((h) => {
        const book = bookById(h.bookId);
        return `
          <div class="highlight-item">
            <div class="quote-text">&ldquo;${escapeHtml(h.quote)}&rdquo;</div>
            ${h.note ? `<div class="quote-note">${escapeHtml(h.note)}</div>` : ''}
            <div class="item-footer">
              <span class="muted">${escapeHtml(book ? book.title : 'Book')}${h.page ? ` &middot; p. ${h.page}` : ''}</span>
              <div class="form-actions">
                <button class="btn btn-ghost btn-sm" data-action="hl-to-ai" data-id="${escapeHtml(h.id)}">Generate Recall</button>
                <button class="btn btn-danger-ghost btn-sm" data-action="delete-hl" data-id="${escapeHtml(h.id)}">Remove</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderAiOutput(result, bookId) {
    const container = document.getElementById('ai-results');
    const meta = document.getElementById('ai-result-meta');
    const saveAllBtn = document.getElementById('btn-save-all-ai');
    const speakBtn = document.getElementById('btn-speak-ai');

    state.lastAiOutput = { ...result, bookId };
    meta.textContent =
      result.provider === 'sarvam'
        ? `Generated via Sarvam AI (${result.model || 'sarvam-105b'} + ${result.retentionAnalysis?.provider === 'sarvam-prism' ? 'sarvam-prism' : 'analysis'})`
        : result.fallback
        ? `Offline synthesis fallback (${result.fallbackReason || 'API unavailable'})`
        : 'Generated via built-in Offline Synthesis';

    saveAllBtn.classList.toggle('hidden', !result.cards || result.cards.length === 0);
    if (speakBtn) {
      speakBtn.classList.toggle('hidden', !result.summary || result.summary.length === 0);
    }

    const retention = result.retentionAnalysis;
    const prismHtml = retention
      ? `<div class="ai-card-preview" style="margin-bottom:0.85rem;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
            <span class="deck-front">Retention Assessment (${retention.provider === 'sarvam-prism' ? 'Sarvam Prism' : 'Heuristic'})</span>
            <span class="pill-note">${escapeHtml(retention.difficulty)} &middot; Clarity ${retention.clarityScore}/5 &middot; Priority ${Math.round((retention.retentionConfidence || 0.7) * 100)}%</span>
          </div>
        </div>`
      : '';

    const summaryHtml = (result.summary || [])
      .map((bullet) => `<li>${escapeHtml(bullet)}</li>`)
      .join('');

    const translatedHtml = result.translatedSummary
      ? `<div class="ai-card-preview" style="margin-bottom:0.9rem;">
          <div class="deck-front">Translated Summary (${escapeHtml(result.targetLanguage)})</div>
          <div class="deck-back" style="color:var(--ink);margin-top:0.25rem;">${escapeHtml(result.translatedSummary)}</div>
        </div>`
      : '';

    const cardsHtml = (result.cards || [])
      .map(
        (c, idx) => `
        <div class="ai-card-preview">
          <div class="deck-front">Q${idx + 1}: ${escapeHtml(c.front)}</div>
          <div class="deck-back">A: ${escapeHtml(c.back)}</div>
          <div class="item-footer">
            <span class="muted">SM-2 Ready</span>
            <button class="btn btn-ghost btn-sm" data-action="save-single-ai" data-index="${idx}" type="button">Add to Deck</button>
          </div>
        </div>
      `
      )
      .join('');

    container.className = '';
    container.innerHTML = `
      ${prismHtml}
      <h3 style="font-size: 1rem; margin-bottom: 0.35rem;">Key Takeaways</h3>
      <ul class="ai-summary-list">${summaryHtml}</ul>
      ${translatedHtml}
      <h3 style="font-size: 1rem; margin-bottom: 0.6rem;">Generated Recall Cards</h3>
      ${cardsHtml}
    `;
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
  }

  async function rateActiveCard(cardId, rating) {
    try {
      const { card } = await api(`/api/cards/${encodeURIComponent(cardId)}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating }),
      });
      state.quizFlipped = false;
      if (state.quizPracticeAll) {
        state.quizPracticeAll = false;
      }
      showToast(`Scheduled next review in ${formatInterval(card.interval)}`);
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Shelf filters
    document.getElementById('shelf-filters').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.shelfFilter = chip.dataset.filter;
      document.querySelectorAll('#shelf-filters .chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      renderBookShelf();
    });

    // Highlight book filter
    document.getElementById('highlight-filter-book').addEventListener('change', (e) => {
      state.highlightBookFilter = e.target.value;
      renderHighlights();
    });

    // Edit daily goal
    document.getElementById('btn-edit-goal').addEventListener('click', async () => {
      const current = state.data?.settings?.dailyGoal || 25;
      const raw = window.prompt('Set your daily reading goal (pages per day):', String(current));
      if (raw === null) return;
      const goal = Number(raw);
      if (!Number.isFinite(goal) || goal < 1 || goal > 500) {
        showToast('Please enter a number between 1 and 500.', true);
        return;
      }
      try {
        await api('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify({ dailyGoal: Math.round(goal) }),
        });
        showToast(`Daily goal updated to ${Math.round(goal)} pages`);
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Add book modal
    const modal = document.getElementById('add-book-modal');
    const closeModal = () => modal.classList.add('hidden');
    document.getElementById('btn-open-add-book').addEventListener('click', () => modal.classList.remove('hidden'));
    document.getElementById('btn-close-add-book').addEventListener('click', closeModal);
    document.getElementById('btn-cancel-add-book').addEventListener('click', closeModal);

    document.getElementById('add-book-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/books', {
          method: 'POST',
          body: JSON.stringify({
            title: fd.get('title'),
            author: fd.get('author'),
            totalPages: Number(fd.get('totalPages')),
            currentPage: Number(fd.get('currentPage')),
            status: fd.get('status'),
          }),
        });
        e.target.reset();
        closeModal();
        showToast('Book added to your shelf');
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Log reading session
    document.getElementById('session-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({
            bookId: fd.get('bookId'),
            pagesRead: Number(fd.get('pagesRead')),
            minutes: Number(fd.get('minutes')),
            note: fd.get('note'),
          }),
        });
        e.target.note.value = '';
        showToast('Reading session logged');
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Shelf item actions
    document.getElementById('book-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;

      try {
        if (action === 'quick-log') {
          await api('/api/sessions', {
            method: 'POST',
            body: JSON.stringify({ bookId: id, pagesRead: Number(btn.dataset.pages) || 15, minutes: 20 }),
          });
          showToast('Logged +15 pages');
          await refreshState();
        } else if (action === 'set-page') {
          const book = bookById(id);
          const raw = window.prompt(`Current page for "${book.title}" (max ${book.totalPages}):`, String(book.currentPage));
          if (raw === null) return;
          const cp = Number(raw);
          if (!Number.isFinite(cp) || cp < 0) {
            showToast('Enter a valid page number.', true);
            return;
          }
          await api(`/api/books/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ currentPage: Math.round(cp) }),
          });
          showToast('Book progress updated');
          await refreshState();
        } else if (action === 'delete-book') {
          await api(`/api/books/${encodeURIComponent(id)}`, { method: 'DELETE' });
          showToast('Book removed');
          await refreshState();
        }
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Quiz stage clicks
    document.getElementById('quiz-stage').addEventListener('click', async (e) => {
      if (e.target.closest('#btn-flip-card')) {
        state.quizFlipped = true;
        renderQuizStage();
        return;
      }
      if (e.target.closest('#btn-practice-all')) {
        state.quizPracticeAll = true;
        state.quizFlipped = false;
        renderQuizStage();
        return;
      }
      const rateBtn = e.target.closest('[data-rate]');
      if (rateBtn) {
        await rateActiveCard(rateBtn.dataset.cardId, rateBtn.dataset.rate);
      }
    });

    // Keyboard shortcuts in Quiz tab
    document.addEventListener('keydown', (e) => {
      if (state.activeTab !== 'quiz') return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      const queue = getActiveQuizQueue();
      if (queue.length === 0) return;

      if (e.code === 'Space' && !state.quizFlipped) {
        e.preventDefault();
        state.quizFlipped = true;
        renderQuizStage();
      } else if (state.quizFlipped && ['1', '2', '3'].includes(e.key)) {
        e.preventDefault();
        const map = { 1: 'again', 2: 'good', 3: 'easy' };
        rateActiveCard(queue[0].id, map[e.key]);
      }
    });

    // Manual card form
    const cardForm = document.getElementById('card-form');
    document.getElementById('btn-toggle-new-card').addEventListener('click', () => {
      cardForm.classList.toggle('hidden');
    });
    document.getElementById('btn-cancel-new-card').addEventListener('click', () => {
      cardForm.classList.add('hidden');
    });
    cardForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/cards', {
          method: 'POST',
          body: JSON.stringify({
            bookId: fd.get('bookId'),
            front: fd.get('front'),
            back: fd.get('back'),
          }),
        });
        e.target.reset();
        cardForm.classList.add('hidden');
        showToast('Recall card added to deck');
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Deck delete
    document.getElementById('deck-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action="delete-card"]');
      if (!btn) return;
      try {
        await api(`/api/cards/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
        showToast('Card deleted');
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Highlights create & actions
    document.getElementById('highlight-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/highlights', {
          method: 'POST',
          body: JSON.stringify({
            bookId: fd.get('bookId'),
            page: fd.get('page'),
            quote: fd.get('quote'),
            note: fd.get('note'),
          }),
        });
        e.target.quote.value = '';
        e.target.note.value = '';
        e.target.page.value = '';
        showToast('Highlight saved');
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    document.getElementById('highlight-list').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.id;

      if (action === 'delete-hl') {
        try {
          await api(`/api/highlights/${encodeURIComponent(id)}`, { method: 'DELETE' });
          showToast('Highlight removed');
          await refreshState();
        } catch (err) {
          showToast(err.message, true);
        }
      } else if (action === 'hl-to-ai') {
        const hl = (state.data.highlights || []).find((h) => h.id === id);
        if (!hl) return;
        document.getElementById('ai-book-select').value = hl.bookId;
        document.getElementById('ai-chapter-input').value = hl.page ? `p. ${hl.page}` : '';
        document.getElementById('ai-text-input').value = hl.note ? `${hl.quote}\n\nNote: ${hl.note}` : hl.quote;
        switchTab('ai');
        document.getElementById('ai-form').requestSubmit();
      }
    });

    // AI Studio form & save buttons
    document.getElementById('ai-demo-btn').addEventListener('click', () => {
      document.getElementById('ai-chapter-input').value = 'Ch. 2, p. 45';
      document.getElementById('ai-text-input').value =
        'Desirable difficulty means making retrieval slightly effortful strengthens neural pathways far more than passive rereading. Spacing reviews across expanding intervals forces active reconstruction.';
      document.getElementById('ai-form').requestSubmit();
    });

    document.getElementById('btn-speak-ai').addEventListener('click', async () => {
      if (!state.lastAiOutput) return;
      const speakBtn = document.getElementById('btn-speak-ai');
      const textToRead =
        state.lastAiOutput.translatedSummary ||
        (state.lastAiOutput.summary || []).join('. ');
      if (!textToRead) return;
      speakBtn.disabled = true;
      speakBtn.textContent = 'Synthesizing audio...';
      try {
        const res = await api('/api/sarvam/tts', {
          method: 'POST',
          body: JSON.stringify({
            text: textToRead,
            languageCode: state.lastAiOutput.targetLanguage || 'en-IN',
            speaker: 'shubh_en_narration',
          }),
        });
        if (res.audioBase64) {
          const audio = new Audio(`data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`);
          await audio.play();
          showToast('Playing Bulbul v4 audio summary');
        } else if ('speechSynthesis' in window) {
          const u = new SpeechSynthesisUtterance(textToRead);
          window.speechSynthesis.speak(u);
          showToast('Playing browser speech preview');
        }
      } catch (err) {
        showToast(err.message, true);
      } finally {
        speakBtn.disabled = false;
        speakBtn.textContent = 'Listen (Bulbul v4)';
      }
    });

    document.getElementById('ai-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = document.getElementById('ai-submit-btn');
      btn.disabled = true;
      btn.textContent = 'Synthesizing...';
      try {
        const bookId = fd.get('bookId');
        const result = await api('/api/ai/generate-recall', {
          method: 'POST',
          body: JSON.stringify({
            bookId,
            chapter: fd.get('chapter'),
            targetLanguage: fd.get('targetLanguage') || 'en-IN',
            text: fd.get('text'),
          }),
        });
        renderAiOutput(result, bookId);
        showToast('Recall cards generated');
      } catch (err) {
        showToast(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Generate Recall & Summary';
      }
    });

    document.getElementById('ai-results').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action="save-single-ai"]');
      if (!btn || !state.lastAiOutput) return;
      const idx = Number(btn.dataset.index);
      const card = state.lastAiOutput.cards[idx];
      if (!card) return;
      try {
        await api('/api/cards', {
          method: 'POST',
          body: JSON.stringify({
            bookId: state.lastAiOutput.bookId,
            front: card.front,
            back: card.back,
          }),
        });
        btn.disabled = true;
        btn.textContent = 'Added';
        showToast('Card added to recall deck');
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    document.getElementById('btn-save-all-ai').addEventListener('click', async () => {
      if (!state.lastAiOutput || !state.lastAiOutput.cards?.length) return;
      try {
        for (const c of state.lastAiOutput.cards) {
          await api('/api/cards', {
            method: 'POST',
            body: JSON.stringify({
              bookId: state.lastAiOutput.bookId,
              front: c.front,
              back: c.back,
            }),
          });
        }
        showToast(`Added ${state.lastAiOutput.cards.length} cards to deck`);
        document.getElementById('btn-save-all-ai').classList.add('hidden');
        await refreshState();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    bindEvents();
    try {
      await refreshState();
    } catch (err) {
      showToast(err.message, true);
    }
  });
})();
