const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DEFAULT_DATA_DIR = path.join(ROOT, 'data');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : DEFAULT_DATA_DIR;
const SEED_DB_FILE = path.join(DEFAULT_DATA_DIR, 'db.json');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
const PORT = Number(process.env.PORT || 8080);
const APP_BASE_URL = process.env.APP_BASE_URL || `http://localhost:${PORT}`;
const NODE_ENV = process.env.NODE_ENV || 'development';
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX || 120);
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

const rateLimit = new Map();

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    if (fs.existsSync(SEED_DB_FILE)) {
      fs.copyFileSync(SEED_DB_FILE, DB_FILE);
    } else {
      const timestamp = new Date().toISOString();
      fs.writeFileSync(DB_FILE, JSON.stringify({ version: 1, createdAt: timestamp, updatedAt: timestamp }, null, 2));
    }
  }
}
ensureDirs();

let sharedStyles = '';
try {
  sharedStyles = fs.readFileSync(path.join(PUBLIC_DIR, 'styles.css'), 'utf8');
} catch (error) {
  sharedStyles = 'body{font-family:system-ui,sans-serif;background:#0b1020;color:#fff;padding:20px}';
}

function nowIso() {
  return new Date().toISOString();
}

function uniqueId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function hashText(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readDb() {
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function writeDb(db) {
  db.updatedAt = nowIso();
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  return db;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatCurrency(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(value || 0));
}

function formatNumber(value) {
  return new Intl.NumberFormat('en-US').format(Number(value || 0));
}

function formatRatio(value) {
  return `${Number(value || 0).toFixed(2)}x`;
}

function formatPercent(value, digits = 0) {
  return `${(Number(value || 0) * 100).toFixed(digits)}%`;
}

function formatDate(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  } catch (error) {
    return String(value);
  }
}

function badgeClass(status) {
  const value = String(status || '').toLowerCase();
  if (['ok', 'active', 'verified', 'implemented', 'accepted', 'resolved', 'committed', 'ready'].includes(value)) return 'ok';
  if (['warn', 'warning', 'due', 'monitoring', 'queued', 'sent', 'negotiation', 'stub-ready'].includes(value)) return 'warn';
  if (['danger', 'high', 'open', 'rescue', 'critical'].includes(value)) return 'danger';
  return 'violet';
}

function sum(items, selector) {
  return items.reduce((total, item) => total + Number(selector(item) || 0), 0);
}

function average(items, selector) {
  return items.length ? sum(items, selector) / items.length : 0;
}

function withDerived(db) {
  const data = clone(db);
  const clients = data.clients || [];
  const channelPerformance = data.channelPerformance || [];
  const connectors = data.connectors || [];
  const incidents = data.incidents || [];
  const policies = data.policies || [];
  const snapshots = data.snapshots || [];
  const anomalies = data.anomalies || [];
  const recommendations = data.recommendations || [];
  const healthChecks = data.healthChecks || [];
  const leads = data.leads || [];
  const locations = data.locations || [];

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

  const locationRollups = (data.locations || []).map(location => {
    const rows = channelPerformance.filter(item => item.locationId === location.id);
    const client = clients.find(item => item.id === location.clientId);
    const spend = sum(rows, item => item.spend);
    const bookedRevenue = sum(rows, item => item.bookedRevenue);
    const collectedCash = sum(rows, item => item.collectedCash);
    const leadCount = sum(rows, item => item.leads);
    return {
      ...location,
      clientName: client ? client.name : 'Unknown',
      benchmarkScore: client ? client.benchmarkScore : 0,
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

  data.derived = {
    totals,
    clientRollups,
    locationRollups,
    regionRollups,
    healthCounts
  };
  return data;
}

function envSummary() {
  const checks = [
    { key: 'APP_BASE_URL', required: true, present: Boolean(process.env.APP_BASE_URL), note: 'Used for absolute share links in production.' },
    { key: 'SESSION_SECRET', required: true, present: Boolean(process.env.SESSION_SECRET), note: 'Needed for signed sessions in production.' },
    { key: 'SUPABASE_URL', required: false, present: Boolean(process.env.SUPABASE_URL), note: 'Cloud auth and storage wiring.' },
    { key: 'SUPABASE_SERVICE_ROLE_KEY', required: false, present: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY), note: 'Server-side data operations.' },
    { key: 'STRIPE_SECRET_KEY', required: false, present: Boolean(process.env.STRIPE_SECRET_KEY), note: 'Billing automation.' },
    { key: 'OPENAI_API_KEY', required: false, present: Boolean(process.env.OPENAI_API_KEY), note: 'Structured AI generation.' },
    { key: 'OKTA_ISSUER', required: false, present: Boolean(process.env.OKTA_ISSUER), note: 'Enterprise SSO readiness.' },
    { key: 'SCIM_BEARER_TOKEN', required: false, present: Boolean(process.env.SCIM_BEARER_TOKEN), note: 'SCIM provisioning.' }
  ];
  return checks.map(item => ({
    ...item,
    status: item.present ? 'ok' : (item.required ? 'warn' : 'warning')
  }));
}

function refreshHealth(db) {
  const staleCount = (db.connectors || []).filter(item => Number(item.freshnessHours || 0) > 12).length;
  const backupHours = db.snapshots && db.snapshots.length ? Math.round((Date.now() - new Date(db.snapshots[0].createdAt).getTime()) / 36e5) : 999;
  const duePolicies = (db.policies || []).filter(item => item.status === 'due').length;
  db.healthChecks = (db.healthChecks || []).map(item => {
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
  return db;
}

function pushAudit(db, type, summary, actor = 'System') {
  db.auditEvents = db.auditEvents || [];
  db.auditEvents.unshift({
    id: uniqueId('audit'),
    at: nowIso(),
    actor,
    type,
    summary
  });
}

function writeSnapshotFile(db, snapshot) {
  const payload = JSON.stringify(db, null, 2);
  const filePath = path.join(SNAPSHOT_DIR, `${snapshot.id}.json`);
  fs.writeFileSync(filePath, payload);
}

function createSnapshot(db, label = 'Manual enterprise snapshot', type = 'manual') {
  const payload = JSON.stringify(db);
  const snapshot = {
    id: uniqueId('snap'),
    label,
    createdAt: nowIso(),
    type,
    sizeKb: Math.max(64, Math.round(payload.length / 1024)),
    checksum: hashText(payload),
    status: 'verified'
  };
  db.snapshots = db.snapshots || [];
  db.snapshots.unshift(snapshot);
  pushAudit(db, 'backup', `Created ${type} snapshot: ${label}.`, 'System');
  writeSnapshotFile(db, snapshot);
  refreshHealth(db);
  return snapshot;
}

function runEnterpriseScan(db) {
  refreshHealth(db);
  const staleConnectors = (db.connectors || []).filter(item => Number(item.freshnessHours || 0) > 12);
  if (staleConnectors.length && !(db.incidents || []).some(item => item.title === 'Connector freshness warning' && item.status !== 'resolved')) {
    db.incidents.unshift({
      id: uniqueId('inc'),
      clientId: staleConnectors[0].clientId,
      severity: 'medium',
      status: 'open',
      title: 'Connector freshness warning',
      scope: 'Enterprise',
      openedAt: nowIso(),
      owner: 'Rae Winters',
      impact: `${staleConnectors.length} connector${staleConnectors.length === 1 ? '' : 's'} are beyond policy freshness.`,
      runbook: 'Refresh stale connectors and rerun enterprise scan.'
    });
  }
  pushAudit(db, 'scan', 'Ran enterprise scan and refreshed health rollups.', 'System');
}

function toggleChangeFreeze(db) {
  db.settings.changeFreeze = !db.settings.changeFreeze;
  const flag = (db.featureFlags || []).find(item => item.id === 'ff_change_freeze');
  if (flag) flag.enabled = db.settings.changeFreeze;
  pushAudit(db, 'policy', `${db.settings.changeFreeze ? 'Enabled' : 'Disabled'} enterprise change freeze.`, 'System');
  return db.settings.changeFreeze;
}

function applyIncidentAction(db, incidentId, action) {
  const incident = (db.incidents || []).find(item => item.id === incidentId);
  if (!incident) throw new Error('Incident not found.');
  if (action === 'resolve') incident.status = 'resolved';
  else incident.status = 'monitoring';
  pushAudit(db, 'incident', `${action === 'resolve' ? 'Resolved' : 'Acknowledged'} incident: ${incident.title}.`, 'System');
  refreshHealth(db);
  return incident;
}

function acknowledgePolicy(db, policyId) {
  const policy = (db.policies || []).find(item => item.id === policyId);
  if (!policy) throw new Error('Policy not found.');
  policy.status = 'active';
  policy.lastReviewed = nowIso().slice(0, 10);
  pushAudit(db, 'policy', `Reviewed policy: ${policy.name}.`, 'System');
  refreshHealth(db);
  return policy;
}

function refreshConnectors(db, clientId = '') {
  const targets = (db.connectors || []).filter(item => !clientId || item.clientId === clientId);
  targets.forEach(item => {
    item.freshnessHours = Math.max(1, Number(item.freshnessHours || 0) - 10);
    item.status = item.freshnessHours > 12 ? 'warn' : 'ok';
  });
  pushAudit(db, 'sync', `Refreshed ${targets.length} connector${targets.length === 1 ? '' : 's'}.`, 'System');
  refreshHealth(db);
  return targets.length;
}

function runOperator(db) {
  const reviveRecommendation = (db.recommendations || []).find(item => item.clientId === 'client_revive');
  if (reviveRecommendation && reviveRecommendation.status === 'approved') {
    reviveRecommendation.status = 'implemented';
  }
  pushAudit(db, 'operator', 'Ran operator update and refreshed recommendation state.', 'System');
  return db.recommendations || [];
}

function applyRecommendationAction(db, recommendationId, action) {
  const recommendation = (db.recommendations || []).find(item => item.id === recommendationId);
  if (!recommendation) throw new Error('Recommendation not found.');
  recommendation.status = action === 'dismiss' ? 'dismissed' : (action === 'implement' ? 'implemented' : 'approved');
  pushAudit(db, 'operator', `${action} recommendation: ${recommendation.title}.`, 'System');
  return recommendation;
}

function applyPortalAction(db, body) {
  const proposal = (db.proposals || []).find(item => item.id === body.proposalId || item.token === body.proposalToken);
  if (!proposal) throw new Error('Proposal not found.');
  const action = String(body.action || 'accept');
  if (action === 'accept') proposal.status = 'accepted';
  if (action === 'changes') proposal.status = 'changes-requested';
  const renewal = (db.renewalPipeline || []).find(item => item.id === proposal.renewalId);
  if (renewal) renewal.stage = action === 'accept' ? 'Committed' : 'Revision Requested';
  pushAudit(db, 'portal', `${action === 'accept' ? 'Accepted' : 'Requested changes to'} proposal: ${proposal.title}.`, 'Client portal');
  return proposal;
}

function resolvePageFromBody(db, body) {
  if (!body) return null;
  if (body.pageId) return (db.pages || []).find(item => item.id === body.pageId) || null;
  if (body.slug) return (db.pages || []).find(item => item.slug === body.slug) || null;
  return null;
}

function createLead(db, body) {
  const page = resolvePageFromBody(db, body);
  if (!page) throw new Error('Page not found.');
  const lead = {
    id: uniqueId('lead'),
    pageId: page.id,
    clientId: page.clientId,
    name: String(body.name || 'Unknown visitor').trim(),
    email: String(body.email || '').trim(),
    phone: String(body.phone || '').trim(),
    source: String(body.source || 'landing-page').trim(),
    message: String(body.message || '').trim(),
    createdAt: nowIso()
  };
  db.leads = db.leads || [];
  db.leads.unshift(lead);
  pushAudit(db, 'lead', `Captured lead on ${page.title}: ${lead.name || lead.email || 'New visitor'}.`, 'System');
  return lead;
}

function findClient(db, clientId) {
  return (db.clients || []).find(item => item.id === clientId) || null;
}

function findLocation(db, locationId) {
  return (db.locations || []).find(item => item.id === locationId) || null;
}

function findPageByHost(db, host) {
  const domain = (db.domains || []).find(item => String(item.hostname || '').toLowerCase() === host.toLowerCase());
  if (!domain) return null;
  return (db.pages || []).find(item => item.id === domain.pageId) || null;
}

function plainTextResponse(res, statusCode, body, requestId) {
  send(res, statusCode, 'text/plain; charset=utf-8', body, requestId);
}

function sendJson(res, statusCode, body, requestId) {
  send(res, statusCode, 'application/json; charset=utf-8', JSON.stringify(body), requestId);
}

function sendHtml(res, statusCode, body, requestId) {
  send(res, statusCode, 'text/html; charset=utf-8', body, requestId);
}

function send(res, statusCode, contentType, body, requestId) {
  const headers = {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'X-Request-Id': requestId,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self' 'unsafe-inline' data:; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self';"
  };
  res.writeHead(statusCode, headers);
  res.end(body);
}

function tooManyRequests(ip) {
  const now = Date.now();
  const current = rateLimit.get(ip) || { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
  if (now > current.resetAt) {
    current.count = 0;
    current.resetAt = now + RATE_LIMIT_WINDOW_MS;
  }
  current.count += 1;
  rateLimit.set(ip, current);
  return current.count > RATE_LIMIT_MAX;
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 250_000) {
        reject(new Error('Payload too large.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

function csv(rows) {
  return rows.map(row => row.map(cell => {
    const value = String(cell ?? '');
    if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
    return value;
  }).join(',')).join('\n');
}

function safeStaticPath(inputPath) {
  const normalized = path.normalize(inputPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolved = path.join(PUBLIC_DIR, normalized);
  if (!resolved.startsWith(PUBLIC_DIR)) return null;
  return resolved;
}

function serveStatic(res, pathname, requestId) {
  const filePath = safeStaticPath(pathname === '/' ? '/index.html' : pathname);
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendHtml(res, 404, simplePage('Not found', 'That file could not be found.'), requestId);
    return;
  }
  const ext = path.extname(filePath);
  const body = fs.readFileSync(filePath);
  send(res, 200, MIME_TYPES[ext] || 'application/octet-stream', body, requestId);
}

function shell(title, description, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<style>${sharedStyles}</style>
</head>
<body>
${body}
</body>
</html>`;
}

function simplePage(title, message) {
  return shell(title, message, `
    <main class="page">
      <div class="container section">
        <div class="card">
          <h1>${escapeHtml(title)}</h1>
          <p class="muted">${escapeHtml(message)}</p>
        </div>
      </div>
    </main>
  `);
}

function topbarLinks(extra = '') {
  return `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand-lockup">
          <div class="brand-mark">MF</div>
          <div class="brand-copy">
            <strong>MagnetForge</strong>
            <span>Level 15 · Enterprise Control</span>
          </div>
        </div>
        <nav class="nav-links">
          <a class="pill" href="${APP_BASE_URL}/app.html">🧭 Workspace</a>
          <a class="pill" href="${APP_BASE_URL}/ec/enterprise-aurelia-demo">🏢 Enterprise share</a>
          ${extra}
        </nav>
      </div>
    </header>
  `;
}

function buildPublicPageHtml(db, page, client, location) {
  return shell(page.title, page.subhead, `
    ${topbarLinks(`<a class="pill" href="${APP_BASE_URL}/cp/portal-glow-client-demo">🤝 Client portal</a>`)}
    <main class="page">
      <div class="container">
        <section class="hero">
          <div class="hero-card">
            <div class="eyebrow">${escapeHtml(client ? client.name : 'Brand')} · ${escapeHtml(location ? `${location.city}, ${location.state}` : 'Hosted page')}</div>
            <h1>${escapeHtml(page.headline)}</h1>
            <p>${escapeHtml(page.subhead)}</p>
            <div class="hero-actions">
              <a class="button" href="${escapeHtml(page.bookingUrl)}">${escapeHtml(page.ctaLabel || 'Book now')}</a>
              <span class="badge ${badgeClass(page.theme)}">${escapeHtml(page.offer)}</span>
            </div>
          </div>
          <div class="card">
            <div class="card-header"><h3>Capture a lead</h3><span class="badge violet">Hosted</span></div>
            <form id="lead-form" class="grid">
              <input class="input" name="name" placeholder="Full name" required>
              <input class="input" name="email" type="email" placeholder="Email" required>
              <input class="input" name="phone" placeholder="Phone">
              <textarea class="input" name="message" placeholder="What are you interested in?"></textarea>
              <button class="button" type="submit">Submit lead</button>
              <div id="lead-message" class="muted small"></div>
            </form>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-3">
            <div class="card"><div class="card-header"><h3>Offer</h3><span class="badge ok">CTA</span></div><p>${escapeHtml(page.offer)}</p></div>
            <div class="card"><div class="card-header"><h3>Governed by</h3><span class="badge cyan">Enterprise</span></div><p class="muted">This page is served under the Level 15 enterprise control plane with audit logging and backup coverage.</p></div>
            <div class="card"><div class="card-header"><h3>Custom domain</h3><span class="badge violet">Live</span></div><p class="muted">${escapeHtml(((db.domains || []).find(item => item.pageId === page.id) || {}).hostname || 'No custom host')}</p></div>
          </div>
        </section>
      </div>
    </main>
    <script>
      const form = document.getElementById('lead-form');
      const message = document.getElementById('lead-message');
      form?.addEventListener('submit', async (event) => {
        event.preventDefault();
        message.textContent = 'Submitting...';
        const payload = {
          pageId: ${JSON.stringify(page.id)},
          name: form.name.value,
          email: form.email.value,
          phone: form.phone.value,
          message: form.message.value,
          source: 'landing-page'
        };
        const response = await fetch('/api/public/lead', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await response.json().catch(() => ({}));
        message.textContent = response.ok ? 'Lead captured successfully.' : (data.error || 'Submission failed.');
        if (response.ok) form.reset();
      });
    </script>
  `);
}

function buildReportHtml(item, client) {
  const kpiCards = (item.kpis || []).map(kpi => `
    <div class="metric-card">
      <strong>${kpi.format === 'currency' ? formatCurrency(kpi.value) : (kpi.format === 'ratio' ? formatRatio(kpi.value) : formatNumber(kpi.value))}</strong>
      <span>${escapeHtml(kpi.label)}</span>
      <em>${kpi.delta >= 0 ? '+' : ''}${formatPercent(kpi.delta, 0)} vs prior</em>
    </div>
  `).join('');
  return shell(item.title, item.summary, `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <div class="hero-card">
          <div class="eyebrow">${escapeHtml(client ? client.name : 'Client')} · Report</div>
          <h1>${escapeHtml(item.title)}</h1>
          <p>${escapeHtml(item.summary)}</p>
          <div class="row"><span class="badge violet">${escapeHtml(item.period)}</span></div>
        </div>
        <section class="section">
          <div class="metric-grid">${kpiCards}</div>
        </section>
      </div>
    </main>
  `);
}

function buildQbrHtml(item, client) {
  return shell(item.title, item.headline, `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <div class="hero-card">
          <div class="eyebrow">${escapeHtml(client ? client.name : 'Client')} · QBR</div>
          <h1>${escapeHtml(item.title)}</h1>
          <p>${escapeHtml(item.headline)}</p>
        </div>
        <section class="section">
          <div class="grid">
            ${(item.slides || []).map(slide => `<div class="card"><p>${escapeHtml(slide)}</p></div>`).join('')}
          </div>
        </section>
      </div>
    </main>
  `);
}

function buildActionPlanHtml(item, client) {
  return shell(item.title, item.summary, `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <div class="hero-card">
          <div class="eyebrow">${escapeHtml(client ? client.name : 'Client')} · Action plan</div>
          <h1>${escapeHtml(item.title)}</h1>
          <p>${escapeHtml(item.summary)}</p>
        </div>
        <section class="section">
          <ul class="list">
            ${(item.priorities || []).map(priority => `<li>${escapeHtml(priority)}</li>`).join('')}
          </ul>
        </section>
      </div>
    </main>
  `);
}

function buildProposalHtml(item, client) {
  return shell(item.title, item.packageName, `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <div class="hero-card">
          <div class="eyebrow">${escapeHtml(client ? client.name : 'Client')} · Proposal</div>
          <h1>${escapeHtml(item.title)}</h1>
          <p>${escapeHtml(item.packageName)} · ${formatCurrency(item.monthly)}/mo + ${formatCurrency(item.setup)} setup · ${escapeHtml(item.term)}</p>
          <div class="row"><span class="badge ${badgeClass(item.status)}">${escapeHtml(item.status)}</span></div>
        </div>
        <section class="section">
          <ul class="list">${(item.bullets || []).map(point => `<li>${escapeHtml(point)}</li>`).join('')}</ul>
        </section>
      </div>
    </main>
  `);
}

function buildPortalHtml(db, portal, client) {
  const proposals = (db.proposals || []).filter(item => (portal.proposalIds || []).includes(item.id));
  const sharedArtifacts = portal.sharedArtifacts || [];
  const artifactLinks = [];
  sharedArtifacts.forEach(id => {
    const report = (db.reports || []).find(item => item.id === id);
    if (report) artifactLinks.push(`<a class="pill" href="${APP_BASE_URL}/r/${report.token}">📊 ${escapeHtml(report.title)}</a>`);
    const qbr = (db.qbrDecks || []).find(item => item.id === id);
    if (qbr) artifactLinks.push(`<a class="pill" href="${APP_BASE_URL}/q/${qbr.token}">🧾 ${escapeHtml(qbr.title)}</a>`);
    const plan = (db.actionPlans || []).find(item => item.id === id);
    if (plan) artifactLinks.push(`<a class="pill" href="${APP_BASE_URL}/a/${plan.token}">🗺️ ${escapeHtml(plan.title)}</a>`);
  });

  return shell(portal.title, 'Client portal', `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <div class="hero-card">
          <div class="eyebrow">${escapeHtml(client ? client.name : 'Client')} · Client portal</div>
          <h1>${escapeHtml(portal.title)}</h1>
          <p>Messages: ${formatNumber(portal.messageCount || 0)} · Last viewed: ${escapeHtml(formatDate(portal.lastViewedAt))}</p>
          <div class="row">${artifactLinks.join('')}</div>
        </div>
        <section class="section">
          <div class="grid cols-2">
            ${proposals.map(item => `
              <div class="card">
                <div class="card-header"><h3>${escapeHtml(item.title)}</h3><span class="badge ${badgeClass(item.status)}">${escapeHtml(item.status)}</span></div>
                <p class="muted">${escapeHtml(item.packageName)} · ${formatCurrency(item.monthly)}/mo</p>
                <div class="form-actions">
                  <button class="button" data-proposal="${escapeHtml(item.id)}" data-action="accept">Accept proposal</button>
                  <button class="ghost-button" data-proposal="${escapeHtml(item.id)}" data-action="changes">Request changes</button>
                </div>
                <div class="small muted" id="proposal-message-${escapeHtml(item.id)}"></div>
              </div>
            `).join('')}
          </div>
        </section>
      </div>
    </main>
    <script>
      document.querySelectorAll('[data-proposal]').forEach(button => {
        button.addEventListener('click', async () => {
          const proposalId = button.getAttribute('data-proposal');
          const action = button.getAttribute('data-action');
          const message = document.getElementById('proposal-message-' + proposalId);
          message.textContent = 'Saving...';
          const response = await fetch('/api/client/proposal-action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ proposalId, action })
          });
          const data = await response.json().catch(() => ({}));
          message.textContent = response.ok ? ('Saved. Proposal is now ' + (data.proposal ? data.proposal.status : action) + '.') : (data.error || 'Action failed.');
        });
      });
    </script>
  `);
}

function buildReconciliationHtml(item, client) {
  return shell(item.title, item.summary, `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <div class="hero-card">
          <div class="eyebrow">${escapeHtml(client ? client.name : 'Client')} · Reconciliation</div>
          <h1>${escapeHtml(item.title)}</h1>
          <p>${escapeHtml(item.summary)}</p>
          <div class="row"><span class="badge ${badgeClass(item.variance > 0.1 ? 'warn' : 'ok')}">Variance ${formatPercent(item.variance, 0)}</span></div>
        </div>
        <section class="section">
          <ul class="list">${(item.highlights || []).map(point => `<li>${escapeHtml(point)}</li>`).join('')}</ul>
        </section>
      </div>
    </main>
  `);
}

function buildOperatorHtml(db, item, client) {
  const anomalies = (db.anomalies || []).filter(entry => entry.clientId === item.clientId);
  const recommendations = (db.recommendations || []).filter(entry => entry.clientId === item.clientId);
  return shell(item.title, item.summary, `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <div class="hero-card">
          <div class="eyebrow">${escapeHtml(client ? client.name : 'Client')} · Operator</div>
          <h1>${escapeHtml(item.title)}</h1>
          <p>${escapeHtml(item.summary)}</p>
        </div>
        <section class="section">
          <div class="grid cols-2">
            <div class="card">
              <div class="card-header"><h3>Top moves</h3><span class="badge violet">Operator</span></div>
              <ul class="list">${(item.topMoves || []).map(move => `<li>${escapeHtml(move)}</li>`).join('')}</ul>
            </div>
            <div class="card">
              <div class="card-header"><h3>Recommendations</h3><span class="badge cyan">${recommendations.length}</span></div>
              <ul class="list">${recommendations.map(rec => `<li><strong>${escapeHtml(rec.title)}</strong><div class="muted small">${escapeHtml(rec.status)} · ${escapeHtml(rec.impact)}</div></li>`).join('')}</ul>
            </div>
          </div>
          <div class="section">
            <div class="card">
              <div class="card-header"><h3>Anomalies</h3><span class="badge ${badgeClass(anomalies.some(entry => entry.severity === 'high') ? 'high' : 'ok')}">${anomalies.length}</span></div>
              <ul class="list">${anomalies.map(entry => `<li><strong>${escapeHtml(entry.title)}</strong><div class="muted small">${escapeHtml(entry.summary)}</div></li>`).join('')}</ul>
            </div>
          </div>
        </section>
      </div>
    </main>
  `);
}

function buildEnterpriseHtml(db, enterpriseView) {
  const hydrated = withDerived(db);
  const org = (hydrated.organizations || []).find(item => item.id === enterpriseView.orgId) || hydrated.organizations[0];
  const clientRows = hydrated.derived.clientRollups || [];
  return shell(enterpriseView.title, enterpriseView.summary, `
    ${topbarLinks()}
    <main class="page">
      <div class="container">
        <section class="share-hero">
          <div class="hero-card">
            <div class="eyebrow">${escapeHtml(org ? org.name : 'Organization')} · Enterprise share</div>
            <h1 class="share-title">${escapeHtml(enterpriseView.title)}</h1>
            <p>${escapeHtml(enterpriseView.summary)}</p>
            <div class="row">
              <span class="badge violet">${escapeHtml(org ? org.plan : 'Enterprise')}</span>
              <span class="badge ${badgeClass(hydrated.derived.totals.openIncidents ? 'warn' : 'ok')}">${hydrated.derived.totals.openIncidents} active incident${hydrated.derived.totals.openIncidents === 1 ? '' : 's'}</span>
              <span class="badge ${badgeClass(hydrated.derived.totals.staleConnectors ? 'warn' : 'ok')}">${hydrated.derived.totals.staleConnectors} stale connector${hydrated.derived.totals.staleConnectors === 1 ? '' : 's'}</span>
            </div>
          </div>
          <div class="grid">
            <div class="card">
              <div class="kicker">Network summary</div>
              <div class="stat-strip">
                <div class="stat-block"><strong>${formatCurrency(hydrated.derived.totals.bookedRevenue)}</strong><span class="muted">Booked revenue</span></div>
                <div class="stat-block"><strong>${formatCurrency(hydrated.derived.totals.collectedCash)}</strong><span class="muted">Collected cash</span></div>
                <div class="stat-block"><strong>${Math.round(hydrated.derived.totals.avgBenchmark)}</strong><span class="muted">Avg benchmark</span></div>
                <div class="stat-block"><strong>${hydrated.derived.totals.locations}</strong><span class="muted">Locations</span></div>
              </div>
            </div>
            <div class="card">
              <div class="kicker">Top headlines</div>
              <ul class="list">${(enterpriseView.headlines || []).map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-2">
            <div class="card">
              <div class="card-header"><h3>Brand performance</h3><span class="badge ok">${clientRows.length} brands</span></div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Brand</th><th>Revenue</th><th>Cash</th><th>ROAS</th><th>Risk</th></tr></thead>
                  <tbody>
                    ${clientRows.map(item => `
                      <tr>
                        <td><strong>${escapeHtml(item.name)}</strong><div class="muted small">Benchmark ${escapeHtml(String(item.benchmarkScore))}</div></td>
                        <td>${formatCurrency(item.revenue)}</td>
                        <td>${formatCurrency(item.cash)}</td>
                        <td>${formatRatio(item.roas)}</td>
                        <td><span class="badge ${badgeClass(item.renewalRisk)}">${escapeHtml(item.renewalRisk)}</span></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
            <div class="card">
              <div class="card-header"><h3>Health + governance</h3><span class="badge ${badgeClass(hydrated.derived.healthCounts.warn ? 'warn' : 'ok')}">${hydrated.derived.healthCounts.warn || 0} warn</span></div>
              <ul class="list">
                ${(hydrated.healthChecks || []).map(item => `<li><strong>${escapeHtml(item.name)}</strong><div class="muted small">${escapeHtml(item.detail)}</div></li>`).join('')}
              </ul>
            </div>
          </div>
        </section>

        <section class="section">
          <div class="grid cols-3">
            <div class="card">
              <div class="card-header"><h3>Policies</h3><span class="badge ${badgeClass((hydrated.policies || []).some(item => item.status === 'due') ? 'warn' : 'ok')}">${(hydrated.policies || []).filter(item => item.status === 'due').length} due</span></div>
              <ul class="list">${(hydrated.policies || []).map(item => `<li><strong>${escapeHtml(item.name)}</strong><div class="muted small">${escapeHtml(item.rule)}</div></li>`).join('')}</ul>
            </div>
            <div class="card">
              <div class="card-header"><h3>Incidents</h3><span class="badge ${badgeClass((hydrated.incidents || []).some(item => item.status !== 'resolved') ? 'warn' : 'ok')}">${(hydrated.incidents || []).filter(item => item.status !== 'resolved').length} active</span></div>
              <ul class="list">${(hydrated.incidents || []).map(item => `<li><strong>${escapeHtml(item.title)}</strong><div class="muted small">${escapeHtml(item.impact)}</div></li>`).join('')}</ul>
            </div>
            <div class="card">
              <div class="card-header"><h3>Audit</h3><span class="badge cyan">${(hydrated.auditEvents || []).length} events</span></div>
              <ul class="list">${(hydrated.auditEvents || []).slice(0, 5).map(item => `<li><strong>${escapeHtml(item.summary)}</strong><div class="muted small">${escapeHtml(formatDate(item.at))}</div></li>`).join('')}</ul>
            </div>
          </div>
        </section>
      </div>
    </main>
  `);
}

function healthPayload(db) {
  const hydrated = withDerived(refreshHealth(clone(db)));
  return {
    ok: !(hydrated.derived.healthCounts.warn > 0),
    mode: NODE_ENV,
    uptimeSeconds: Math.round(process.uptime()),
    rateLimit: { windowMs: RATE_LIMIT_WINDOW_MS, max: RATE_LIMIT_MAX },
    env: envSummary(),
    derived: hydrated.derived,
    snapshots: hydrated.snapshots ? hydrated.snapshots.length : 0,
    incidents: (hydrated.incidents || []).filter(item => item.status !== 'resolved').length
  };
}

function hostWithoutPort(req) {
  return String(req.headers.host || '').split(':')[0].toLowerCase();
}

function requestIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'local';
}

function logAndPersist(db, requestId) {
  writeDb(db);
  return withDerived(db);
}

const server = http.createServer(async (req, res) => {
  const requestId = uniqueId('req');
  const requestUrl = new URL(req.url, APP_BASE_URL);
  const pathname = requestUrl.pathname;
  const method = req.method || 'GET';
  const host = hostWithoutPort(req);

  try {
    if ((pathname.startsWith('/api/') || pathname === '/health') && tooManyRequests(requestIp(req))) {
      sendJson(res, 429, { error: 'Too many requests.', requestId }, requestId);
      return;
    }

    let db = readDb();

    if (pathname === '/.well-known/magnetforge-challenge') {
      const domain = (db.domains || []).find(item => item.hostname.toLowerCase() === host);
      plainTextResponse(res, 200, domain ? domain.verificationToken : 'no-domain-match', requestId);
      return;
    }

    if ((pathname === '/' || pathname === '/index.html') && host && host !== 'localhost' && host !== '127.0.0.1') {
      const page = findPageByHost(db, host);
      if (page) {
        sendHtml(res, 200, buildPublicPageHtml(db, page, findClient(db, page.clientId), findLocation(db, page.locationId)), requestId);
        return;
      }
    }

    if (method === 'GET' && pathname === '/health') {
      sendHtml(res, 200, shell('Health', 'Service health', `
        ${topbarLinks()}
        <main class="page">
          <div class="container section">
            <div class="card">
              <h1>Health</h1>
              <pre class="code" style="display:block;white-space:pre-wrap;padding:16px;border-radius:14px">${escapeHtml(JSON.stringify(healthPayload(db), null, 2))}</pre>
            </div>
          </div>
        </main>
      `), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/bootstrap') {
      sendJson(res, 200, withDerived(refreshHealth(db)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, healthPayload(db), requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/enterprise/scan') {
      runEnterpriseScan(db);
      sendJson(res, 200, { ok: true, message: 'Enterprise scan completed.', db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/backup/create') {
      const body = await parseJsonBody(req);
      createSnapshot(db, String(body.label || 'Manual enterprise snapshot'), String(body.type || 'manual'));
      sendJson(res, 200, { ok: true, message: 'Snapshot created.', db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/freeze/toggle') {
      const enabled = toggleChangeFreeze(db);
      sendJson(res, 200, { ok: true, message: enabled ? 'Change freeze enabled.' : 'Change freeze disabled.', db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/incident/action') {
      const body = await parseJsonBody(req);
      const incident = applyIncidentAction(db, String(body.incidentId || ''), String(body.action || 'acknowledge'));
      sendJson(res, 200, { ok: true, incident, message: `Incident ${incident.status}.`, db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/policy/ack') {
      const body = await parseJsonBody(req);
      const policy = acknowledgePolicy(db, String(body.policyId || ''));
      sendJson(res, 200, { ok: true, policy, message: `Reviewed policy: ${policy.name}.`, db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/sync/run') {
      const body = await parseJsonBody(req);
      const count = refreshConnectors(db, String(body.clientId || ''));
      sendJson(res, 200, { ok: true, count, message: `Refreshed ${count} connector${count === 1 ? '' : 's'}.`, db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/operator/run') {
      runOperator(db);
      sendJson(res, 200, { ok: true, message: 'Operator updated.', db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/recommendation-action') {
      const body = await parseJsonBody(req);
      const recommendation = applyRecommendationAction(db, String(body.recommendationId || ''), String(body.action || 'approve'));
      sendJson(res, 200, { ok: true, recommendation, message: `Recommendation ${recommendation.status}.`, db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/client/proposal-action') {
      const body = await parseJsonBody(req);
      const proposal = applyPortalAction(db, body);
      sendJson(res, 200, { ok: true, proposal, message: `Proposal ${proposal.status}.`, db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'POST' && pathname === '/api/public/lead') {
      const body = await parseJsonBody(req);
      const lead = createLead(db, body);
      sendJson(res, 200, { ok: true, lead, message: 'Lead captured.', db: logAndPersist(db, requestId) }, requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/leads.csv') {
      const pageId = requestUrl.searchParams.get('pageId') || ((db.pages || [])[0] || {}).id;
      const leads = (db.leads || []).filter(item => item.pageId === pageId);
      const rows = [['id', 'name', 'email', 'phone', 'source', 'createdAt', 'message']];
      leads.forEach(lead => rows.push([lead.id, lead.name, lead.email, lead.phone, lead.source, lead.createdAt, lead.message]));
      send(res, 200, 'text/csv; charset=utf-8', csv(rows), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/page.html') {
      const pageId = requestUrl.searchParams.get('pageId') || ((db.pages || [])[0] || {}).id;
      const page = (db.pages || []).find(item => item.id === pageId);
      if (!page) throw new Error('Page not found.');
      sendHtml(res, 200, buildPublicPageHtml(db, page, findClient(db, page.clientId), findLocation(db, page.locationId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/report.html') {
      const id = requestUrl.searchParams.get('reportId') || ((db.reports || [])[0] || {}).id;
      const item = (db.reports || []).find(entry => entry.id === id);
      if (!item) throw new Error('Report not found.');
      sendHtml(res, 200, buildReportHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/qbr.html') {
      const id = requestUrl.searchParams.get('deckId') || ((db.qbrDecks || [])[0] || {}).id;
      const item = (db.qbrDecks || []).find(entry => entry.id === id);
      if (!item) throw new Error('QBR not found.');
      sendHtml(res, 200, buildQbrHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/action-plan.html') {
      const id = requestUrl.searchParams.get('planId') || ((db.actionPlans || [])[0] || {}).id;
      const item = (db.actionPlans || []).find(entry => entry.id === id);
      if (!item) throw new Error('Action plan not found.');
      sendHtml(res, 200, buildActionPlanHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/proposal.html') {
      const id = requestUrl.searchParams.get('proposalId') || ((db.proposals || [])[0] || {}).id;
      const item = (db.proposals || []).find(entry => entry.id === id);
      if (!item) throw new Error('Proposal not found.');
      sendHtml(res, 200, buildProposalHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/client-portal.html') {
      const id = requestUrl.searchParams.get('portalId') || ((db.clientPortals || [])[0] || {}).id;
      const item = (db.clientPortals || []).find(entry => entry.id === id);
      if (!item) throw new Error('Portal not found.');
      sendHtml(res, 200, buildPortalHtml(db, item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/reconciliation.html') {
      const id = requestUrl.searchParams.get('reconciliationId') || ((db.reconciliations || [])[0] || {}).id;
      const item = (db.reconciliations || []).find(entry => entry.id === id);
      if (!item) throw new Error('Reconciliation not found.');
      sendHtml(res, 200, buildReconciliationHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/operator.html') {
      const id = requestUrl.searchParams.get('viewId') || ((db.operatorViews || [])[0] || {}).id;
      const item = (db.operatorViews || []).find(entry => entry.id === id);
      if (!item) throw new Error('Operator view not found.');
      sendHtml(res, 200, buildOperatorHtml(db, item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname === '/api/export/enterprise.html') {
      const id = requestUrl.searchParams.get('viewId') || ((db.enterpriseViews || [])[0] || {}).id;
      const item = (db.enterpriseViews || []).find(entry => entry.id === id);
      if (!item) throw new Error('Enterprise view not found.');
      sendHtml(res, 200, buildEnterpriseHtml(db, item), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/p/')) {
      const slug = pathname.slice(3);
      const page = (db.pages || []).find(item => item.slug === slug);
      if (!page) {
        sendHtml(res, 404, simplePage('Hosted page not found', 'That published page could not be found.'), requestId);
        return;
      }
      sendHtml(res, 200, buildPublicPageHtml(db, page, findClient(db, page.clientId), findLocation(db, page.locationId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/r/')) {
      const token = pathname.slice(3);
      const item = (db.reports || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('Report not found', 'That report share could not be found.'), requestId);
      sendHtml(res, 200, buildReportHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/q/')) {
      const token = pathname.slice(3);
      const item = (db.qbrDecks || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('QBR not found', 'That QBR share could not be found.'), requestId);
      sendHtml(res, 200, buildQbrHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/a/')) {
      const token = pathname.slice(3);
      const item = (db.actionPlans || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('Action plan not found', 'That action plan share could not be found.'), requestId);
      sendHtml(res, 200, buildActionPlanHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/pr/')) {
      const token = pathname.slice(4);
      const item = (db.proposals || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('Proposal not found', 'That proposal share could not be found.'), requestId);
      sendHtml(res, 200, buildProposalHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/cp/')) {
      const token = pathname.slice(4);
      const item = (db.clientPortals || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('Portal not found', 'That client portal share could not be found.'), requestId);
      item.lastViewedAt = nowIso();
      writeDb(db);
      sendHtml(res, 200, buildPortalHtml(db, item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/rc/')) {
      const token = pathname.slice(4);
      const item = (db.reconciliations || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('Finance memo not found', 'That reconciliation share could not be found.'), requestId);
      sendHtml(res, 200, buildReconciliationHtml(item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/op/')) {
      const token = pathname.slice(4);
      const item = (db.operatorViews || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('Operator view not found', 'That operator share could not be found.'), requestId);
      sendHtml(res, 200, buildOperatorHtml(db, item, findClient(db, item.clientId)), requestId);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/ec/')) {
      const token = pathname.slice(4);
      const item = (db.enterpriseViews || []).find(entry => entry.token === token);
      if (!item) return sendHtml(res, 404, simplePage('Enterprise view not found', 'That enterprise share could not be found.'), requestId);
      sendHtml(res, 200, buildEnterpriseHtml(db, item), requestId);
      return;
    }

    serveStatic(res, pathname, requestId);
  } catch (error) {
    console.error(error);
    sendHtml(res, 500, simplePage('Server error', error.message || 'Unknown server error.'), requestId);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`MagnetForge Level 15 listening on ${APP_BASE_URL}`);
  console.log(`Data directory: ${DATA_DIR}`);
});