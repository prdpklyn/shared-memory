const SIGNAL_ORDER = ['semanticSimilarity', 'decayScore', 'sessionRecency', 'graphRank', 'decisionValue'];

const state = {
  selectedTraceId: null,
  loadGeneration: 0,
  detailGeneration: 0,
  mountedContainer: null,
  mountedClickHandler: null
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
  return Number.isFinite(value) ? Number(value).toFixed(2) : 'n/a';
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

function formatDateLabel(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'Unknown date';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value.slice(0, 10);
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium'
  }).format(date);
}

function formatTimeLabel(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'n/a';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    timeStyle: 'short'
  }).format(date);
}

function shortenText(value, maxLength = 72) {
  const text = String(value ?? '').trim();
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxLength - 1))}...`;
}

function emptyState(title, body) {
  return `
    <article style="padding: 20px; border-radius: 18px; background: rgba(255, 254, 250, 0.96); border: 1px dashed rgba(28, 36, 48, 0.16);">
      <h3 style="margin: 0 0 8px; font-family: 'Iowan Old Style', 'Charter', serif;">${escapeHtml(title)}</h3>
      <p style="margin: 0; color: #5b6670; line-height: 1.6;">${escapeHtml(body)}</p>
    </article>
  `;
}

function pillStyle(kind) {
  switch (kind) {
    case 'warning':
      return 'background: rgba(180, 83, 9, 0.12); color: #8b4c0a;';
    case 'accent':
      return 'background: rgba(11, 110, 98, 0.12); color: #0b6e62;';
    default:
      return 'background: rgba(37, 99, 235, 0.12); color: #1d4ed8;';
  }
}

function hasDrift(driftFromDefaults) {
  const profiles = asRecord(driftFromDefaults);
  return Object.values(profiles).some((profile) => {
    const record = asRecord(profile);
    return SIGNAL_ORDER.some((signal) => Math.abs(Number(record[signal]) || 0) > 0.0001);
  });
}

function buildTimelineMarkup(data) {
  const entries = [...asArray(data?.entries)]
    .filter(isRecord)
    .sort((left, right) => {
      const leftTime = Date.parse(String(left.timestamp ?? ''));
      const rightTime = Date.parse(String(right.timestamp ?? ''));
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
        return leftTime - rightTime;
      }

      return String(left.id ?? '').localeCompare(String(right.id ?? ''));
    });

  if (entries.length === 0) {
    return emptyState(
      'No activity yet',
      'Session actions, traces, and memory events will appear here after the workspace is used.'
    );
  }

  const groups = [];
  let currentLabel = '';
  let currentEntries = [];

  for (const entry of entries) {
    const label = formatDateLabel(String(entry.timestamp ?? ''));
    if (label !== currentLabel) {
      if (currentEntries.length > 0) {
        groups.push({ label: currentLabel, entries: currentEntries });
      }
      currentLabel = label;
      currentEntries = [entry];
    } else {
      currentEntries.push(entry);
    }
  }

  if (currentEntries.length > 0) {
    groups.push({ label: currentLabel, entries: currentEntries });
  }

  return `
    <div style="display:grid; gap: 18px;">
      ${groups
        .map(
          (group) => `
            <section style="display:grid; gap: 12px;">
              <div style="display:flex; align-items:center; gap: 10px; color:#5b6670; font-size: 0.78rem; letter-spacing: 0.14em; text-transform: uppercase; font-weight: 800;">
                <span style="width: 12px; height: 12px; border-radius: 999px; background: rgba(11, 110, 98, 0.3);"></span>
                ${escapeHtml(group.label)}
              </div>
              <div style="display:grid; gap: 10px; padding-left: 12px; border-left: 1px solid rgba(28, 36, 48, 0.12);">
                ${group.entries
                  .map((entry) => {
                    const tone = String(entry.tone ?? 'neutral');
                    const kind = String(entry.kind ?? 'event');
                    return `
                      <article style="display:grid; gap: 6px; padding: 14px 16px; border-radius: 16px; background: rgba(255, 254, 250, 0.98); border: 1px solid rgba(28, 36, 48, 0.08);">
                        <div style="display:flex; align-items:center; justify-content:space-between; gap: 10px;">
                          <strong style="font-size: 0.98rem;">${escapeHtml(String(entry.title ?? 'Untitled event'))}</strong>
                          <span style="padding: 4px 10px; border-radius: 999px; font-size: 0.72rem; font-weight: 800; text-transform: uppercase; ${pillStyle(tone)}">${escapeHtml(kind)}</span>
                        </div>
                        <div style="display:flex; flex-wrap:wrap; gap: 10px; color:#5b6670; font-size: 0.92rem;">
                          <span>${escapeHtml(formatTimeLabel(String(entry.timestamp ?? '')))}</span>
                          <span>${escapeHtml(String(entry.detail ?? ''))}</span>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `
        )
        .join('')}
    </div>
  `;
}

function buildTraceTableMarkup(traces) {
  const entries = asArray(traces?.traces);

  if (entries.length === 0) {
    return emptyState(
      'No traces yet',
      'Run `memory.pack_context` or use Try It to create the first trace entry.'
    );
  }

  return `
    <div style="display:grid; gap: 14px;">
      <div style="overflow:auto; border-radius: 18px; border: 1px solid rgba(28, 36, 48, 0.08); background: rgba(255, 254, 250, 0.98);">
        <table style="width:100%; border-collapse: collapse;">
          <thead>
            <tr style="text-align:left; background: rgba(11, 110, 98, 0.06);">
              <th style="padding: 12px 14px;">Trace</th>
              <th style="padding: 12px 14px;">Task</th>
              <th style="padding: 12px 14px;">Tokens</th>
              <th style="padding: 12px 14px;">Feedback</th>
              <th style="padding: 12px 14px;"></th>
            </tr>
          </thead>
          <tbody>
            ${entries
              .map((trace) => {
                const feedback = asRecord(trace.feedback);
                const outcome = String(feedback.outcome ?? 'pending');
                const active = trace.traceId === state.selectedTraceId;
                return `
                  <tr style="border-top: 1px solid rgba(28, 36, 48, 0.08); ${active ? 'background: rgba(11, 110, 98, 0.04);' : ''}">
                    <td style="padding: 12px 14px;">
                      <strong>${escapeHtml(shortenText(String(trace.traceId ?? ''), 12))}</strong>
                      <div style="color:#5b6670; font-size: 0.9rem;">${escapeHtml(shortenText(String(trace.query ?? ''), 56))}</div>
                    </td>
                    <td style="padding: 12px 14px;">${escapeHtml(String(trace.taskType ?? 'general'))}</td>
                    <td style="padding: 12px 14px;">${escapeHtml(formatNumber(Number(trace.totalTokens) || 0))}</td>
                    <td style="padding: 12px 14px;">
                      <span style="display:inline-flex; padding: 4px 10px; border-radius: 999px; font-size: 0.72rem; font-weight: 800; text-transform: uppercase; ${pillStyle(outcome === 'miss' ? 'warning' : outcome === 'success' ? 'accent' : 'neutral')}">
                        ${escapeHtml(outcome)}
                      </span>
                    </td>
                    <td style="padding: 12px 14px; text-align:right;">
                      <button type="button" data-trace-id="${escapeHtml(String(trace.traceId ?? ''))}" style="border:none; border-radius: 999px; padding: 8px 14px; font: inherit; font-weight: 700; background: #0b6e62; color: #fff; cursor: pointer;">Inspect</button>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
      <div style="display:grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px;">
        <article data-activity-pack-detail style="padding: 16px; border-radius: 18px; background: rgba(255, 254, 250, 0.98); border: 1px solid rgba(28, 36, 48, 0.08);">
          ${emptyState('Pack detail', 'Select a trace to inspect the packed context.')}
        </article>
        <article data-activity-candidate-detail style="padding: 16px; border-radius: 18px; background: rgba(255, 254, 250, 0.98); border: 1px solid rgba(28, 36, 48, 0.08);">
          ${emptyState('Candidate detail', 'Candidate reasons appear here for the selected trace.')}
        </article>
      </div>
    </div>
  `;
}

function buildPackDetailMarkup(packData) {
  if (!isRecord(packData) || packData.found !== true) {
    return emptyState(
      'Pack detail',
      typeof packData?.message === 'string' ? packData.message : 'Select a trace to inspect the packed context.'
    );
  }

  const metadata = asRecord(packData.metadata);
  const items = asArray(packData.items);
  const totalTokens = Number(metadata.totalTokens) || 0;
  const tokenBudget = Number(metadata.tokenBudget) || totalTokens;
  const remainingTokens = Math.max(0, tokenBudget - totalTokens);

  return `
    <div style="display:grid; gap: 12px;">
      <div style="display:flex; flex-wrap:wrap; gap: 10px;">
        <span style="padding: 4px 10px; border-radius: 999px; background: rgba(11, 110, 98, 0.12); color:#0b6e62; font-size: 0.75rem; font-weight: 800;">${escapeHtml(String(metadata.taskTypeUsed ?? 'general'))}</span>
        <span style="padding: 4px 10px; border-radius: 999px; background: rgba(37, 99, 235, 0.12); color:#1d4ed8; font-size: 0.75rem; font-weight: 800;">${escapeHtml(formatNumber(totalTokens))} / ${escapeHtml(formatNumber(tokenBudget))} tokens</span>
        <span style="padding: 4px 10px; border-radius: 999px; background: rgba(180, 83, 9, 0.12); color:#8b4c0a; font-size: 0.75rem; font-weight: 800;">${escapeHtml(formatNumber(packData.droppedCount || 0))} dropped</span>
      </div>
      <div style="font-size: 0.92rem; color:#5b6670;">Remaining budget: ${escapeHtml(formatNumber(remainingTokens))} tokens</div>
      <div style="overflow:auto; border-radius: 16px; border: 1px solid rgba(28, 36, 48, 0.08);">
        <table style="width:100%; border-collapse: collapse;">
          <thead>
            <tr style="text-align:left; background: rgba(11, 110, 98, 0.06);">
              <th style="padding: 10px 12px;">Pos</th>
              <th style="padding: 10px 12px;">Source</th>
              <th style="padding: 10px 12px;">Score</th>
              <th style="padding: 10px 12px;">Tokens</th>
              <th style="padding: 10px 12px;">Reason</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (item) => `
                  <tr style="border-top: 1px solid rgba(28, 36, 48, 0.08);">
                    <td style="padding: 10px 12px;">${escapeHtml(String(item.position ?? ''))}</td>
                    <td style="padding: 10px 12px;">${escapeHtml(String(item.sourceType ?? 'unknown'))}</td>
                    <td style="padding: 10px 12px;">${escapeHtml(formatScore(Number(item.score)))}</td>
                    <td style="padding: 10px 12px;">${escapeHtml(formatNumber(Number(item.tokenCount) || 0))}</td>
                    <td style="padding: 10px 12px;">${escapeHtml(String(item.selectionReason ?? item.reason ?? 'selected'))}</td>
                  </tr>
                `
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <pre style="margin: 0; padding: 12px; border-radius: 16px; background: rgba(28, 36, 48, 0.04); white-space: pre-wrap;">${escapeHtml(String(packData.footer ?? ''))}</pre>
    </div>
  `;
}

function buildCandidateDetailMarkup(candidateData) {
  if (!isRecord(candidateData) || candidateData.found !== true) {
    return emptyState(
      'Candidate detail',
      typeof candidateData?.message === 'string' ? candidateData.message : 'Candidate reasons appear here for the selected trace.'
    );
  }

  const items = asArray(candidateData.items);

  return `
    <div style="overflow:auto; border-radius: 16px; border: 1px solid rgba(28, 36, 48, 0.08);">
      <table style="width:100%; border-collapse: collapse;">
        <thead>
          <tr style="text-align:left; background: rgba(11, 110, 98, 0.06);">
            <th style="padding: 10px 12px;">Status</th>
            <th style="padding: 10px 12px;">Source</th>
            <th style="padding: 10px 12px;">Score</th>
            <th style="padding: 10px 12px;">Tokens</th>
            <th style="padding: 10px 12px;">Drop code</th>
          </tr>
        </thead>
        <tbody>
          ${items
            .map((item) => `
              <tr style="border-top: 1px solid rgba(28, 36, 48, 0.08);">
                <td style="padding: 10px 12px;">${escapeHtml(item.selected === true ? 'selected' : 'dropped')}</td>
                <td style="padding: 10px 12px;">${escapeHtml(String(item.sourceType ?? 'unknown'))}</td>
                <td style="padding: 10px 12px;">${escapeHtml(formatScore(Number(item.score)))}</td>
                <td style="padding: 10px 12px;">${escapeHtml(formatNumber(Number(item.tokenCount) || 0))}</td>
                <td style="padding: 10px 12px;">${escapeHtml(String(item.selectionReasonCode ?? 'unknown'))}</td>
              </tr>
            `)
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function buildWeightDriftMarkup(weights) {
  const profiles = asRecord(weights?.profiles);
  const drift = asRecord(weights?.driftFromDefaults);
  const taskTypes = Object.keys(profiles);
  const anyDrift = hasDrift(drift);

  if (taskTypes.length === 0) {
    return emptyState('No weights yet', 'Weight profiles appear after the runtime initializes.');
  }

  if (!anyDrift) {
    return emptyState(
      'No drift yet',
      'The runtime is still using the default scorer profiles. That is normal until the trace learner sees feedback.'
    );
  }

  return `
    <div style="overflow:auto; border-radius: 18px; border: 1px solid rgba(28, 36, 48, 0.08); background: rgba(255, 254, 250, 0.98);">
      <table style="width:100%; border-collapse: collapse;">
        <thead>
          <tr style="text-align:left; background: rgba(11, 110, 98, 0.06);">
            <th style="padding: 12px 14px;">Task</th>
            ${SIGNAL_ORDER.map((signal) => `<th style="padding: 12px 14px;">${escapeHtml(signal)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${taskTypes
            .map((taskType) => {
              const weightsForTask = asRecord(profiles[taskType]);
              const driftForTask = asRecord(drift[taskType]);
              return `
                <tr style="border-top: 1px solid rgba(28, 36, 48, 0.08);">
                  <td style="padding: 12px 14px;">
                    <strong>${escapeHtml(taskType)}</strong>
                    <div style="color:#5b6670; font-size: 0.88rem;">${escapeHtml(
                      SIGNAL_ORDER.map((signal) => `${signal} drift ${formatScore(Number(driftForTask[signal]) || 0)}`).join(' | ')
                    )}</div>
                  </td>
                  ${SIGNAL_ORDER.map((signal) => `<td style="padding: 12px 14px;">${escapeHtml(formatScore(Number(weightsForTask[signal]) || 0))}</td>`).join('')}
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function buildActivityMarkup(data) {
  const timeline = asRecord(data.timeline);
  const traces = asRecord(data.traces);
  const weights = asRecord(data.weights);

  return `
    <div style="display:grid; gap: 18px;">
      <section style="display:grid; gap: 14px; padding: 20px; border-radius: 22px; background: rgba(255, 251, 246, 0.94); border: 1px solid rgba(28, 36, 48, 0.08);">
        <div style="display:flex; align-items:end; justify-content:space-between; gap: 16px; flex-wrap:wrap;">
          <div>
            <p style="margin:0; color:#0b6e62; text-transform:uppercase; letter-spacing:0.14em; font-size:0.72rem; font-weight:800;">Activity</p>
            <h2 style="margin: 8px 0 0; font-family:'Iowan Old Style','Charter',serif;">Timeline</h2>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap: 10px;">
            <span style="padding: 6px 12px; border-radius: 999px; background: rgba(11, 110, 98, 0.12); color:#0b6e62; font-weight:800; font-size:0.78rem;">${escapeHtml(formatNumber(Number(asRecord(timeline.summary).totalEntries) || 0))} entries</span>
            <span style="padding: 6px 12px; border-radius: 999px; background: rgba(37, 99, 235, 0.12); color:#1d4ed8; font-weight:800; font-size:0.78rem;">${escapeHtml(formatTimestamp(timeline.generatedAt))}</span>
          </div>
        </div>
        ${buildTimelineMarkup(timeline)}
      </section>

      <section style="display:grid; gap: 14px; padding: 20px; border-radius: 22px; background: rgba(255, 251, 246, 0.94); border: 1px solid rgba(28, 36, 48, 0.08);">
        <div style="display:flex; align-items:end; justify-content:space-between; gap: 16px; flex-wrap:wrap;">
          <div>
            <p style="margin:0; color:#0b6e62; text-transform:uppercase; letter-spacing:0.14em; font-size:0.72rem; font-weight:800;">Activity</p>
            <h2 style="margin: 8px 0 0; font-family:'Iowan Old Style','Charter',serif;">Pack History</h2>
          </div>
          <div style="color:#5b6670;">${escapeHtml(formatNumber(asArray(traces.traces).length))} traces</div>
        </div>
        ${buildTraceTableMarkup(traces)}
      </section>

      <section style="display:grid; gap: 14px; padding: 20px; border-radius: 22px; background: rgba(255, 251, 246, 0.94); border: 1px solid rgba(28, 36, 48, 0.08);">
        <div style="display:flex; align-items:end; justify-content:space-between; gap: 16px; flex-wrap:wrap;">
          <div>
            <p style="margin:0; color:#0b6e62; text-transform:uppercase; letter-spacing:0.14em; font-size:0.72rem; font-weight:800;">Activity</p>
            <h2 style="margin: 8px 0 0; font-family:'Iowan Old Style','Charter',serif;">Weight Drift</h2>
          </div>
          <div style="color:#5b6670;">Learned profiles</div>
        </div>
        ${buildWeightDriftMarkup(weights)}
      </section>
    </div>
  `;
}

function queryDetailRoot(container, selector) {
  return typeof container?.querySelector === 'function' ? container.querySelector(selector) : null;
}

function setInnerHtml(element, html) {
  if (element) {
    element.innerHTML = html;
  }
}

async function loadTraceDetail(shellApi, container, traceId) {
  const generation = ++state.detailGeneration;
  const packRoot = queryDetailRoot(container, '[data-activity-pack-detail]');
  const candidateRoot = queryDetailRoot(container, '[data-activity-candidate-detail]');

  setInnerHtml(packRoot, emptyState('Pack detail', 'Loading pack detail...'));
  setInnerHtml(candidateRoot, emptyState('Candidate detail', 'Loading candidate detail...'));

  try {
    const [pack, candidates] = await Promise.all([
      shellApi.fetchJson(`/api/pack?traceId=${encodeURIComponent(traceId)}`),
      shellApi.fetchJson(`/api/candidates?traceId=${encodeURIComponent(traceId)}&limit=25`)
    ]);

    if (generation !== state.detailGeneration) {
      return;
    }

    setInnerHtml(packRoot, buildPackDetailMarkup(pack));
    setInnerHtml(candidateRoot, buildCandidateDetailMarkup(candidates));
  } catch (error) {
    if (generation !== state.detailGeneration) {
      return;
    }

    const message = error instanceof Error ? error.message : 'Failed to load trace detail.';
    setInnerHtml(packRoot, emptyState('Pack detail', message));
    setInnerHtml(candidateRoot, emptyState('Candidate detail', message));
  }
}

function bindTraceButtons(container, shellApi) {
  if (state.mountedContainer && state.mountedClickHandler) {
    state.mountedContainer.removeEventListener('click', state.mountedClickHandler);
  }

  state.mountedContainer = container;

  state.mountedClickHandler = (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const button = target.closest('[data-trace-id]');
    if (!button) {
      return;
    }

    const traceId = button.getAttribute('data-trace-id');
    if (!traceId) {
      return;
    }

    state.selectedTraceId = traceId;
    void loadTraceDetail(shellApi, container, traceId);
    if (typeof shellApi.setStatus === 'function') {
      shellApi.setStatus(`Inspecting ${traceId}.`);
    }
  };

  container.addEventListener('click', state.mountedClickHandler);
}

export function buildWeightDriftMarkupForTest(weights) {
  return buildWeightDriftMarkup(weights);
}

export async function render(container, shellApi) {
  const currentGeneration = ++state.loadGeneration;
  if (typeof shellApi?.setStatus === 'function') {
    shellApi.setStatus('Loading activity...');
  }

  if (state.mountedContainer && state.mountedClickHandler) {
    state.mountedContainer.removeEventListener('click', state.mountedClickHandler);
    state.mountedContainer = null;
    state.mountedClickHandler = null;
  }

  container.innerHTML = `
    <div style="display:grid; gap: 18px;">
      ${emptyState('Loading activity', 'Fetching timeline, traces, and weight drift data...')}
    </div>
  `;

  try {
    const [timeline, traces, weights] = await Promise.all([
      shellApi.fetchJson('/api/timeline'),
      shellApi.fetchJson('/api/traces?limit=25'),
      shellApi.fetchJson('/api/weights')
    ]);

    if (currentGeneration !== state.loadGeneration) {
      return;
    }

    container.innerHTML = buildActivityMarkup({
      timeline,
      traces,
      weights
    });

    bindTraceButtons(container, shellApi);

    const traceItems = asArray(asRecord(traces).traces);
    const initialTraceId = traceItems[0]?.traceId ?? null;
    state.selectedTraceId = initialTraceId;

    if (initialTraceId) {
      await loadTraceDetail(shellApi, container, initialTraceId);
    }

    if (typeof shellApi?.setStatus === 'function') {
      shellApi.setStatus('Activity loaded.');
    }
  } catch (error) {
    if (currentGeneration !== state.loadGeneration) {
      return;
    }

    const message = error instanceof Error ? error.message : 'Failed to load activity.';
    container.innerHTML = `
      <div style="display:grid; gap: 18px;">
        ${emptyState('Activity unavailable', message)}
      </div>
    `;
    if (typeof shellApi?.setStatus === 'function') {
      shellApi.setStatus(message, 'error');
    }
  }
}
