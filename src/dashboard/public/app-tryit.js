const TASK_TYPES = ['bug_fix', 'architecture', 'follow_up', 'exploration', 'general'];

const TRYIT_STYLES = `
  .tryit-shell { display: grid; gap: 18px; }
  .tryit-intro h2 { margin: 8px 0 0; font-family: "Iowan Old Style", "Charter", serif; font-size: 1.6rem; }
  .tryit-form { display: grid; gap: 14px; }
  .tryit-field { display: grid; gap: 6px; }
  .tryit-field span { font-weight: 700; font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.08em; color: #5b6670; }
  .tryit-field textarea,
  .tryit-field input,
  .tryit-field select {
    font: inherit; padding: 10px 14px; border-radius: 12px;
    border: 1px solid rgba(28, 36, 48, 0.14); background: rgba(255,255,255,0.8);
  }
  .tryit-controls { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .tryit-actions { display: flex; align-items: center; gap: 14px; }
  .tryit-hint { margin: 0; color: #5b6670; font-size: 0.88rem; }

  .tryit-layout { display: grid; gap: 18px; }
  .tryit-panel { border: 1px solid rgba(28,36,48,0.1); border-radius: 20px; background: rgba(255,252,247,0.96); padding: 20px; display: grid; gap: 14px; }
  .tryit-panel-heading h2 { margin: 0; font-family: "Iowan Old Style", "Charter", serif; font-size: 1.2rem; }
  .tryit-stats { display: flex; flex-wrap: wrap; gap: 10px; color: #5b6670; font-size: 0.88rem; }
  .tryit-list { display: grid; gap: 12px; }
  .tryit-row { display: flex; gap: 14px; padding: 14px; border-radius: 16px; border: 1px solid rgba(28,36,48,0.08); background: rgba(255,255,255,0.7); }
  .tryit-selected { border-left: 3px solid #0b6e62; }
  .tryit-dropped { border-left: 3px solid #b33a2c; opacity: 0.8; }
  .tryit-row-index { font-weight: 800; color: #0b6e62; min-width: 24px; text-align: center; padding-top: 2px; }
  .tryit-dropped .tryit-row-index { color: #b33a2c; }
  .tryit-row-body { flex: 1; min-width: 0; display: grid; gap: 8px; }
  .tryit-row-heading { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .tryit-row-heading strong { font-weight: 800; }
  .tryit-row-heading span { color: #5b6670; font-size: 0.88rem; word-break: break-all; }
  .tryit-row-body > p { margin: 0; color: #5b6670; line-height: 1.5; }
  .tryit-row-meta { display: flex; flex-wrap: wrap; gap: 8px; }
  .tryit-row-meta span { padding: 4px 8px; border-radius: 999px; background: rgba(28,36,48,0.06); font-size: 0.8rem; font-weight: 600; }

  .tryit-signals { display: grid; gap: 6px; padding: 10px 0; }
  .tryit-signal-row { display: grid; grid-template-columns: 120px 1fr 48px; gap: 8px; align-items: center; }
  .tryit-signal-label { font-size: 0.78rem; font-weight: 600; color: #5b6670; text-align: right; }
  .tryit-signal-track { height: 8px; border-radius: 999px; background: rgba(28,36,48,0.08); overflow: hidden; }
  .tryit-signal-fill { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #0b6e62, #2b8d7f); }
  .tryit-signal-value { font-size: 0.78rem; font-weight: 700; color: #1c2430; }
  .tryit-signal-note { font-size: 0.8rem; color: #5b6670; font-style: italic; }

  .tryit-preview { font-size: 0.82rem; line-height: 1.6; padding: 14px; border-radius: 12px; background: rgba(28,36,48,0.04); overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
  .tryit-footer { color: #5b6670; font-size: 0.85rem; padding: 8px 0 0; }
  .tryit-footer-panel { border-color: rgba(28,36,48,0.06); }

  @media (max-width: 600px) {
    .tryit-controls { grid-template-columns: 1fr; }
    .tryit-signal-row { grid-template-columns: 80px 1fr 40px; }
  }
`;

function ensureTryitStyles() {
  if (document.head.querySelector('[data-tryit-styles]')) return;
  const style = document.createElement('style');
  style.setAttribute('data-tryit-styles', 'true');
  style.textContent = TRYIT_STYLES;
  document.head.append(style);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number.isFinite(value) ? value : 0);
}

function formatScore(value) {
  return Number.isFinite(value) ? value.toFixed(2) : 'n/a';
}

function formatPercent(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : 'n/a';
}

function renderSignalBreakdown(signals) {
  if (!signals || typeof signals !== 'object') {
    return '';
  }

  const entries = Object.entries(signals)
    .filter(([, value]) => typeof value === 'number' && value > 0)
    .sort((a, b) => b[1] - a[1]);

  if (entries.length === 0) {
    return '<span class="tryit-signal-note">No signal data available</span>';
  }

  const max = Math.max(...entries.map(([, v]) => v), 0.01);

  return `
    <div class="tryit-signals">
      ${entries.map(([name, value]) => {
        const pct = Math.round((value / max) * 100);
        const label = name.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase()).trim();
        return `
          <div class="tryit-signal-row">
            <span class="tryit-signal-label">${escapeHtml(label)}</span>
            <div class="tryit-signal-track">
              <div class="tryit-signal-fill" style="width:${pct}%"></div>
            </div>
            <span class="tryit-signal-value">${formatScore(value)}</span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderSelectedItems(items) {
  if (items.length === 0) {
    return '<div class="empty-state">No candidates were selected for this query.</div>';
  }

  return `
    <div class="tryit-list">
      ${items.map((item, index) => `
        <article class="tryit-row tryit-selected">
          <div class="tryit-row-index">${index + 1}</div>
          <div class="tryit-row-body">
            <div class="tryit-row-heading">
              <strong>${escapeHtml(item.sourceType)}</strong>
              <span>${escapeHtml(item.id)}</span>
            </div>
            <p>${escapeHtml(item.reason)}</p>
            ${renderSignalBreakdown(item.signals)}
            <div class="tryit-row-meta">
              <span>Score ${escapeHtml(formatScore(item.score))}</span>
              <span>Utility/tok ${escapeHtml(formatScore(item.utilityPerToken))}</span>
              <span>${escapeHtml(formatNumber(item.tokenCount))} tokens</span>
              <span>${escapeHtml(item.scope.level)}</span>
            </div>
          </div>
        </article>
      `).join('')}
    </div>
  `;
}

function renderDroppedItems(items) {
  if (items.length === 0) {
    return '<div class="empty-state">No candidates were dropped.</div>';
  }

  return `
    <div class="tryit-list">
      ${items.map((item) => `
        <article class="tryit-row tryit-dropped">
          <div class="tryit-row-index">x</div>
          <div class="tryit-row-body">
            <div class="tryit-row-heading">
              <strong>${escapeHtml(item.sourceType)}</strong>
              <span>${escapeHtml(item.candidateId)}</span>
            </div>
            <p>${escapeHtml(item.detail)}</p>
            <div class="tryit-row-meta">
              <span>Reason ${escapeHtml(item.reason)}</span>
              <span>Score ${escapeHtml(formatScore(item.score))}</span>
              <span>${escapeHtml(formatNumber(item.tokenCount))} tokens</span>
            </div>
          </div>
        </article>
      `).join('')}
    </div>
  `;
}

function renderResults(container, data) {
  const summary = data?.summary ?? {};
  const selected = Array.isArray(data?.selected) ? data.selected : [];
  const dropped = Array.isArray(data?.dropped) ? data.dropped : [];
  const droppedByReason = data?.droppedByReason ?? {};

  container.innerHTML = `
    <section class="tryit-layout">
      <article class="tryit-panel">
        <header class="tryit-panel-heading">
          <h2>What Would Be Packed</h2>
          <div class="tryit-stats">
            <span>${escapeHtml(formatNumber(summary.totalTokens ?? 0))} tokens used</span>
            <span>${escapeHtml(formatPercent(summary.budgetUsed ?? 0))} of budget</span>
            <span>${escapeHtml(formatNumber(summary.selectedCount ?? selected.length))} selected</span>
            <span>${escapeHtml(formatNumber(summary.droppedCount ?? dropped.length))} dropped</span>
          </div>
        </header>
        <div class="tryit-results">
          ${renderSelectedItems(selected)}
        </div>
      </article>

      <article class="tryit-panel">
        <header class="tryit-panel-heading">
          <h2>Dropped Candidates</h2>
          <div class="tryit-stats">
            ${Object.entries(droppedByReason).map(([reason, count]) => `<span>${escapeHtml(reason)}: ${escapeHtml(formatNumber(Number(count)))}</span>`).join('')}
          </div>
        </header>
        <div class="tryit-results">
          ${renderDroppedItems(dropped)}
        </div>
      </article>

      <article class="tryit-panel tryit-footer-panel">
        <header class="tryit-panel-heading">
          <h2>Context Preview</h2>
        </header>
        <pre class="tryit-preview">${escapeHtml(summary.contextText ?? '')}</pre>
        <div class="tryit-footer">${escapeHtml(summary.footer ?? '')}</div>
      </article>
    </section>
  `;
}

async function submitSimulation(shellApi, form, resultsContainer) {
  const data = new FormData(form);
  const response = await shellApi.postJson('/api/simulate', {
    query: String(data.get('query') ?? '').trim(),
    taskType: String(data.get('taskType') ?? 'general'),
    tokenBudget: Number(data.get('tokenBudget') ?? 1200)
  });
  renderResults(resultsContainer, response);
  shellApi.setStatus(`Simulated ${response.request.taskType} query with ${response.summary.selectedCount} packed items.`);
}

export async function render(container, shellApi) {
  ensureTryitStyles();
  container.innerHTML = `
    <section class="tryit-shell">
      <div class="tryit-intro">
        <p class="eyebrow">Try It</p>
        <h2>What Would Be Packed?</h2>
      </div>

      <form class="tryit-form">
        <label class="tryit-field">
          <span>Query</span>
          <textarea name="query" rows="4" placeholder="What will the system pack for this question?">auth middleware session store</textarea>
        </label>

        <div class="tryit-controls">
          <label class="tryit-field">
            <span>Task Type</span>
            <select name="taskType">
              ${TASK_TYPES.map((taskType) => `<option value="${taskType}">${taskType}</option>`).join('')}
            </select>
          </label>

          <label class="tryit-field">
            <span>Token Budget</span>
            <input name="tokenBudget" type="number" min="1" step="1" value="1200" />
          </label>
        </div>

        <div class="tryit-actions">
          <button class="button button-primary" type="submit">Pack Context</button>
          <p class="tryit-hint">Runs the real packer in dry-run mode and shows the selected and dropped candidates.</p>
        </div>
      </form>

      <div class="tryit-output">
        <div class="empty-state">Submit a query to see the packed context preview.</div>
      </div>
    </section>
  `;

  const form = container.querySelector?.('.tryit-form');
  const resultsContainer = container.querySelector?.('.tryit-output');

  if (!form || !resultsContainer || typeof form.addEventListener !== 'function') {
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    shellApi.setStatus('Running simulation...');

    try {
      await submitSimulation(shellApi, form, resultsContainer);
    } catch (error) {
      resultsContainer.innerHTML = shellApi.emptyState(
        'Simulation failed',
        error instanceof Error ? error.message : 'Unable to simulate context packing.'
      );
      shellApi.setStatus(error instanceof Error ? error.message : 'Unable to simulate context packing.', 'error');
    }
  });
}
