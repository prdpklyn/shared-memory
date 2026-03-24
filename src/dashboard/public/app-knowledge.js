function getShellApi() {
  return window.UnifiedContextDashboard;
}

function escapeHtml(value) {
  return getShellApi().escapeHtml(value);
}

function formatNumber(value) {
  return getShellApi().formatNumber(value);
}

function formatPercent(value, fractionDigits = 0) {
  return getShellApi().formatPercent(value, fractionDigits);
}

function renderEmptyState(container, title, body) {
  container.innerHTML = `
    <article class="knowledge-empty">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(body)}</p>
    </article>
  `;
}

function ensureStyles(container) {
  if (document.head.querySelector('[data-knowledge-styles]')) {
    return;
  }

  const style = document.createElement('style');
  style.setAttribute('data-knowledge-styles', 'true');
  style.textContent = `
    .knowledge-view {
      display: grid;
      gap: 20px;
    }

    .knowledge-header {
      display: flex;
      justify-content: space-between;
      gap: 18px;
      align-items: start;
    }

    .knowledge-kicker {
      margin: 0;
      color: var(--accent);
      text-transform: uppercase;
      letter-spacing: 0.14em;
      font-size: 0.72rem;
      font-weight: 800;
    }

    .knowledge-title {
      margin: 8px 0 0;
      font-family: "Iowan Old Style", "Charter", serif;
      font-size: clamp(1.8rem, 3vw, 2.8rem);
      line-height: 1;
    }

    .knowledge-meta {
      color: var(--muted);
      margin: 10px 0 0;
      line-height: 1.6;
    }

    .knowledge-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.6fr) minmax(320px, 1fr);
      gap: 18px;
    }

    .knowledge-panel {
      background: var(--panel-strong);
      border: 1px solid var(--line);
      border-radius: 22px;
      padding: 18px;
      display: grid;
      gap: 14px;
      align-content: start;
    }

    .knowledge-panel h3 {
      margin: 0;
      font-family: "Iowan Old Style", "Charter", serif;
      font-size: 1.3rem;
    }

    .knowledge-clusters {
      display: grid;
      gap: 14px;
    }

    .cluster-card {
      border-radius: 18px;
      padding: 16px;
      border: 1px solid rgba(11, 110, 98, 0.12);
      background: rgba(255, 255, 255, 0.7);
      display: grid;
      gap: 10px;
    }

    .cluster-card header,
    .rule-row,
    .file-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: center;
    }

    .cluster-name {
      font-weight: 800;
    }

    .cluster-summary {
      margin: 0;
      color: var(--muted);
      line-height: 1.55;
    }

    .chip-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .chip {
      padding: 6px 10px;
      border-radius: 999px;
      background: rgba(11, 110, 98, 0.12);
      color: var(--accent-strong);
      font-size: 0.84rem;
      font-weight: 700;
    }

    .rules-list,
    .file-list {
      display: grid;
      gap: 10px;
    }

    .rule-row {
      padding: 12px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.72);
      border: 1px solid rgba(28, 36, 48, 0.08);
    }

    .rule-meta {
      color: var(--muted);
      font-size: 0.86rem;
    }

    .rule-sentence {
      font-weight: 700;
      margin: 0;
      line-height: 1.45;
    }

    .priority-pill {
      padding: 4px 8px;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      background: var(--accent-soft);
      color: var(--accent-strong);
      white-space: nowrap;
    }

    .priority-pill.is-high {
      background: rgba(179, 58, 44, 0.12);
      color: var(--danger);
    }

    .priority-pill.is-medium {
      background: rgba(172, 91, 18, 0.12);
      color: var(--warning);
    }

    .file-row {
      align-items: end;
    }

    .file-name {
      font-weight: 800;
    }

    .bar-track {
      margin-top: 10px;
      height: 12px;
      border-radius: 999px;
      background: rgba(28, 36, 48, 0.08);
      overflow: hidden;
    }

    .bar-fill {
      height: 100%;
      border-radius: inherit;
      background: linear-gradient(90deg, var(--accent), #2b8d7f);
    }

    .knowledge-empty {
      min-height: 280px;
      display: grid;
      align-content: center;
      gap: 10px;
      padding: 28px;
      border-radius: 20px;
      background: var(--panel-strong);
      border: 1px dashed rgba(28, 36, 48, 0.18);
    }

    .knowledge-empty h2 {
      margin: 0;
      font-family: "Iowan Old Style", "Charter", serif;
    }

    .knowledge-empty p {
      margin: 0;
      color: var(--muted);
      line-height: 1.6;
      max-width: 64ch;
    }

    .knowledge-empty-inline {
      padding: 14px 16px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.72);
      border: 1px dashed rgba(28, 36, 48, 0.16);
      color: var(--muted);
    }

    @media (max-width: 920px) {
      .knowledge-header,
      .knowledge-grid {
        grid-template-columns: 1fr;
        display: grid;
      }
    }
  `;

  document.head.append(style);
}

function renderCluster(cluster) {
  return `
    <article class="cluster-card">
      <header>
        <div>
          <div class="cluster-name">${escapeHtml(cluster.label)}</div>
          <div class="rule-meta">${formatNumber(cluster.count)} memories</div>
        </div>
      </header>
      <p class="cluster-summary">${escapeHtml(cluster.summary)}</p>
      <div class="chip-row">
        ${(cluster.highlights || []).map((highlight) => `<span class="chip">${escapeHtml(highlight)}</span>`).join('')}
      </div>
      <div class="rules-list">
        ${(cluster.items || []).map((item) => `
          <div class="rule-row">
            <div>
              <div class="file-name">${escapeHtml(item.topic)}</div>
              <div class="rule-meta">${escapeHtml(item.memoryType)} · ${escapeHtml(item.scopeLabel)} · ${formatNumber(item.accessCount)} reads</div>
            </div>
            <div class="rule-meta">${escapeHtml(item.preview)}</div>
          </div>
        `).join('')}
      </div>
    </article>
  `;
}

function renderRules(rules) {
  if (!rules || rules.length === 0) {
    return '<div class="knowledge-empty-inline">No convention rules were found yet.</div>';
  }

  const MAX_VISIBLE_RULES = 8;

  const sorted = [...rules].sort((a, b) => {
    const order = { high: 0, medium: 1, low: 2 };
    return (order[a.priority] ?? 3) - (order[b.priority] ?? 3);
  });

  const visible = sorted.slice(0, MAX_VISIBLE_RULES);
  const remaining = sorted.length - visible.length;

  return `
    <div class="rules-list">
      ${visible.map((rule) => `
        <div class="rule-row">
          <div style="flex:1;min-width:0">
            <p class="rule-sentence">${escapeHtml(rule.sentence)}</p>
            <div class="rule-meta">${escapeHtml(rule.kind)} · ${escapeHtml(rule.filePath.split('/').pop() || rule.filePath)}</div>
          </div>
          <span class="priority-pill is-${escapeHtml(rule.priority)}">${escapeHtml(rule.priority)}</span>
        </div>
      `).join('')}
      ${remaining > 0 ? `<div class="rule-meta" style="text-align:center;padding:8px">${formatNumber(remaining)} more convention rules not shown</div>` : ''}
    </div>
  `;
}

function renderFiles(files) {
  if (!files || files.length === 0) {
    return '<div class="knowledge-empty-inline">No ranked files are available yet.</div>';
  }

  return `
    <div class="file-list">
      ${files.map((file) => `
        <article>
          <div class="file-row">
            <div>
              <div class="file-name">${escapeHtml(file.filePath)}</div>
              <div class="rule-meta">${escapeHtml(file.language)} · ${formatNumber(file.dependencyCount)} deps</div>
            </div>
            <div class="rule-meta">${formatPercent(file.graphRank, 0)}</div>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${file.barWidth}%"></div>
          </div>
        </article>
      `).join('')}
    </div>
  `;
}

function renderAllMemories(clusters) {
  const items = (clusters || []).flatMap((c) => c.items || []);
  if (items.length === 0) {
    return `
      <div class="knowledge-empty-inline" style="padding:24px;text-align:center">
        <p style="margin:0 0 8px;font-weight:700;font-size:1rem;color:var(--ink)">No memories yet</p>
        <p style="margin:0;color:var(--muted);line-height:1.6">
          Use the MCP tools (<code>memory.ingest_profile</code>, <code>memory.ingest_knowledge</code>, etc.)
          to add project knowledge. Memories will appear here grouped by topic.
        </p>
      </div>
    `;
  }

  return `
    <div class="rules-list">
      ${items.map((item) => `
        <div class="rule-row">
          <div style="flex:1;min-width:0">
            <div class="file-name">${escapeHtml(item.topic)}</div>
            <p class="cluster-summary" style="margin:4px 0 0">${escapeHtml(item.preview)}</p>
            <div class="rule-meta">${escapeHtml(item.memoryType)} · ${escapeHtml(item.scopeLabel)} · ${formatNumber(item.accessCount)} reads</div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderBriefing(briefing) {
  const project = briefing.project || {};
  const clusters = briefing.clusters || [];
  const hasClusters = clusters.length > 0;
  const hasMultipleClusters = clusters.length > 1;

  const memoriesContent = hasMultipleClusters
    ? `<div class="knowledge-clusters">${clusters.map(renderCluster).join('')}</div>`
    : renderAllMemories(clusters);

  return `
    <article class="knowledge-view">
      <header class="knowledge-header">
        <div>
          <p class="knowledge-kicker">Project Briefing</p>
          <h2 class="knowledge-title">${escapeHtml(project.projectId || 'Project')}</h2>
          <p class="knowledge-meta">
            Provider: ${escapeHtml(project.provider || 'n/a')} ·
            ${formatNumber(project.memoryCount)} memories ·
            ${formatNumber(project.graphNodeCount)} files ·
            ${formatNumber(project.conventionFileCount)} convention files ·
            ${formatNumber(project.archivedCount)} archived
          </p>
        </div>
        <div class="knowledge-meta" style="text-align:right">
          Updated ${escapeHtml(getShellApi().formatTimestamp(briefing.generatedAt))}
        </div>
      </header>

      <section class="knowledge-grid">
        <div class="knowledge-panel">
          <h3>What The System Remembers</h3>
          ${memoriesContent}
        </div>

        <div class="knowledge-panel">
          <section>
            <h3>Conventions</h3>
            ${renderRules(briefing.conventionRules || [])}
          </section>
        </div>
      </section>

      <section class="knowledge-grid" style="grid-template-columns:1fr">
        <div class="knowledge-panel">
          <h3>Key Files (Graph)</h3>
          <p class="rule-meta" style="margin:0">${formatNumber(project.graphNodeCount)} nodes · ${formatNumber(project.graphEdgeCount ?? 0)} edges — ranked by PageRank + dependency count</p>
          ${renderFiles(briefing.keyFiles || [])}
        </div>
      </section>
    </article>
  `;
}

export async function render(container, shellApi) {
  ensureStyles(container);
  shellApi.setStatus('Loading project briefing...');
  container.innerHTML = `
    <article class="knowledge-empty">
      <h2>Loading knowledge...</h2>
      <p>Building a project briefing from memory, graph state, and conventions.</p>
    </article>
  `;

  try {
    const briefing = await shellApi.fetchJson('/api/knowledge');
    if (!briefing || typeof briefing !== 'object') {
      throw new Error('Knowledge endpoint returned an empty response.');
    }

    if (briefing.empty) {
      renderEmptyState(
        container,
        'No project knowledge yet',
        'Ingest project, knowledge, and conversation memory first. Once the knowledge route is wired, the dashboard will show grouped summaries, convention rules, and key files here.'
      );
      shellApi.setStatus('No knowledge to display yet.');
      return;
    }

    container.innerHTML = renderBriefing(briefing);
    shellApi.setStatus(`Knowledge loaded for ${briefing.project?.projectId || 'project'}.`);
  } catch (error) {
    renderEmptyState(
      container,
      'Knowledge view unavailable',
      error instanceof Error
        ? error.message
        : 'The knowledge endpoint is not available yet. Once /api/knowledge is wired, this tab will show the project briefing.'
    );
    shellApi.setStatus(
      error instanceof Error ? error.message : 'Unable to load project briefing.',
      'error'
    );
  }
}
