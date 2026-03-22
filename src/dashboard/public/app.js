const state = {
  dashboard: null,
  selectedTraceId: null,
  pack: null,
  candidates: null,
  loadGeneration: 0,
  detailGeneration: 0
};

const elements = {
  refreshButton: document.querySelector('#refresh-button'),
  statusLine: document.querySelector('#status-line'),
  summaryCards: document.querySelector('#summary-cards'),
  summaryMeta: document.querySelector('#summary-meta'),
  traceBars: document.querySelector('#trace-bars'),
  traceTable: document.querySelector('#trace-table'),
  packDetail: document.querySelector('#pack-detail'),
  candidateDetail: document.querySelector('#candidate-detail'),
  weightsChart: document.querySelector('#weights-chart'),
  weightsTable: document.querySelector('#weights-table'),
  graphCard: document.querySelector('#graph-card'),
  conventionsCard: document.querySelector('#conventions-card')
};

const SIGNAL_COLORS = {
  semanticSimilarity: '#0f766e',
  decayScore: '#b45309',
  sessionRecency: '#2563eb',
  graphRank: '#7c3aed',
  decisionValue: '#b42318'
};

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value) {
  return isRecord(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number.isFinite(value) ? value : 0);
}

function formatPercent(value, fractionDigits = 0) {
  if (!Number.isFinite(value)) {
    return 'n/a';
  }

  return `${(value * 100).toFixed(fractionDigits)}%`;
}

function formatScore(value) {
  if (!Number.isFinite(value)) {
    return 'n/a';
  }

  return value.toFixed(2);
}

function formatTimestamp(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'n/a';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}

function formatLatency(value) {
  if (!Number.isFinite(value)) {
    return 'n/a';
  }

  return `${Math.round(value)} ms`;
}

function shortenText(value, maxLength = 48) {
  const text = String(value ?? '').trim();
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxLength - 1))}...`;
}

function shortTraceId(traceId) {
  if (typeof traceId !== 'string' || traceId.length === 0) {
    return 'n/a';
  }

  return traceId.length > 12 ? `${traceId.slice(0, 8)}...` : traceId;
}

function pillClass(outcome) {
  switch (outcome) {
    case 'success':
      return 'pill pill-success';
    case 'miss':
      return 'pill pill-miss';
    case 'partial':
      return 'pill pill-partial';
    default:
      return 'pill pill-neutral';
  }
}

function renderEmpty(container, message) {
  container.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function setStatus(message, tone = 'neutral') {
  elements.statusLine.textContent = message;
  elements.statusLine.classList.toggle('is-error', tone === 'error');
}

async function fetchJson(path) {
  const response = await fetch(path, {
    headers: {
      accept: 'application/json'
    }
  });

  const text = await response.text();
  let body = null;

  try {
    body = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === 'string'
      ? body.error
      : `${response.status} ${response.statusText}`;
    throw new Error(message);
  }

  return body;
}

function renderSummary(data) {
  const stats = asRecord(data?.stats);
  const summary = asRecord(data?.summary);
  const embeddingCache = asRecord(stats.embeddingCache);
  const hydration = asRecord(stats.hydration);
  const routing = asRecord(stats.routing);
  const currentDecisions = asRecord(routing.currentDecisions);

  const cards = [
    ['Chunks', formatNumber(stats.totalChunks)],
    ['Traces', formatNumber(stats.traceCount)],
    ['Feedback', formatNumber(stats.traceFeedbackCount)],
    ['Graph Nodes', formatNumber(stats.graphNodeCount)],
    ['Graph Edges', formatNumber(stats.graphEdgeCount)],
    ['Pending Compression', formatNumber(stats.pendingCompression)],
    ['Cache Hit Rate', formatPercent(embeddingCache.ratio, 1)],
    ['Hydration', shortenText(hydration.mode ?? 'idle', 16)]
  ];

  elements.summaryCards.innerHTML = cards
    .map(
      ([label, value]) => `
        <article class="metric-card">
          <p class="metric-label">${escapeHtml(label)}</p>
          <p class="metric-value">${escapeHtml(String(value))}</p>
        </article>
      `
    )
    .join('');

  const meta = [
    ['Project', stats.projectId ?? 'global'],
    ['Provider', stats.llmProvider ?? 'n/a'],
    ['Last Trace', summary.lastTraceId ?? 'none'],
    ['Last Query', shortenText(summary.lastQuery ?? 'none', 80)],
    ['Inspectable Snapshots', formatNumber(summary.snapshotHistoryCount)],
    ['Views', asArray(summary.availableViews).join(', ') || 'n/a'],
    [
      'Routing',
      `embed=${currentDecisions.embedding ?? 'n/a'}, answer=${currentDecisions.answering ?? 'n/a'}`
    ],
    [
      'Hydration Detail',
      `mode=${hydration.mode ?? 'idle'}, warmed=${formatNumber(hydration.warmedEmbeddingCount)}`
    ]
  ];

  elements.summaryMeta.innerHTML = meta
    .map(
      ([label, value]) => `
        <div class="meta-item">
          <strong>${escapeHtml(label)}</strong>
          <div class="meta-value">${escapeHtml(String(value))}</div>
        </div>
      `
    )
    .join('');
}

function renderTraceBars(traces) {
  if (traces.length === 0) {
    renderEmpty(elements.traceBars, 'No retrieval traces recorded yet.');
    return;
  }

  const maxTokens = Math.max(...traces.map((trace) => Number(trace.totalTokens) || 0), 1);
  elements.traceBars.innerHTML = `
    <div class="bars">
      ${traces
        .map((trace) => {
          const width = Math.max(4, ((Number(trace.totalTokens) || 0) / maxTokens) * 100);
          return `
            <div class="bar-row">
              <div>
                <div class="bar-label">${escapeHtml(shortenText(trace.query, 28) || trace.taskType || 'trace')}</div>
                <div class="trace-hint">${escapeHtml(String(trace.taskType ?? 'general'))}</div>
              </div>
              <div class="bar-track">
                <div class="bar-fill" style="width:${width.toFixed(1)}%"></div>
              </div>
              <div class="bar-value">${escapeHtml(`${formatNumber(trace.totalTokens)} tok`)}</div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderTraceTable(traces) {
  if (traces.length === 0) {
    renderEmpty(elements.traceTable, 'Trace history appears here after the first packed context call.');
    return;
  }

  elements.traceTable.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Trace</th>
          <th>Task</th>
          <th>Tokens</th>
          <th>Latency</th>
          <th>Feedback</th>
          <th>Snapshot</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${traces
          .map((trace) => {
            const feedback = isRecord(trace.feedback) ? trace.feedback : null;
            const feedbackOutcome = feedback?.outcome ?? 'pending';
            const isActive = trace.traceId === state.selectedTraceId;
            return `
              <tr>
                <td>
                  <strong>${escapeHtml(shortTraceId(trace.traceId))}</strong>
                  <div class="trace-hint">${escapeHtml(shortenText(trace.query, 54) || 'Untitled query')}</div>
                </td>
                <td>${escapeHtml(String(trace.taskType ?? 'general'))}</td>
                <td>${escapeHtml(formatNumber(trace.totalTokens))}</td>
                <td>${escapeHtml(formatLatency(trace.retrievalLatencyMs))}</td>
                <td><span class="${pillClass(feedbackOutcome)}">${escapeHtml(String(feedbackOutcome))}</span></td>
                <td>${trace.hasSnapshot ? 'yes' : 'no'}</td>
                <td>
                  <button
                    class="trace-button${isActive ? ' is-active' : ''}"
                    type="button"
                    data-trace-id="${escapeHtml(String(trace.traceId))}"
                  >
                    Inspect
                  </button>
                </td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;

  for (const button of elements.traceTable.querySelectorAll('[data-trace-id]')) {
    button.addEventListener('click', () => {
      const traceId = button.getAttribute('data-trace-id');
      if (!traceId) {
        return;
      }

      void loadTraceDetail(traceId);
    });
  }
}

function renderTraces(data) {
  const traces = asArray(data?.traces);
  renderTraceBars(traces);
  renderTraceTable(traces);
}

function renderPackDetail(packData) {
  if (!isRecord(packData) || packData.found !== true) {
    renderEmpty(
      elements.packDetail,
      packData?.message ?? 'Select a trace to inspect its packed context.'
    );
    return;
  }

  const metadata = asRecord(packData.metadata);
  const sourceBreakdown = asRecord(metadata.sourceBreakdown);
  const items = asArray(packData.items);
  const tokenBudget = Number(metadata.tokenBudget) || Number(metadata.totalTokens) || 0;
  const usedTokens = Number(metadata.totalTokens) || 0;
  const remainingTokens = Math.max(0, tokenBudget - usedTokens);
  const budgetPieces = items
    .map((item, index) => {
      const tokens = Number(item.tokenCount) || 0;
      const width = tokenBudget > 0 ? Math.max(3, (tokens / tokenBudget) * 100) : 0;
      const hue = 170 + (index % 5) * 18;
      return `
        <div
          class="budget-segment"
          style="width:${width.toFixed(1)}%; background:hsl(${hue} 72% 38%)"
          title="${escapeHtml(`${item.sourceType} ${tokens} tokens`)}"
        ></div>
      `;
    })
    .join('');

  const sourceList = Object.entries(sourceBreakdown)
    .map(([sourceType, value]) => {
      const entry = asRecord(value);
      return `
        <div class="meta-item">
          <strong>${escapeHtml(sourceType)}</strong>
          <div class="meta-value">${escapeHtml(`${formatNumber(entry.count)} items / ${formatNumber(entry.tokens)} tok`)}</div>
        </div>
      `;
    })
    .join('');

  elements.packDetail.innerHTML = `
    <div class="stack">
      <div class="budget-strip">
        ${budgetPieces}
        ${remainingTokens > 0 && tokenBudget > 0
          ? `<div class="budget-segment budget-segment-remaining" style="width:${((remainingTokens / tokenBudget) * 100).toFixed(1)}%"></div>`
          : ''}
      </div>
      <div class="legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#0f766e"></span>Used: ${escapeHtml(formatNumber(usedTokens))} tok</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#d6d3d1"></span>Free: ${escapeHtml(formatNumber(remainingTokens))} tok</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#b45309"></span>Dropped: ${escapeHtml(formatNumber(packData.droppedCount))}</span>
      </div>
      <div class="meta-grid">
        <div class="meta-item">
          <strong>Trace</strong>
          <div class="meta-value">${escapeHtml(String(packData.traceId))}</div>
        </div>
        <div class="meta-item">
          <strong>Task</strong>
          <div class="meta-value">${escapeHtml(String(metadata.taskTypeUsed ?? 'general'))}</div>
        </div>
        <div class="meta-item">
          <strong>Latency</strong>
          <div class="meta-value">${escapeHtml(formatLatency(metadata.retrievalLatencyMs))}</div>
        </div>
        <div class="meta-item">
          <strong>Diversity</strong>
          <div class="meta-value">${escapeHtml(formatScore(metadata.diversityScore))}</div>
        </div>
      </div>
      ${sourceList.length > 0 ? `<div class="meta-grid source-breakdown">${sourceList}</div>` : ''}
      <table>
        <thead>
          <tr>
            <th>Pos</th>
            <th>Source</th>
            <th>Score</th>
            <th>Tokens</th>
            <th>Reason</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map(
              (item) => `
                <tr>
                  <td>${escapeHtml(String(item.position ?? ''))}</td>
                  <td>${escapeHtml(String(item.sourceType ?? 'unknown'))}</td>
                  <td>${escapeHtml(formatScore(Number(item.score)))}</td>
                  <td>${escapeHtml(formatNumber(Number(item.tokenCount) || 0))}</td>
                  <td class="reason-text">${escapeHtml(String(item.reason ?? item.selectionReason ?? 'selected'))}</td>
                </tr>
              `
            )
            .join('')}
        </tbody>
      </table>
      <div class="detail-note">
        <strong>Footer</strong>
        <pre>${escapeHtml(String(packData.footer ?? ''))}</pre>
      </div>
    </div>
  `;
}

function renderCandidateDetail(candidateData) {
  if (!isRecord(candidateData) || candidateData.found !== true) {
    renderEmpty(
      elements.candidateDetail,
      candidateData?.message ?? 'Candidate selection details appear here for the selected trace.'
    );
    return;
  }

  const items = asArray(candidateData.items);

  elements.candidateDetail.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Status</th>
          <th>Source</th>
          <th>Score</th>
          <th>Tokens</th>
          <th>Drop Code</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        ${items
          .map((item) => {
            const selected = item.selected === true;
            return `
              <tr>
                <td><span class="${pillClass(selected ? 'success' : 'partial')}">${selected ? 'selected' : 'dropped'}</span></td>
                <td>${escapeHtml(String(item.sourceType ?? 'unknown'))}</td>
                <td>${escapeHtml(formatScore(Number(item.score)))}</td>
                <td>${escapeHtml(formatNumber(Number(item.tokenCount) || 0))}</td>
                <td>${escapeHtml(String(item.selectionReasonCode ?? 'unknown'))}</td>
                <td class="reason-text">${escapeHtml(String(item.selectionReason ?? item.reason ?? 'n/a'))}</td>
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

function renderWeights(data) {
  const profiles = asRecord(data?.profiles);
  const drift = asRecord(data?.driftFromDefaults);
  const taskTypes = Object.keys(profiles);
  const signals = Object.keys(SIGNAL_COLORS);

  if (taskTypes.length === 0) {
    renderEmpty(elements.weightsChart, 'Weight profiles appear after the runtime initializes.');
    renderEmpty(elements.weightsTable, 'No learned weight data available.');
    return;
  }

  const width = 640;
  const height = 240;
  const padding = { top: 24, right: 18, bottom: 48, left: 36 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const groupWidth = plotWidth / taskTypes.length;
  const barWidth = Math.max(10, (groupWidth - 16) / signals.length);

  const svgBars = taskTypes
    .flatMap((taskType, groupIndex) => {
      const weights = asRecord(profiles[taskType]);
      return signals.map((signal, signalIndex) => {
        const rawValue = Number(weights[signal]) || 0;
        const barHeight = Math.max(0, rawValue) * plotHeight;
        const x = padding.left + groupIndex * groupWidth + 8 + signalIndex * barWidth;
        const y = padding.top + (plotHeight - barHeight);
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(barWidth - 4).toFixed(1)}" height="${barHeight.toFixed(1)}" rx="6" fill="${SIGNAL_COLORS[signal]}"></rect>`;
      });
    })
    .join('');

  const svgLabels = taskTypes
    .map((taskType, groupIndex) => {
      const x = padding.left + groupIndex * groupWidth + groupWidth / 2;
      return `<text x="${x.toFixed(1)}" y="${height - 16}" text-anchor="middle" class="svg-label">${escapeHtml(taskType)}</text>`;
    })
    .join('');

  elements.weightsChart.innerHTML = `
    <svg class="weights-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Current scorer weights by task type">
      <line x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${padding.top + plotHeight}" stroke="rgba(31, 41, 51, 0.22)"></line>
      <line x1="${padding.left}" y1="${padding.top + plotHeight}" x2="${width - padding.right}" y2="${padding.top + plotHeight}" stroke="rgba(31, 41, 51, 0.22)"></line>
      ${svgBars}
      ${svgLabels}
    </svg>
    <div class="legend">
      ${signals
        .map(
          (signal) => `
            <span class="legend-item">
              <span class="legend-swatch" style="background:${SIGNAL_COLORS[signal]}"></span>
              ${escapeHtml(signal)}
            </span>
          `
        )
        .join('')}
    </div>
  `;

  elements.weightsTable.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Task</th>
          ${signals.map((signal) => `<th>${escapeHtml(signal)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${taskTypes
          .map((taskType) => {
            const weights = asRecord(profiles[taskType]);
            const driftProfile = asRecord(drift[taskType]);
            return `
              <tr>
                <td>
                  <strong>${escapeHtml(taskType)}</strong>
                  <div class="trace-hint">
                    ${signals
                      .map((signal) => `${signal} drift ${formatScore(Number(driftProfile[signal]) || 0)}`)
                      .join(' | ')}
                  </div>
                </td>
                ${signals
                  .map((signal) => `<td>${escapeHtml(formatScore(Number(weights[signal]) || 0))}</td>`)
                  .join('')}
              </tr>
            `;
          })
          .join('')}
      </tbody>
    </table>
  `;
}

function renderGraph(data) {
  const files = asArray(data?.topFiles);
  if (files.length === 0) {
    renderEmpty(
      elements.graphCard,
      'Project graph data appears after a project or session pack hydrates the workspace.'
    );
    return;
  }

  const width = 640;
  const height = 240;
  const centerX = width / 2;
  const centerY = height / 2 - 10;
  const radiusX = Math.min(250, width * 0.34);
  const radiusY = 72;
  const positions = new Map();

  files.forEach((file, index) => {
    const angle = (Math.PI * 2 * index) / Math.max(files.length, 1);
    const x = files.length === 1 ? centerX : centerX + Math.cos(angle) * radiusX;
    const y = files.length === 1 ? centerY : centerY + Math.sin(angle) * radiusY;
    positions.set(file.filePath, { x, y });
  });

  const topFileSet = new Set(files.map((file) => file.filePath));
  const edges = [];

  for (const file of files) {
    for (const neighbor of asArray(file.neighbors)) {
      if (!topFileSet.has(neighbor) || String(file.filePath) >= String(neighbor)) {
        continue;
      }

      edges.push([file.filePath, neighbor]);
    }
  }

  const edgeSvg = edges
    .map(([sourcePath, targetPath]) => {
      const source = positions.get(sourcePath);
      const target = positions.get(targetPath);
      if (!source || !target) {
        return '';
      }

      return `<line x1="${source.x.toFixed(1)}" y1="${source.y.toFixed(1)}" x2="${target.x.toFixed(1)}" y2="${target.y.toFixed(1)}" stroke="rgba(15, 118, 110, 0.25)" stroke-width="1.5"></line>`;
    })
    .join('');

  const nodeSvg = files
    .map((file) => {
      const position = positions.get(file.filePath);
      const graphRank = Number(file.graphRank) || 0;
      const radius = 12 + Math.max(0, Math.min(24, graphRank * 22));
      return `
        <circle cx="${position.x.toFixed(1)}" cy="${position.y.toFixed(1)}" r="${radius.toFixed(1)}" fill="rgba(15, 118, 110, 0.18)" stroke="#0f766e" stroke-width="2"></circle>
        <text x="${position.x.toFixed(1)}" y="${(position.y + radius + 16).toFixed(1)}" text-anchor="middle" class="svg-label">${escapeHtml(shortenText(file.filePath, 18))}</text>
      `;
    })
    .join('');

  elements.graphCard.innerHTML = `
    <svg class="graph-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Top graph-ranked files and their local neighbors">
      ${edgeSvg}
      ${nodeSvg}
    </svg>
    <table>
      <thead>
        <tr>
          <th>File</th>
          <th>Rank</th>
          <th>Lang</th>
          <th>Neighbors</th>
        </tr>
      </thead>
      <tbody>
        ${files
          .map(
            (file) => `
              <tr>
                <td>
                  <strong>${escapeHtml(String(file.filePath ?? ''))}</strong>
                  <div class="trace-hint">${escapeHtml(asArray(file.symbols).join(', ') || 'no symbols')}</div>
                </td>
                <td>${escapeHtml(formatScore(Number(file.graphRank) || 0))}</td>
                <td>${escapeHtml(String(file.language ?? 'n/a'))}</td>
                <td class="reason-text">${escapeHtml(asArray(file.neighbors).join(', ') || 'none')}</td>
              </tr>
            `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function renderConventions(data) {
  const summary = asRecord(data?.summary);
  const chunks = asArray(data?.chunks);

  if (chunks.length === 0) {
    renderEmpty(
      elements.conventionsCard,
      'Convention chunks appear after workspace convention files are scanned.'
    );
    return;
  }

  elements.conventionsCard.innerHTML = `
    <div class="legend">
      <span class="legend-item"><span class="legend-swatch" style="background:#0f766e"></span>${escapeHtml(`${formatNumber(summary.fileCount)} files`)}</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#b45309"></span>${escapeHtml(`${formatNumber(summary.chunkCount)} chunks`)}</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#2563eb"></span>${escapeHtml(`updated ${formatTimestamp(summary.lastCollectedAt)}`)}</span>
    </div>
    <table>
      <thead>
        <tr>
          <th>File</th>
          <th>Title</th>
          <th>Priority</th>
          <th>Format</th>
          <th>Preview</th>
        </tr>
      </thead>
      <tbody>
        ${chunks
          .map(
            (chunk) => `
              <tr>
                <td>${escapeHtml(String(chunk.filePath ?? ''))}</td>
                <td>${escapeHtml(String(chunk.title ?? chunk.kind ?? 'Untitled'))}</td>
                <td>${escapeHtml(String(chunk.priority ?? 'medium'))}</td>
                <td>${escapeHtml(String(chunk.format ?? 'generic'))}</td>
                <td class="convention-preview">${escapeHtml(String(chunk.contentPreview ?? ''))}</td>
              </tr>
            `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function loadTraceDetail(traceId) {
  state.selectedTraceId = traceId;
  state.detailGeneration += 1;
  const currentGeneration = state.detailGeneration;
  renderTraceTable(asArray(asRecord(state.dashboard?.traces).traces));
  renderEmpty(elements.packDetail, 'Loading pack detail...');
  renderEmpty(elements.candidateDetail, 'Loading candidate detail...');

  try {
    const [pack, candidates] = await Promise.all([
      fetchJson(`/api/pack?traceId=${encodeURIComponent(traceId)}`),
      fetchJson(`/api/candidates?traceId=${encodeURIComponent(traceId)}&limit=25`)
    ]);

    if (currentGeneration !== state.detailGeneration) {
      return;
    }

    state.pack = pack;
    state.candidates = candidates;
    renderPackDetail(pack);
    renderCandidateDetail(candidates);
  } catch (error) {
    if (currentGeneration !== state.detailGeneration) {
      return;
    }

    const message = error instanceof Error ? error.message : 'Failed to load trace detail.';
    renderEmpty(elements.packDetail, message);
    renderEmpty(elements.candidateDetail, message);
  }
}

async function loadDashboard() {
  state.loadGeneration += 1;
  const currentGeneration = state.loadGeneration;
  elements.refreshButton.disabled = true;
  setStatus('Refreshing dashboard snapshot...');

  try {
    const dashboard = await fetchJson('/api/dashboard');
    if (currentGeneration !== state.loadGeneration) {
      return;
    }

    state.dashboard = dashboard;
    renderSummary(dashboard);
    renderTraces(dashboard.traces);
    renderWeights(dashboard.weights);
    renderGraph(dashboard.graph);
    renderConventions(dashboard.conventions);

    const traces = asArray(asRecord(dashboard.traces).traces);
    const traceIds = new Set(traces.map((trace) => trace.traceId));
    if (!state.selectedTraceId || !traceIds.has(state.selectedTraceId)) {
      state.selectedTraceId = traces[0]?.traceId ?? null;
    }

    if (state.selectedTraceId) {
      await loadTraceDetail(state.selectedTraceId);
    } else {
      renderEmpty(elements.packDetail, 'Select a trace to inspect its packed context.');
      renderEmpty(elements.candidateDetail, 'Candidate reasons appear here for the selected trace.');
    }

    setStatus(`Last refreshed ${formatTimestamp(dashboard.generatedAt)}.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Dashboard refresh failed.';
    setStatus(message, 'error');
  } finally {
    elements.refreshButton.disabled = false;
  }
}

elements.refreshButton.addEventListener('click', () => {
  void loadDashboard();
});

void loadDashboard();
