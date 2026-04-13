(() => {
  const root = document.getElementById('app-root');
  const mode = document.body?.dataset?.mode || 'app';
  const storageKey = 'magnetforge-v15-preview-db';
  const state = {
    live: false,
    db: null,
    derived: null,
    message: '',
    busy: false
  };

  const formatters = {
    currency(value) {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(value || 0));
    },
    number(value) {
      return new Intl.NumberFormat('en-US').format(Number(value || 0));
    },
    ratio(value) {
      return `${Number(value || 0).toFixed(2)}x`;
    },
    percent(value, digits = 0) {
      return `${(Number(value || 0) * 100).toFixed(digits)}%`;
    },
    date(value) {
      if (!value) return '—';
      try {
        return new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
      } catch (error) {
        return String(value);
      }
    }
  };

  function sum(items, selector) {
    return items.reduce((total, item) => total + Number(selector(item) || 0), 0);
  }

  function average(items, selector) {
    if (!items.length) return 0;
    return sum(items, selector) / items.length;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function badgeClass(status) {
    const value = String(status || '').toLowerCase();
    if (['ok', 'active', 'verified', 'implemented', 'accepted', 'resolved', 'committed', 'ready'].includes(value)) return 'ok';
    if (['warn', 'warning', 'due', 'monitoring', 'queued', 'sent', 'negotiation', 'stub-ready'].includes(value)) return 'warn';
    if (['danger', 'high', 'open', 'rescue', 'critical'].includes(value)) return 'danger';
    return 'violet';
  }

  function getPreviewDb() {
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored) return JSON.parse(stored);
    } catch (error) {}
    return window.MF_PREVIEW_DB ? JSON.parse(JSON.stringify(window.MF_PREVIEW_DB)) : {};
  }

  function persistPreview() {
    if (state.live) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state.db));
    } catch (error) {}
  }

  function withDerived(db) {
    const clients = db.clients || [];
    const channelPerformance = db.channelPerformance || [];
    const connectors = db.connectors || [];
    const incidents = db.incidents || [];
    const policies = db.policies || [];
    const snapshots = db.snapshots || [];
    const anomalies = db.anomalies || [];
    const recommendations = db.recommendations || [];
    const healthChecks = db.healthChecks || [];
    const leads = db.leads || [];
    const locations = db.locations || [];
    const organizations = db.organizations || [];

    const totals = {
      spend: sum(channelPerformance, item => item.spend),
      bookedRevenue: sum(channelPerformance, item => item.bookedRevenue),
      collectedCash: sum(channelPerformance, item => item.collectedCash),
      leads: sum(channelPerformance, item => item.leads),
      locations: locations.length,
      brands: clients.length,
      avgBenchmark: average(clients, item => item.benchmarkScore),
      openIncidents: incidents.filter(item => item.status !== 'resolved').length,
      staleConnectors: connectors.filter(item => Number(item.freshnessHours || 0) > 12).length,
      duePolicies: policies.filter(item => item.status === 'due').length,
      openAnomalies: anomalies.filter(item => item.status !== 'resolved').length,
      activeRecommendations: recommendations.filter(item => !['dismissed', 'implemented'].includes(item.status)).length,
      backupAgeHours: snapshots.length ? Math.round((Date.now() - new Date(snapshots[0].createdAt).getTime()) / 36e5) : null,
      leadCount: leads.length
    };

    const clientRollups = clients.map(client => {
      const rows = channelPerformance.filter(item => item.clientId === client.id);
      const clientIncidents = incidents.filter(item => item.clientId === client.id && item.status !== 'resolved');
      const clientAnomalies = anomalies.filter(item => item.clientId === client.id && item.status !== 'resolved');
      const revenue = sum(rows, item => item.bookedRevenue);
      const cash = sum(rows, item => item.collectedCash);
      const spend = sum(rows, item => item.spend);
      const leadCount = sum(rows, item => item.leads);
      return {
        ...client,
        spend,
        revenue,
        cash,
        leadCount,
        roas: spend ? revenue / spend : 0,
        cpl: leadCount ? spend / leadCount : 0,
        incidents: clientIncidents.length,
        anomalies: clientAnomalies.length
      };
    }).sort((a, b) => b.revenue - a.revenue);

    const locationRollups = locations.map(location => {
      const rows = channelPerformance.filter(item => item.locationId === location.id);
      const client = clients.find(item => item.id === location.clientId);
      const spend = sum(rows, item => item.spend);
      const bookedRevenue = sum(rows, item => item.bookedRevenue);
      const collectedCash = sum(rows, item => item.collectedCash);
      const leadCount = sum(rows, item => item.leads);
      return {
        ...location,
        clientName: client?.name || 'Unknown',
        benchmarkScore: client?.benchmarkScore || 0,
        spend,
        bookedRevenue,
        collectedCash,
        leadCount,
        roas: spend ? bookedRevenue / spend : 0
      };
    }).sort((a, b) => b.bookedRevenue - a.bookedRevenue);

    const regionMap = new Map();
    locationRollups.forEach(location => {
      const current = regionMap.get(location.region) || { region: location.region, spend: 0, revenue: 0, cash: 0, leads: 0, locations: 0 };
      current.spend += location.spend;
      current.revenue += location.bookedRevenue;
      current.cash += location.collectedCash;
      current.leads += location.leadCount;
      current.locations += 1;
      regionMap.set(location.region, current);
    });

    const regionRollups = Array.from(regionMap.values()).sort((a, b) => b.revenue - a.revenue);
    const healthCounts = healthChecks.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    }, {});

    return {
      totals,
      organizations,
      clientRollups,
      locationRollups,
      regionRollups,
      healthCounts
    };
  }

  async function fetchBootstrap() {
    if (!window.location.protocol.startsWith('http')) throw new Error('Static preview');
    const response = await fetch('/api/bootstrap', { headers: { 'Accept': 'application/json' } });
    if (!response.ok) throw new Error('Bootstrap unavailable');
    return response.json();
  }

  async function init() {
    try {
      const payload = await fetchBootstrap();
      state.live = true;
      state.db = payload;
    } catch (error) {
      state.live = false;
      state.db = getPreviewDb();
    }
    state.derived = state.db.derived || withDerived(state.db);
    render();
  }

  function setMessage(message) {
    state.message = message;
  }

  async function post(url, body) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body || {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function pushAudit(type, summary, actor = 'Preview user') {
    state.db.auditEvents = state.db.auditEvents || [];
    state.db.auditEvents.unshift({
      id: `audit_preview_${Date.now()}`,
      at: new Date().toISOString(),
      actor,
      type,
      summary
    });
  }

  function refreshHealthMessages() {
    const staleCount = (state.db.connectors || []).filter(item => Number(item.freshnessHours || 0) > 12).length;
    const backupHours = state.db.snapshots?.length ? Math.round((Date.now() - new Date(state.db.snapshots[0].createdAt).getTime()) / 36e5) : 999;
    const duePolicies = (state.db.policies || []).filter(item => item.status === 'due').length;
    state.db.healthChecks = (state.db.healthChecks || []).map(item => {
      if (item.id === 'hc_sync') {
        return {
          ...item,
          status: staleCount ? 'warn' : 'ok',
          detail: staleCount ? `${staleCount} connector${staleCount === 1 ? '' : 's'} exceed 12h freshness policy.` : 'All connectors are within freshness policy.'
        };
      }
      if (item.id === 'hc_backup') {
        return {
          ...item,
          status: backupHours > 24 ? 'warn' : 'ok',
          detail: backupHours > 24 ? 'Most recent verified snapshot is older than 24h.' : 'Verified snapshot freshness is within target.'
        };
      }
      if (item.id === 'hc_security') {
        return {
          ...item,
          status: duePolicies ? 'warn' : 'ok',
          detail: duePolicies ? `${duePolicies} governance control${duePolicies === 1 ? '' : 's'} need review.` : 'Security baseline and governance reviews are current.'
        };
      }
      return item;
    });
  }

  function previewRunScan() {
    refreshHealthMessages();
    const staleConnectors = (state.db.connectors || []).filter(item => Number(item.freshnessHours || 0) > 12);
    if (staleConnectors.length && !(state.db.incidents || []).some(item => item.title === 'Connector freshness warning' && item.status !== 'resolved')) {
      state.db.incidents.unshift({
        id: `inc_preview_${Date.now()}`,
        clientId: staleConnectors[0].clientId,
        severity: 'medium',
        status: 'open',
        title: 'Connector freshness warning',
        scope: 'Enterprise',
        openedAt: new Date().toISOString(),
        owner: 'Rae Winters',
        impact: `${staleConnectors.length} connector${staleConnectors.length === 1 ? '' : 's'} are beyond policy freshness.`,
        runbook: 'Refresh stale connectors and rerun enterprise scan.'
      });
    }
    pushAudit('scan', 'Ran enterprise scan and refreshed health rollups.');
    setMessage('Enterprise scan completed.');
  }

  function previewCreateSnapshot() {
    const payload = JSON.stringify(state.db);
    let checksum = 0;
    for (let index = 0; index < payload.length; index += 1) checksum = (checksum + payload.charCodeAt(index) * (index + 1)) % 1000000007;
    state.db.snapshots.unshift({
      id: `snap_preview_${Date.now()}`,
      label: 'Manual enterprise snapshot',
      createdAt: new Date().toISOString(),
      type: 'manual',
      sizeKb: Math.max(64, Math.round(payload.length / 1024)),
      checksum: checksum.toString(16),
      status: 'verified'
    });
    pushAudit('backup', 'Created verified manual snapshot.');
    setMessage('Snapshot created.');
  }

  function previewToggleFreeze() {
    state.db.settings.changeFreeze = !state.db.settings.changeFreeze;
    const flag = (state.db.featureFlags || []).find(item => item.id === 'ff_change_freeze');
    if (flag) flag.enabled = state.db.settings.changeFreeze;
    pushAudit('policy', `${state.db.settings.changeFreeze ? 'Enabled' : 'Disabled'} enterprise change freeze.`);
    setMessage(state.db.settings.changeFreeze ? 'Change freeze enabled.' : 'Change freeze disabled.');
  }

  function previewResolveIncident() {
    const incident = (state.db.incidents || []).find(item => item.status !== 'resolved');
    if (!incident) {
      setMessage('No open incidents to resolve.');
      return;
    }
    incident.status = 'resolved';
    pushAudit('incident', `Resolved incident: ${incident.title}.`);
    setMessage(`Resolved "${incident.title}".`);
  }

  function previewAcknowledgePolicy() {
    const policy = (state.db.policies || []).find(item => item.status === 'due');
    if (!policy) {
      setMessage('No due policies to acknowledge.');
      return;
    }
    policy.status = 'active';
    policy.lastReviewed = new Date().toISOString().slice(0, 10);
    pushAudit('policy', `Reviewed policy: ${policy.name}.`);
    setMessage(`Reviewed "${policy.name}".`);
  }

  async function handleAction(action) {
    if (state.busy) return;
    state.busy = true;
    try {
      if (state.live) {
        let response;
        if (action === 'scan') response = await post('/api/enterprise/scan', {});
        if (action === 'snapshot') response = await post('/api/backup/create', { label: 'Manual enterprise snapshot', type: 'manual' });
        if (action === 'freeze') response = await post('/api/freeze/toggle', {});
        if (action === 'incident') {
          const incident = (state.db.incidents || []).find(item => item.status !== 'resolved');
          response = incident ? await post('/api/incident/action', { incidentId: incident.id, action: 'resolve' }) : { db: state.db, message: 'No open incidents.' };
        }
        if (action === 'policy') {
          const policy = (state.db.policies || []).find(item => item.status === 'due');
          response = policy ? await post('/api/policy/ack', { policyId: policy.id }) : { db: state.db, message: 'No due policies.' };
        }
        if (response?.db) {
          state.db = response.db;
          state.derived = state.db.derived || withDerived(state.db);
        }
        setMessage(response?.message || 'Action complete.');
      } else {
        if (action === 'scan') previewRunScan();
        if (action === 'snapshot') previewCreateSnapshot();
        if (action === 'freeze') previewToggleFreeze();
        if (action === 'incident') previewResolveIncident();
        if (action === 'policy') previewAcknowledgePolicy();
        refreshHealthMessages();
        state.derived = withDerived(state.db);
        persistPreview();
      }
    } catch (error) {
      setMessage(error.message || 'Action failed.');
    } finally {
      state.busy = false;
      state.derived = state.db.derived || withDerived(state.db);
      render();
    }
  }

  function renderMetricCard(value, label, sublabel) {
    return `
      <div class="metric-card">
        <strong>${escapeHtml(value)}</strong>
        <span>${escapeHtml(label)}</span>
        ${sublabel ? `<em>${escapeHtml(sublabel)}</em>` : ''}
      </div>
    `;
  }

  function bindButtons() {
    root.querySelectorAll('[data-action]').forEach(button => {
      button.addEventListener('click', () => handleAction(button.dataset.action));
    });
  }

  function renderApp() {
    const db = state.db;
    const derived = state.derived;
    const org = (db.organizations || [])[0];
    const enterprise = (db.enterpriseViews || [])[0];
    const firstOpenIncident = (db.incidents || []).find(item => item.status !== 'resolved');
    const firstDuePolicy = (db.policies || []).find(item => item.status === 'due');

    root.innerHTML = `
      <div class="container">
        <section class="hero">
          <div class="hero-card">
            <div class="eyebrow">${state.live ? '🟢 Live mode' : '🟡 Preview mode'} · ${escapeHtml(db.settings?.tagline || '')}</div>
            <h1>${escapeHtml(org?.name || 'Enterprise control center')}</h1>
            <p>${escapeHtml(enterprise?.summary || 'Final-level enterprise rollup with governance and hardening controls.')}</p>
            <div class="hero-actions">
              <button class="button" data-action="scan">Run enterprise scan</button>
              <button class="ghost-button" data-action="snapshot">Create snapshot</button>
              <button class="ghost-button" data-action="freeze">${db.settings?.changeFreeze ? 'Disable' : 'Enable'} change freeze</button>
            </div>
            <hr class="separator">
            <div class="row">
              <span class="badge ${badgeClass(db.settings?.changeFreeze ? 'warn' : 'ok')}">${db.settings?.changeFreeze ? 'Change freeze active' : 'Change freeze off'}</span>
              <span class="badge ${badgeClass(db.ssoConfig?.status)}">SSO ${escapeHtml(db.ssoConfig?.status || 'n/a')}</span>
              <span class="badge ${badgeClass(db.scimConfig?.status)}">SCIM ${escapeHtml(db.scimConfig?.status || 'n/a')}</span>
              <span class="badge ${badgeClass(derived.totals.openIncidents ? 'warn' : 'ok')}">${derived.totals.openIncidents} open incident${derived.totals.openIncidents === 1 ? '' : 's'}</span>
            </div>
            ${state.message ? `<div class="${state.message.toLowerCase().includes('fail') ? 'danger-note' : 'note'}" style="margin-top:16px">${escapeHtml(state.message)}</div>` : ''}
          </div>

          <div class="grid">
            <div class="card">
              <div class="card-header"><h3>Executive summary</h3><span class="badge violet">Final level</span></div>
              <ul class="list">
                ${(enterprise?.headlines || []).map(item => `<li>${escapeHtml(item)}</li>`).join('')}
              </ul>
            </div>
            <div class="card">
              <div class="card-header"><h3>Hot actions</h3><span class="badge ${badgeClass(firstOpenIncident ? 'warn' : 'ok')}">${firstOpenIncident ? 'Needs action' : 'Clear'}</span></div>
              <ul class="list">
                <li><strong>${escapeHtml(firstOpenIncident?.title || 'No open incidents')}</strong><div class="muted small">${escapeHtml(firstOpenIncident?.impact || 'Nothing urgent right now.')}</div></li>
                <li><strong>${escapeHtml(firstDuePolicy?.name || 'All policies current')}</strong><div class="muted small">${escapeHtml(firstDuePolicy?.rule || 'No governance actions pending.')}</div></li>
              </ul>
              <div class="form-actions">
                <button class="ghost-button" data-action="incident">Resolve next incident</button>
                <button class="ghost-button" data-action="policy">Acknowledge due policy</button>
              </div>
            </div>
          </div>
        </section>

        <section class="section">
          <h2>Enterprise network rollup</h2>
          <p class="section-copy">A final-level command view across brands, locations, paid channels, and hardening signals.</p>
          <div class="metric-grid">
            ${renderMetricCard(formatters.currency(derived.totals.spend), 'Managed spend', `${derived.totals.locations} locations`)}
            ${renderMetricCard(formatters.currency(derived.totals.bookedRevenue), 'Booked revenue', 'Across all channels')}
            ${renderMetricCard(formatters.currency(derived.totals.collectedCash), 'Collected cash', `${formatters.percent(derived.totals.collectedCash / Math.max(1, derived.totals.bookedRevenue), 0)} cash realization`)}
            ${renderMetricCard(String(Math.round(derived.totals.avgBenchmark)), 'Average benchmark score', `${derived.totals.brands} brands`)}
          </div>
        </section>

        <section class="section">
          <div class="grid cols-2">
            <div class="card">
              <div class="card-header"><h3>Brand rollups</h3><span class="badge ok">${derived.clientRollups.length} brands</span></div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Brand</th>
                      <th>Spend</th>
                      <th>Revenue</th>
                      <th>ROAS</th>
                      <th>Risk</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${derived.clientRollups.map(item => `
                      <tr>
                        <td>
                          <strong>${escapeHtml(item.name)}</strong>
                          <div class="muted small">Benchmark ${escapeHtml(String(item.benchmarkScore))} · ${escapeHtml(item.owner || '')}</div>
                        </td>
                        <td>${escapeHtml(formatters.currency(item.spend))}</td>
                        <td>${escapeHtml(formatters.currency(item.revenue))}</td>
                        <td>${escapeHtml(formatters.ratio(item.roas))}</td>
                        <td><span class="badge ${badgeClass(item.renewalRisk)}">${escapeHtml(item.renewalRisk)}</span></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card">
              <div class="card-header"><h3>Regional rollups</h3><span class="badge cyan">${derived.regionRollups.length} regions</span></div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Region</th>
                      <th>Locations</th>
                      <th>Spend</th>
                      <th>Revenue</th>
                      <th>Cash</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${derived.regionRollups.map(item => `
                      <tr>
                        <td><strong>${escapeHtml(item.region)}</strong></td>
                        <td>${escapeHtml(String(item.locations))}</td>
                        <td>${escapeHtml(formatters.currency(item.spend))}</td>
                        <td>${escapeHtml(formatters.currency(item.revenue))}</td>
                        <td>${escapeHtml(formatters.currency(item.cash))}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-2">
            <div class="card">
              <div class="card-header"><h3>Location leaderboard</h3><span class="badge violet">${derived.locationRollups.length} locations</span></div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Location</th>
                      <th>Brand</th>
                      <th>Revenue</th>
                      <th>Leads</th>
                      <th>ROAS</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${derived.locationRollups.map(item => `
                      <tr>
                        <td>
                          <strong>${escapeHtml(item.name)}</strong>
                          <div class="muted small">${escapeHtml(item.city)}, ${escapeHtml(item.state)}</div>
                        </td>
                        <td>${escapeHtml(item.clientName)}</td>
                        <td>${escapeHtml(formatters.currency(item.bookedRevenue))}</td>
                        <td>${escapeHtml(formatters.number(item.leadCount))}</td>
                        <td>${escapeHtml(formatters.ratio(item.roas))}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card">
              <div class="card-header"><h3>Governance + access</h3><span class="badge ${badgeClass((db.policies || []).some(item => item.status === 'due') ? 'warn' : 'ok')}">${(db.policies || []).filter(item => item.status === 'due').length} due</span></div>
              <div class="grid">
                <div>
                  <div class="kicker">Access matrix</div>
                  <ul class="list">
                    ${(db.accessMatrix || []).map(item => `<li><strong>${escapeHtml(item.role)}</strong><div class="muted small">${escapeHtml(item.scope)}</div></li>`).join('')}
                  </ul>
                </div>
                <div>
                  <div class="kicker">Policy controls</div>
                  <ul class="list">
                    ${(db.policies || []).map(item => `
                      <li>
                        <div class="row space-between">
                          <strong>${escapeHtml(item.name)}</strong>
                          <span class="badge ${badgeClass(item.status)}">${escapeHtml(item.status)}</span>
                        </div>
                        <div class="muted small">${escapeHtml(item.rule)}</div>
                        <div class="muted small">Owner: ${escapeHtml(item.owner)} · Last reviewed: ${escapeHtml(item.lastReviewed)}</div>
                      </li>`).join('')}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-3">
            <div class="card">
              <div class="card-header"><h3>Hardening status</h3><span class="badge ${badgeClass(derived.healthCounts.warn ? 'warn' : 'ok')}">${derived.healthCounts.warn || 0} warn</span></div>
              <ul class="list">
                ${(db.healthChecks || []).map(item => `
                  <li>
                    <div class="row space-between">
                      <strong>${escapeHtml(item.name)}</strong>
                      <span class="badge ${badgeClass(item.status)}">${escapeHtml(item.status)}</span>
                    </div>
                    <div class="muted small">${escapeHtml(item.detail)}</div>
                  </li>
                `).join('')}
              </ul>
            </div>

            <div class="card">
              <div class="card-header"><h3>Backups + incidents</h3><span class="badge ${badgeClass((db.incidents || []).some(item => item.status !== 'resolved') ? 'warn' : 'ok')}">${(db.incidents || []).filter(item => item.status !== 'resolved').length} active</span></div>
              <ul class="list">
                ${(db.snapshots || []).slice(0, 3).map(item => `
                  <li>
                    <strong>${escapeHtml(item.label)}</strong>
                    <div class="muted small">${escapeHtml(formatters.date(item.createdAt))} · ${escapeHtml(item.type)} · checksum ${escapeHtml(item.checksum)}</div>
                  </li>
                `).join('')}
              </ul>
              <hr class="separator">
              <ul class="list">
                ${(db.incidents || []).map(item => `
                  <li>
                    <div class="row space-between">
                      <strong>${escapeHtml(item.title)}</strong>
                      <span class="badge ${badgeClass(item.status)}">${escapeHtml(item.status)}</span>
                    </div>
                    <div class="muted small">${escapeHtml(item.impact)}</div>
                  </li>
                `).join('')}
              </ul>
            </div>

            <div class="card">
              <div class="card-header"><h3>Operator + commercial memory</h3><span class="badge violet">${(db.recommendations || []).length} recs</span></div>
              <ul class="list">
                ${(db.recommendations || []).map(item => `
                  <li>
                    <div class="row space-between">
                      <strong>${escapeHtml(item.title)}</strong>
                      <span class="badge ${badgeClass(item.status)}">${escapeHtml(item.status)}</span>
                    </div>
                    <div class="muted small">Confidence ${escapeHtml(formatters.percent(item.confidence, 0))} · ${escapeHtml(item.impact)}</div>
                  </li>
                `).join('')}
              </ul>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-2">
            <div class="card">
              <div class="card-header"><h3>SSO / SCIM readiness</h3><span class="badge ${badgeClass(db.ssoConfig?.status)}">${escapeHtml(db.ssoConfig?.status || 'n/a')}</span></div>
              <ul class="list">
                <li><strong>Provider</strong><div class="muted small">${escapeHtml(db.ssoConfig?.provider || '—')} · ${escapeHtml(db.ssoConfig?.domain || '—')}</div></li>
                <li><strong>Last validated</strong><div class="muted small">${escapeHtml(formatters.date(db.ssoConfig?.lastValidated))}</div></li>
                <li><strong>SCIM groups</strong><div class="muted small">${escapeHtml((db.scimConfig?.groupsMapped || []).join(', '))}</div></li>
              </ul>
            </div>

            <div class="card">
              <div class="card-header"><h3>Audit timeline</h3><span class="badge cyan">${(db.auditEvents || []).length} events</span></div>
              <div class="timeline">
                ${(db.auditEvents || []).slice(0, 6).map(item => `
                  <div class="timeline-item">
                    <strong>${escapeHtml(item.summary)}</strong>
                    <div class="muted small">${escapeHtml(item.actor)} · ${escapeHtml(item.type)} · ${escapeHtml(formatters.date(item.at))}</div>
                  </div>
                `).join('')}
              </div>
            </div>
          </div>
        </section>

        <footer class="footer">
          <div class="row space-between">
            <span>Mode: ${state.live ? 'live API' : 'local preview'} · Level ${escapeHtml(String(db.settings?.level || 15))}</span>
            <span>Enterprise share: <a class="code" href="${state.live ? '/ec/enterprise-aurelia-demo' : 'sample-enterprise.html'}">${state.live ? '/ec/enterprise-aurelia-demo' : 'sample-enterprise.html'}</a></span>
          </div>
        </footer>
      </div>
    `;
    bindButtons();
  }

  function renderEnterpriseShare() {
    const db = state.db;
    const derived = state.derived;
    const org = (db.organizations || [])[0];
    const view = (db.enterpriseViews || [])[0];
    root.innerHTML = `
      <div class="container">
        <section class="share-hero">
          <div class="hero-card">
            <div class="eyebrow">🏢 Enterprise share preview · ${state.live ? 'live' : 'static'}</div>
            <h1 class="share-title">${escapeHtml(view?.title || 'Enterprise control center')}</h1>
            <p>${escapeHtml(view?.summary || '')}</p>
            <div class="row">
              <span class="badge violet">${escapeHtml(org?.plan || 'Enterprise')}</span>
              <span class="badge ${badgeClass(derived.totals.openIncidents ? 'warn' : 'ok')}">${derived.totals.openIncidents} active incident${derived.totals.openIncidents === 1 ? '' : 's'}</span>
              <span class="badge ${badgeClass(derived.totals.staleConnectors ? 'warn' : 'ok')}">${derived.totals.staleConnectors} stale connector${derived.totals.staleConnectors === 1 ? '' : 's'}</span>
            </div>
          </div>
          <div class="grid">
            <div class="card">
              <div class="kicker">Network summary</div>
              <div class="stat-strip">
                <div class="stat-block"><strong>${escapeHtml(formatters.currency(derived.totals.bookedRevenue))}</strong><span class="muted">Booked revenue</span></div>
                <div class="stat-block"><strong>${escapeHtml(formatters.currency(derived.totals.collectedCash))}</strong><span class="muted">Collected cash</span></div>
                <div class="stat-block"><strong>${escapeHtml(String(Math.round(derived.totals.avgBenchmark)))}</strong><span class="muted">Avg benchmark</span></div>
                <div class="stat-block"><strong>${escapeHtml(String(derived.totals.locations))}</strong><span class="muted">Locations</span></div>
              </div>
            </div>
            <div class="card">
              <div class="kicker">Top headlines</div>
              <ul class="list">
                ${(view?.headlines || []).map(item => `<li>${escapeHtml(item)}</li>`).join('')}
              </ul>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-2">
            <div class="card">
              <div class="card-header"><h3>Brand performance</h3><span class="badge ok">${derived.clientRollups.length} brands</span></div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Brand</th><th>Revenue</th><th>Cash</th><th>ROAS</th><th>Risk</th></tr></thead>
                  <tbody>
                    ${derived.clientRollups.map(item => `
                      <tr>
                        <td><strong>${escapeHtml(item.name)}</strong><div class="muted small">Benchmark ${escapeHtml(String(item.benchmarkScore))}</div></td>
                        <td>${escapeHtml(formatters.currency(item.revenue))}</td>
                        <td>${escapeHtml(formatters.currency(item.cash))}</td>
                        <td>${escapeHtml(formatters.ratio(item.roas))}</td>
                        <td><span class="badge ${badgeClass(item.renewalRisk)}">${escapeHtml(item.renewalRisk)}</span></td>
                      </tr>`).join('')}
                  </tbody>
                </table>
              </div>
            </div>

            <div class="card">
              <div class="card-header"><h3>Governance snapshot</h3><span class="badge ${badgeClass((db.policies || []).some(item => item.status === 'due') ? 'warn' : 'ok')}">${(db.policies || []).filter(item => item.status === 'due').length} due</span></div>
              <ul class="list">
                ${(db.policies || []).slice(0, 4).map(item => `
                  <li>
                    <div class="row space-between">
                      <strong>${escapeHtml(item.name)}</strong>
                      <span class="badge ${badgeClass(item.status)}">${escapeHtml(item.status)}</span>
                    </div>
                    <div class="muted small">${escapeHtml(item.rule)}</div>
                  </li>
                `).join('')}
              </ul>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-3">
            <div class="card">
              <div class="card-header"><h3>Health</h3><span class="badge ${badgeClass(derived.healthCounts.warn ? 'warn' : 'ok')}">${derived.healthCounts.warn || 0} warn</span></div>
              <ul class="list">
                ${(db.healthChecks || []).map(item => `<li><strong>${escapeHtml(item.name)}</strong><div class="muted small">${escapeHtml(item.detail)}</div></li>`).join('')}
              </ul>
            </div>

            <div class="card">
              <div class="card-header"><h3>Incidents</h3><span class="badge ${badgeClass((db.incidents || []).some(item => item.status !== 'resolved') ? 'warn' : 'ok')}">${(db.incidents || []).filter(item => item.status !== 'resolved').length} active</span></div>
              <ul class="list">
                ${(db.incidents || []).map(item => `<li><strong>${escapeHtml(item.title)}</strong><div class="muted small">${escapeHtml(item.impact)}</div></li>`).join('')}
              </ul>
            </div>

            <div class="card">
              <div class="card-header"><h3>Audit</h3><span class="badge cyan">${(db.auditEvents || []).length} events</span></div>
              <ul class="list">
                ${(db.auditEvents || []).slice(0, 4).map(item => `<li><strong>${escapeHtml(item.summary)}</strong><div class="muted small">${escapeHtml(formatters.date(item.at))}</div></li>`).join('')}
              </ul>
            </div>
          </div>
        </section>

        <footer class="footer">
          <div class="row space-between">
            <span>${escapeHtml(org?.name || 'Organization')}</span>
            <span>${state.live ? 'Served from live route' : 'Static preview file'}</span>
          </div>
        </footer>
      </div>
    `;
  }

  function render() {
    if (!root) return;
    if (mode === 'enterprise-share') {
      renderEnterpriseShare();
      return;
    }
    renderApp();
  }

  init();
})();