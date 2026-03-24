const state = {
  shell: null,
  report: null,
  generation: 0,
  bound: false
};

const HEALTH_STYLES = `
  .health-view {
    display: grid;
    gap: 18px;
  }

  .health-hero,
  .panel-card,
  .health-card,
  .summary-card {
    border: 1px solid rgba(28, 36, 48, 0.1);
    border-radius: 20px;
    background: rgba(255, 252, 247, 0.96);
    box-shadow: 0 14px 32px rgba(64, 50, 30, 0.08);
  }

  .health-hero {
    display: flex;
    justify-content: space-between;
    gap: 18px;
    padding: 20px;
    align-items: start;
  }

  .health-summary {
    display: grid;
    grid-template-columns: repeat(2, minmax(140px, 1fr));
    gap: 10px;
    min-width: 320px;
  }

  .summary-card {
    padding: 14px;
  }

  .summary-label {
    display: block;
    color: #5b6670;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    font-size: 0.7rem;
    font-weight: 700;
    margin-bottom: 6px;
  }

  .health-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 18px;
  }

  .panel-card {
    padding: 20px;
    display: grid;
    gap: 14px;
  }

  .health-cards,
  .stack {
    display: grid;
    gap: 12px;
  }

  .health-card {
    padding: 16px;
    display: grid;
    gap: 12px;
  }

  .health-card-heading {
    display: flex;
    justify-content: space-between;
    gap: 14px;
    align-items: start;
  }

  .health-card h3,
  .panel-card h3 {
    margin: 0;
    font-size: 1.08rem;
  }

  .health-card p,
  .panel-card p {
    margin: 0;
    color: #5b6670;
  }

  .health-tags,
  .health-actions,
  .health-metrics {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .tag {
    display: inline-flex;
    align-items: center;
    padding: 5px 10px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 700;
    border: 1px solid transparent;
  }

  .tag-fresh {
    color: #0b6e62;
    background: rgba(11, 110, 98, 0.12);
    border-color: rgba(11, 110, 98, 0.18);
  }

  .tag-warm {
    color: #9a4f0d;
    background: rgba(172, 91, 18, 0.12);
    border-color: rgba(172, 91, 18, 0.18);
  }

  .tag-watch {
    color: #7c3aed;
    background: rgba(124, 58, 237, 0.12);
    border-color: rgba(124, 58, 237, 0.18);
  }

  .tag-stale {
    color: #b33a2c;
    background: rgba(179, 58, 44, 0.12);
    border-color: rgba(179, 58, 44, 0.18);
  }

  .health-preview {
    line-height: 1.6;
  }

  .health-metrics span {
    padding: 5px 8px;
    border-radius: 999px;
    background: rgba(28, 36, 48, 0.06);
    font-size: 0.82rem;
  }

  .bar-row {
    display: grid;
    gap: 8px;
  }

  .bar-head {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    align-items: baseline;
  }

  .bar-title {
    font-weight: 700;
  }

  .bar-subtitle {
    color: #5b6670;
    font-size: 0.9rem;
  }

  .bar-track {
    height: 12px;
    overflow: hidden;
    border-radius: 999px;
    background: rgba(28, 36, 48, 0.08);
  }

  .bar-fill {
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, #0b6e62, #2f8f82);
  }

  .button-secondary {
    background: rgba(255, 255, 255, 0.8);
    color: #1c2430;
    border: 1px solid rgba(28, 36, 48, 0.1);
  }

  @media (max-width: 900px) {
    .health-hero,
    .health-grid {
      grid-template-columns: 1fr;
      flex-direction: column;
    }

    .health-summary {
      min-width: 0;
    }
  }
`;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value) {
  return isRecord(value) ? value : {};
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatNumber(shell, value) {
  return shell.formatNumber(Number(value) || 0);
}

function formatPercent(shell, value, digits = 0) {
  return shell.formatPercent(Number(value) || 0, digits);
}

function formatTimestamp(shell, value) {
  return shell.formatTimestamp(value);
}

function freshnessClass(band) {
  switch (band) {
    case 'fresh':
      return 'tag tag-fresh';
    case 'warm':
      return 'tag tag-warm';
    case 'watch':
      return 'tag tag-watch';
    case 'stale':
      return 'tag tag-stale';
    default:
      return 'tag';
  }
}

function statusClass(status) {
  switch (status) {
    case 'complete':
      return 'tag tag-fresh';
    case 'pending':
    case 'compressing':
      return 'tag tag-warm';
    case 'retry_wait':
      return 'tag tag-watch';
    case 'failed':
      return 'tag tag-stale';
    default:
      return 'tag';
  }
}

function renderBars(items, getValue, getLabel, maxValue) {
  if (items.length === 0) {
    return '<div class="empty-state"><p>No items to show yet.</p></div>';
  }

  return `
    <div class="stack">
      ${items
        .map((item) => {
          const value = Number(getValue(item)) || 0;
          const width = value === 0 ? 0 : maxValue > 0 ? Math.max(8, (value / maxValue) * 100) : 0;
          return `
            <div class="bar-row">
              <div class="bar-head">
                <div class="bar-title">${escapeHtml(getLabel(item))}</div>
                <div class="bar-subtitle">${escapeHtml(value.toFixed(2))}</div>
              </div>
              <div class="bar-track">
                <div class="bar-fill" style="width:${width.toFixed(1)}%"></div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderChunkCard(chunk, shell) {
  const actions = chunk.actionHints.length === 0 ? ['refresh'] : chunk.actionHints;
  return `
    <article class="health-card">
      <div class="health-card-heading">
        <div>
          <h3>${escapeHtml(chunk.topic)}</h3>
          <p>${escapeHtml(chunk.cluster)} · ${escapeHtml(chunk.memoryType)} · ${escapeHtml(chunk.scope.level)}</p>
        </div>
        <div class="health-tags">
          <span class="${freshnessClass(chunk.freshnessBand)}">${escapeHtml(chunk.freshnessLabel)}</span>
          <span class="${statusClass(chunk.compressionStatus)}">${escapeHtml(chunk.compressionLabel)}</span>
        </div>
      </div>
      <p class="health-preview">${escapeHtml(chunk.contentPreview || 'No preview available.')}</p>
      <div class="health-metrics">
        <span>Decay ${escapeHtml(chunk.decayScore.toFixed(2))}</span>
        <span>Access ${escapeHtml(String(chunk.accessCount))}</span>
        <span>Updated ${escapeHtml(formatTimestamp(shell, chunk.updatedAt))}</span>
        <span>${chunk.pinned ? 'Pinned' : 'Active'}</span>
      </div>
      <div class="health-actions">
        ${actions.includes('pin')
          ? `<button type="button" class="button button-secondary" data-health-action="pin" data-chunk-id="${escapeHtml(chunk.id)}">Pin</button>`
          : ''}
        ${actions.includes('archive')
          ? `<button type="button" class="button button-secondary" data-health-action="archive" data-chunk-id="${escapeHtml(chunk.id)}">Archive</button>`
          : ''}
        ${actions.includes('refresh')
          ? `<button type="button" class="button button-secondary" data-health-action="refresh" data-chunk-id="${escapeHtml(chunk.id)}">Refresh</button>`
          : ''}
      </div>
    </article>
  `;
}

async function loadHealth(container) {
  const generation = ++state.generation;
  state.shell.setStatus('Loading memory health...');

  try {
    const report = await state.shell.fetchJson('/api/memory-health');
    if (generation !== state.generation) {
      return;
    }

    state.report = report;
    renderReport(container, state.shell, report);
    state.shell.setStatus('Memory health loaded.');
  } catch (error) {
    if (generation !== state.generation) {
      return;
    }

    container.innerHTML = state.shell.emptyState(
      'Health view unavailable',
      error instanceof Error ? error.message : 'Unable to load memory health.'
    );
    state.shell.setStatus(
      error instanceof Error ? error.message : 'Unable to load memory health.',
      'error'
    );
  }
}

async function handleAction(container, action, chunkId) {
  if (!chunkId) {
    return;
  }

  const route = `/api/memory-health/${action}`;
  state.shell.setStatus(`Running ${action} on ${chunkId}...`);

  try {
    await state.shell.postJson(route, { id: chunkId });
    await loadHealth(container);
  } catch (error) {
    state.shell.setStatus(
      error instanceof Error ? error.message : `Unable to ${action} chunk.`,
      'error'
    );
  }
}

function bindInteractions(container) {
  if (state.bound) {
    return;
  }

  state.bound = true;
  container.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-health-action]') : null;
    if (!target) {
      return;
    }

    const action = target.getAttribute('data-health-action');
    const chunkId = target.getAttribute('data-chunk-id');
    if (!action || !chunkId) {
      return;
    }

    void handleAction(container, action, chunkId);
  });
}

export async function render(container, shell) {
  state.shell = shell;
  bindInteractions(container);

  container.innerHTML = `
    <style>${HEALTH_STYLES}</style>
    <section class="health-view">
      <div class="health-hero">
        <div>
          <p class="eyebrow">Health</p>
          <h2>What is fresh, stale, or worth pinning?</h2>
          <p class="lede">See freshness bands, compression hygiene, and one-click actions for the chunks that need attention.</p>
        </div>
        <div id="health-summary" class="health-summary"></div>
      </div>
      <div class="health-grid">
        <article class="panel-card">
          <div class="panel-heading">
            <div>
              <p class="section-label">Freshness</p>
              <h3>Active memory bands</h3>
            </div>
          </div>
          <div id="freshness-bars"></div>
        </article>
        <article class="panel-card">
          <div class="panel-heading">
            <div>
              <p class="section-label">Compression</p>
              <h3>Status breakdown</h3>
            </div>
          </div>
          <div id="compression-bars"></div>
        </article>
      </div>
      <article class="panel-card">
        <div class="panel-heading">
          <div>
            <p class="section-label">Flagged</p>
            <h3>Chunks that need attention</h3>
          </div>
        </div>
        <div id="flagged-items" class="health-cards"></div>
      </article>
      <article class="panel-card">
        <div class="panel-heading">
          <div>
            <p class="section-label">Details</p>
            <h3>All active chunks</h3>
          </div>
        </div>
        <div id="all-chunks" class="health-cards"></div>
      </article>
    </section>
  `;
  container.querySelector('#health-summary').innerHTML = shell.emptyState(
    'Loading health data',
    'Waiting for the dashboard to fetch memory health.'
  );
  void loadHealth(container);
}

function renderReport(container, shell, report) {
  const summary = container.querySelector('#health-summary');
  const freshnessBars = container.querySelector('#freshness-bars');
  const compressionBars = container.querySelector('#compression-bars');
  const flaggedItems = container.querySelector('#flagged-items');
  const allChunks = container.querySelector('#all-chunks');

  const freshnessCards = [
    ['Total', report.freshness.total],
    ['Fresh', report.freshness.fresh],
    ['Warm', report.freshness.warm],
    ['Watch', report.freshness.watch],
    ['Stale', report.freshness.stale]
  ];

  summary.innerHTML = `
    <div class="summary-card">
      <span class="summary-label">Project</span>
      <strong>${escapeHtml(report.projectId)}</strong>
    </div>
    <div class="summary-card">
      <span class="summary-label">Average decay</span>
      <strong>${escapeHtml(formatPercent(shell, report.freshness.averageDecayScore, 0))}</strong>
    </div>
    <div class="summary-card">
      <span class="summary-label">Graph freshness</span>
      <strong>${escapeHtml(report.graph.freshnessLabel)}</strong>
    </div>
    <div class="summary-card">
      <span class="summary-label">Hydration</span>
      <strong>${escapeHtml(asRecord(report.stats.hydration)?.mode ?? 'idle')}</strong>
    </div>
  `;

  const maxFreshness = Math.max(...freshnessCards.map(([, value]) => Number(value) || 0), 1);
  freshnessBars.innerHTML = renderBars(
    freshnessCards,
    ([, value]) => value,
    ([label, value]) => `${label} (${value})`,
    maxFreshness
  );

  const compressionCards = [
    ['Complete', report.compression.complete],
    ['Pending', report.compression.pending],
    ['Retrying', report.compression.retryWait],
    ['Failed', report.compression.failed]
  ];
  const maxCompression = Math.max(...compressionCards.map(([, value]) => Number(value) || 0), 1);
  compressionBars.innerHTML = renderBars(
    compressionCards,
    ([, value]) => value,
    ([label, value]) => `${label} (${value})`,
    maxCompression
  );

  if (report.flaggedItems.length === 0) {
    flaggedItems.innerHTML = shell.emptyState(
      'No chunks need attention',
      'Everything in the active set is either fresh enough or already pinned.'
    );
  } else {
    flaggedItems.innerHTML = report.flaggedItems.map((chunk) => renderChunkCard(chunk, shell)).join('');
  }

  if (report.chunks.length === 0) {
    allChunks.innerHTML = shell.emptyState(
      'No memory chunks yet',
      'Use the memory ingest tools to add project knowledge, then refresh this view.'
    );
  } else {
    allChunks.innerHTML = report.chunks.map((chunk) => renderChunkCard(chunk, shell)).join('');
  }
}
