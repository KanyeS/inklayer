// Inklayer load test (k6). Four kinds of traffic run side by side, so each shows its own limits:
//   reads  - opening pages and docs: comment lists, a comment, the doc tree, doc search, /api/me. Some of the page
//            loads are of one busy page covered in drawings (every drawing's points come back in its comment list).
//   writes - posting comments and replies (SQLite has one writer: this is where SQLITE_BUSY shows up)
//   live   - extension tabs holding the presence WebSocket open and moving the cursor (memory per connection)
//   docs   - people typing in docs through the docs hub: an edit saved every 250 ms while typing, snapshots in the
//            pauses, carets relayed. Usually the heaviest writer, and several people share each doc.
//   media  - screenshots and recordings: uploading them with a comment, playing recordings the way a video player
//            asks (Range: bytes=0-, then seeks), and making issues that carry them to a tracker (a fake GitLab).
//            Large bodies: this is where memory runs out first. MEDIA=off leaves it out.
//   sites  - hosted prototype sites: people opening one the way a browser does (the warning and accepting it on a first
//            visit, then the page and all its files at once; on repeat visits content-named files come from the browser's
//            cache and the rest are revalidated), and people uploading new versions as large zips (unpacked, checked and
//            stored by the server). SITES=off leaves it out.
//   diagrams - an AI assistant editing docs with mermaid diagrams over MCP (edit_doc): the server checks every new
//            diagram with mermaid's parser in its embedded V8 engine (about 110 MB while loaded). Each diagram is new
//            text, so its cache never answers; some are broken (the answer must name exactly those) and some are large.
//            DIAGRAMS=off leaves it out.
//
// PROFILE picks the shape (see docs/load-testing.md):
//   ci       - fixed, modest load for ~2 minutes with pass/fail thresholds. Catches regressions on every push.
//   capacity - steps the load up until it breaks; report.py turns the per-step numbers into a capacity figure.
//   soak     - holds one rate for a long time: CPU credits running out, memory growth, WAL growth.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { WebSocket } from 'k6/websockets';
import { Counter, Trend } from 'k6/metrics';
import { randomBytes, sha256 } from 'k6/crypto';
import encoding from 'k6/encoding';

const BASE_URL = (__ENV.BASE_URL || 'https://inklayer.internal').replace(/\/$/, '');
const PROFILE = __ENV.PROFILE || 'ci';
const OIDC_METADATA = __ENV.OIDC_METADATA || 'http://oidc:8080/loadtest/.well-known/openid-configuration';
const SEED_COMMENTS = int('SEED_COMMENTS', 400);
const SEED_DOCS = int('SEED_DOCS', 40);
const PAGES = 25;
// One page marked up heavily: BUSY_DRAWINGS freehand drawings of DRAWING_KB each (a few seconds of scribbling is
// 5-30 KB). Its comment list carries all of them, so it's the heaviest read; BUSY_PAGE_SHARE of reads load it.
const BUSY_DRAWINGS = int('BUSY_DRAWINGS', 60);
const DRAWING_KB = int('DRAWING_KB', 20);
const BUSY_PAGE_SHARE = parseFloat(__ENV.BUSY_PAGE_SHARE || '0.1');
const BUSY_PAGE = 'https://shop.loadtest.example/checkout/review';
// Editors share this many docs, so several people are in each one (edits relayed to the others, snapshots racing).
const EDITED_DOCS = int('EDITED_DOCS', 5);
const MEDIA = (__ENV.MEDIA || 'on') !== 'off';
const MB = 1024 * 1024;
// A recording is at most 40 MB; a minute or so of a tab is about 20 MB.
const VIDEO_BYTES = int('VIDEO_MB', 20) * MB;
const FULLPAGE_BYTES = int('FULLPAGE_MB', 4) * MB;
const SCREENSHOT_BYTES = int('SCREENSHOT_KB', 300) * 1024;
const SEED_MEDIA_COMMENTS = int('SEED_MEDIA_COMMENTS', 4);
const FAKE_GITLAB = __ENV.FAKE_GITLAB || 'https://gitlab.internal';
const SITES = (__ENV.SITES || 'on') !== 'off';
// A large prototype upload: a build with big media files in it. The server takes at most 100 MB zipped.
const SITE_UPLOAD_BYTES = int('SITE_UPLOAD_MB', 40) * MB;
// Of site visits, this share are repeat visits (warning accepted, files cached).
const SITE_REPEAT_SHARE = parseFloat(__ENV.SITE_REPEAT_SHARE || '0.7');
const DIAGRAMS = (__ENV.DIAGRAMS || 'on') !== 'off';
// Each edit replaces a doc's text with this many diagrams, of which these shares are broken and large.
const DIAGRAMS_PER_EDIT = int('DIAGRAMS_PER_EDIT', 3);
const BROKEN_DIAGRAM_SHARE = parseFloat(__ENV.BROKEN_DIAGRAM_SHARE || '0.2');
const BIG_DIAGRAM_SHARE = parseFloat(__ENV.BIG_DIAGRAM_SHARE || '0.1');
const BIG_DIAGRAM_NODES = int('BIG_DIAGRAM_NODES', 300);
const DIAGRAM_DOCS = 5;

const liveErrors = new Counter('live_errors');
const liveMessages = new Counter('live_messages');
// Time from sending an edit (or snapshot) to the server confirming it was stored.
const docSave = new Trend('doc_save_duration', true);
const docSnapshot = new Trend('doc_snapshot_duration', true);
const docErrors = new Counter('doc_errors');
// Edits whose answer named the wrong diagrams as broken: a broken one missed (the check failed or was skipped) or a
// good one reported.
const diagramMisses = new Counter('diagram_misses');

function int(name, fallback) {
  const v = parseInt(__ENV[name] || '', 10);
  return Number.isFinite(v) ? v : fallback;
}

// ---------------------------------------------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------------------------------------------

function ciScenarios() {
  const duration = __ENV.DURATION || '2m';
  return {
    reads: { executor: 'constant-arrival-rate', exec: 'reads', rate: int('READ_RPS', 40), timeUnit: '1s', duration, preAllocatedVUs: 20, maxVUs: 200 },
    writes: { executor: 'constant-arrival-rate', exec: 'writes', rate: int('WRITE_RPS', 5), timeUnit: '1s', duration, preAllocatedVUs: 5, maxVUs: 50 },
    live: { executor: 'constant-vus', exec: 'live', vus: int('LIVE_CONNECTIONS', 40), duration },
    docs: { executor: 'constant-vus', exec: 'docEditor', vus: int('DOC_EDITORS', 5), duration },
    ...mediaScenarios({
      uploads: { executor: 'constant-arrival-rate', rate: int('UPLOADS_PER_MIN', 6), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 10 },
      plays: { executor: 'constant-vus', vus: int('PLAYERS', 4), duration },
      issues: { executor: 'constant-arrival-rate', rate: int('ISSUES_PER_MIN', 4), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 10 },
    }),
    ...siteScenarios({
      views: { executor: 'constant-arrival-rate', rate: int('SITE_VIEWS_PER_SEC', 5), timeUnit: '1s', duration, preAllocatedVUs: 10, maxVUs: 100 },
      uploads: { executor: 'constant-arrival-rate', rate: int('SITE_UPLOADS_PER_MIN', 2), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 10 },
    }),
    ...diagramScenarios({ executor: 'constant-arrival-rate', rate: int('DIAGRAM_EDITS_PER_MIN', 30), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 20 }),
  };
}

// The diagram scenario, unless DIAGRAMS=off. Rates are edits per minute; each edit checks DIAGRAMS_PER_EDIT diagrams.
function diagramScenarios(shape) {
  return DIAGRAMS ? { diagrams: { exec: 'diagramEdit', ...shape } } : {};
}

// The hosted-site scenarios, unless SITES=off. A view is a page and its files (about a dozen requests on a first visit).
function siteScenarios({ views, uploads }) {
  if (!SITES) return {};
  return {
    site_views: { exec: 'siteView', ...views },
    site_uploads: { exec: 'siteUpload', ...uploads },
  };
}

// The media scenarios, unless MEDIA=off. Uploads and issues are per minute: each one moves tens of megabytes.
function mediaScenarios({ uploads, plays, issues }) {
  if (!MEDIA) return {};
  return {
    media_uploads: { exec: 'mediaUpload', ...uploads },
    media_plays: { exec: 'mediaPlay', ...plays },
    media_issues: { exec: 'mediaIssue', ...issues },
  };
}

// Equal steps from a tenth of the maximum up to the maximum. Each step lasts STEP_SECONDS; report.py reads them back.
function capacityScenarios() {
  const steps = int('STEPS', 10);
  const stepSeconds = int('STEP_SECONDS', 60);
  const maxReads = int('MAX_READ_RPS', 400);
  const maxWrites = int('MAX_WRITE_RPS', 40);
  const maxLive = int('MAX_LIVE_CONNECTIONS', 400);
  const maxEditors = int('MAX_DOC_EDITORS', 40);
  const maxUploads = int('MAX_UPLOADS_PER_MIN', 30);
  const maxPlayers = int('MAX_PLAYERS', 30);
  const maxIssues = int('MAX_ISSUES_PER_MIN', 30);
  const maxSiteViews = int('MAX_SITE_VIEWS_PER_SEC', 50);
  const maxSiteUploads = int('MAX_SITE_UPLOADS_PER_MIN', 10);
  const maxDiagramEdits = int('MAX_DIAGRAM_EDITS_PER_MIN', 300);
  const stages = (max) => {
    const out = [];
    for (let i = 1; i <= steps; i++) {
      const target = Math.max(1, Math.round((max * i) / steps));
      out.push({ target, duration: '5s' }, { target, duration: `${stepSeconds - 5}s` });
    }
    return out;
  };
  return {
    reads: { executor: 'ramping-arrival-rate', exec: 'reads', startRate: 1, timeUnit: '1s', preAllocatedVUs: 50, maxVUs: 2000, stages: stages(maxReads) },
    writes: { executor: 'ramping-arrival-rate', exec: 'writes', startRate: 1, timeUnit: '1s', preAllocatedVUs: 10, maxVUs: 500, stages: stages(maxWrites) },
    live: { executor: 'ramping-vus', exec: 'live', startVUs: 0, stages: stages(maxLive) },
    docs: { executor: 'ramping-vus', exec: 'docEditor', startVUs: 0, stages: stages(maxEditors) },
    ...mediaScenarios({
      uploads: { executor: 'ramping-arrival-rate', startRate: 1, timeUnit: '1m', preAllocatedVUs: 2, maxVUs: 40, stages: stages(maxUploads) },
      plays: { executor: 'ramping-vus', startVUs: 0, stages: stages(maxPlayers) },
      issues: { executor: 'ramping-arrival-rate', startRate: 1, timeUnit: '1m', preAllocatedVUs: 2, maxVUs: 40, stages: stages(maxIssues) },
    }),
    ...siteScenarios({
      views: { executor: 'ramping-arrival-rate', startRate: 1, timeUnit: '1s', preAllocatedVUs: 20, maxVUs: 1000, stages: stages(maxSiteViews) },
      uploads: { executor: 'ramping-arrival-rate', startRate: 1, timeUnit: '1m', preAllocatedVUs: 2, maxVUs: 40, stages: stages(maxSiteUploads) },
    }),
    ...diagramScenarios({ executor: 'ramping-arrival-rate', startRate: 1, timeUnit: '1m', preAllocatedVUs: 2, maxVUs: 100, stages: stages(maxDiagramEdits) }),
  };
}

function soakScenarios() {
  const duration = __ENV.DURATION || '60m';
  return {
    reads: { executor: 'constant-arrival-rate', exec: 'reads', rate: int('READ_RPS', 100), timeUnit: '1s', duration, preAllocatedVUs: 50, maxVUs: 1000 },
    writes: { executor: 'constant-arrival-rate', exec: 'writes', rate: int('WRITE_RPS', 10), timeUnit: '1s', duration, preAllocatedVUs: 10, maxVUs: 200 },
    live: { executor: 'constant-vus', exec: 'live', vus: int('LIVE_CONNECTIONS', 100), duration },
    docs: { executor: 'constant-vus', exec: 'docEditor', vus: int('DOC_EDITORS', 10), duration },
    ...mediaScenarios({
      uploads: { executor: 'constant-arrival-rate', rate: int('UPLOADS_PER_MIN', 3), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 10 },
      plays: { executor: 'constant-vus', vus: int('PLAYERS', 3), duration },
      issues: { executor: 'constant-arrival-rate', rate: int('ISSUES_PER_MIN', 2), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 10 },
    }),
    ...siteScenarios({
      views: { executor: 'constant-arrival-rate', rate: int('SITE_VIEWS_PER_SEC', 3), timeUnit: '1s', duration, preAllocatedVUs: 10, maxVUs: 100 },
      uploads: { executor: 'constant-arrival-rate', rate: int('SITE_UPLOADS_PER_MIN', 1), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 10 },
    }),
    ...diagramScenarios({ executor: 'constant-arrival-rate', rate: int('DIAGRAM_EDITS_PER_MIN', 10), timeUnit: '1m', duration, preAllocatedVUs: 2, maxVUs: 20 }),
  };
}

const scenarios = { ci: ciScenarios, capacity: capacityScenarios, soak: soakScenarios }[PROFILE];
if (!scenarios) {
  throw new Error(`Unknown PROFILE '${PROFILE}' (ci, capacity or soak)`);
}

// CI fails the build on these. Capacity and soak runs record them but are judged by report.py.
const ciThresholds = {
  'http_req_failed{kind:read}': ['rate<0.01'],
  'http_req_failed{kind:write}': ['rate<0.01'],
  'http_req_duration{kind:read}': [`p(95)<${int('READ_P95_MS', 300)}`],
  'http_req_duration{kind:write}': [`p(95)<${int('WRITE_P95_MS', 600)}`],
  checks: ['rate>0.99'],
  live_errors: ['count<1'],
  doc_save_duration: [`p(95)<${int('DOC_SAVE_P95_MS', 600)}`],
  doc_errors: ['count<1'],
  ...(MEDIA ? {
    'http_req_failed{kind:media}': ['rate<0.01'],
    // Whole recordings and uploads of tens of megabytes: generous, it's the failures that matter.
    'http_req_duration{kind:media}': [`p(95)<${int('MEDIA_P95_MS', 10000)}`],
  } : {}),
  ...(SITES ? {
    'http_req_failed{kind:site}': ['rate<0.01'],
    'http_req_duration{kind:site}': [`p(95)<${int('SITE_P95_MS', 500)}`],
    'http_req_failed{kind:site_upload}': ['rate<0.01'],
    // Tens of megabytes unpacked, scanned and stored: generous, it's failures (running out of memory) that matter.
    'http_req_duration{kind:site_upload}': [`p(95)<${int('SITE_UPLOAD_P95_MS', 60000)}`],
  } : {}),
  ...(DIAGRAMS ? {
    'http_req_failed{kind:diagram}': ['rate<0.01'],
    // Saving the doc and checking its diagrams (the first check also loads mermaid into the engine).
    'http_req_duration{kind:diagram}': [`p(95)<${int('DIAGRAM_P95_MS', 1500)}`],
    diagram_misses: ['count<1'],
  } : {}),
};

export const options = {
  scenarios: scenarios(),
  thresholds: PROFILE === 'ci' ? ciThresholds : {
    'http_req_duration{kind:read}': ['p(95)<100000'],
    'http_req_duration{kind:write}': ['p(95)<100000'],
    doc_save_duration: ['p(95)<100000'],
    ...(MEDIA ? { 'http_req_duration{kind:media}': ['p(95)<1000000'] } : {}),
    ...(SITES ? { 'http_req_duration{kind:site}': ['p(95)<100000'], 'http_req_duration{kind:site_upload}': ['p(95)<1000000'] } : {}),
    ...(DIAGRAMS ? { 'http_req_duration{kind:diagram}': ['p(95)<100000'] } : {}),
  },
  setupTimeout: '5m',
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

// ---------------------------------------------------------------------------------------------------------------
// Setup: sign in once, create an organisation and project, and seed comments and docs to read.
// ---------------------------------------------------------------------------------------------------------------

function pageUrl(i) {
  return `https://shop.loadtest.example/products/${i}`;
}

// The presence hub identifies a page by 64 lowercase hex characters.
function pageKey(i) {
  return (i.toString(16).padStart(8, '0')).repeat(8);
}

function annotationBody(url, text) {
  return JSON.stringify({
    url,
    kind: 'Pin',
    body: text,
    anchor: { element: { path: ['main', 'h1'], tag: 'h1' } },
    geometry: { kind: 'Pin', point: { x: Math.random(), y: Math.random() } },
    viewportWidth: 1280,
  });
}

// The containers start in any order and the provider (a JVM) takes a while: wait for both to answer.
function waitUntilReady() {
  const deadline = Date.now() + 120000;
  for (;;) {
    const server = http.get(`${BASE_URL}/health/ready`, { tags: { kind: 'setup' }, responseCallback: http.expectedStatuses(200, 503) });
    const provider = http.get(OIDC_METADATA, { tags: { kind: 'setup' }, responseCallback: http.expectedStatuses(200) });
    if (server.status === 200 && provider.status === 200) return;
    if (Date.now() > deadline) fail(`Not ready after 2 minutes: server ${server.status}, sign-in provider ${provider.status}`);
    sleep(2);
  }
}

export function setup() {
  waitUntilReady();

  // Sign in through the stand-in OIDC provider: /auth/login -> provider -> /auth/callback -> session cookie.
  let login = http.get(`${BASE_URL}/auth/login?provider=loadtest&returnUrl=%2F`, { tags: { kind: 'setup' } });
  // The provider answers with a self-submitting form (response_mode=form_post); a browser's script posts it back.
  if (login.status === 200 && login.html('form').size() > 0) {
    login = login.submitForm({ formSelector: 'form', params: { tags: { kind: 'setup' } } });
  }
  const jar = http.cookieJar().cookiesForURL(BASE_URL);
  const cookie = Object.keys(jar).map((name) => `${name}=${jar[name][0]}`).join('; ');
  const headers = { Cookie: cookie, 'Content-Type': 'application/json', 'X-Inklayer-Csrf': '1' };

  const me = http.get(`${BASE_URL}/api/me`, { headers, tags: { kind: 'setup' } });
  if (me.status !== 200) {
    fail(`Sign-in failed: /auth/login ended at ${login.url} (${login.status}); /api/me answered ${me.status}`);
  }

  const post = (path, body) => {
    const res = http.post(`${BASE_URL}${path}`, JSON.stringify(body), { headers, tags: { kind: 'setup' } });
    if (res.status !== 201 && res.status !== 200) {
      fail(`POST ${path} answered ${res.status}: ${res.body}`);
    }
    return res.json();
  };

  const org = post('/api/orgs', { name: `Load test ${Date.now()}` });
  const project = post(`/api/orgs/${org.id}/projects`, { name: 'Shop' });

  const commentIds = [];
  const batchSize = 20;
  for (let start = 0; start < SEED_COMMENTS; start += batchSize) {
    const requests = [];
    for (let i = start; i < Math.min(start + batchSize, SEED_COMMENTS); i++) {
      requests.push(['POST', `${BASE_URL}/api/projects/${project.id}/live/annotations`,
        annotationBody(pageUrl(i % PAGES), `Seed comment ${i}: the button overlaps the price on narrow screens.`),
        { headers, tags: { kind: 'setup' } }]);
    }
    for (const res of http.batch(requests)) {
      if (res.status !== 201) fail(`Seeding a comment answered ${res.status}: ${res.body}`);
      commentIds.push(res.json().id);
    }
  }

  // The busy page: drawings stored as the extension stores them, [x, y, pressure] with 4 decimals (about 22 bytes a point).
  const points = [];
  for (let i = 0; i < Math.floor((DRAWING_KB * 1024) / 22); i++) {
    points.push([Math.round(Math.random() * 1e4) / 1e4, Math.round(Math.random() * 1e4) / 1e4, 0.5]);
  }
  for (let start = 0; start < BUSY_DRAWINGS; start += batchSize) {
    const requests = [];
    for (let i = start; i < Math.min(start + batchSize, BUSY_DRAWINGS); i++) {
      requests.push(['POST', `${BASE_URL}/api/projects/${project.id}/live/annotations`, JSON.stringify({
        url: BUSY_PAGE, kind: 'Ink', body: `Drawing ${i}: this whole section needs more spacing.`,
        anchor: { element: { path: ['main'], tag: 'main' } }, geometry: { kind: 'Ink', size: 4, points }, viewportWidth: 1280,
      }), { headers, tags: { kind: 'setup' } }]);
    }
    for (const res of http.batch(requests)) {
      if (res.status !== 201) fail(`Seeding a drawing answered ${res.status}: ${res.body}`);
    }
  }

  const docIds = [];
  for (let i = 0; i < SEED_DOCS; i++) {
    docIds.push(post(`/api/orgs/${org.id}/docs`, { folder: i % 2 ? 'Guides' : 'Specs', title: `Checkout spec ${i}` }).id);
  }

  let media = { trackerId: null, commentIds: [] };
  if (MEDIA) {
    const tracker = post(`/api/projects/${project.id}/issue-trackers`,
      { kind: 'gitlab', token: 'load-test', settings: { site: FAKE_GITLAB, projectKey: 'acme/shop' } });
    for (let i = 0; i < SEED_MEDIA_COMMENTS; i++) {
      media.commentIds.push(commentWithMedia({ cookie }, project.id, 'setup'));
    }
    media = { trackerId: tracker.id, commentIds: media.commentIds };
  }

  let sites = null;
  if (SITES) {
    // One site people visit (it never changes during the run), and one that takes the uploads.
    const viewed = post(`/api/orgs/${org.id}/docs`, { folder: 'Prototypes', title: 'Checkout prototype', kind: 'site' });
    const uploaded = post(`/api/orgs/${org.id}/docs`, { folder: 'Prototypes', title: 'Upload target', kind: 'site' });
    uploadSite({ cookie }, viewed.id, zip(viewBuild()), 'setup');
    const described = http.put(`${BASE_URL}/api/docs/${viewed.id}/site/description`,
      JSON.stringify({ description: 'The new checkout flow, for the design review.' }), { headers, tags: { kind: 'setup' } });
    if (described.status !== 200) fail(`Describing the site answered ${described.status}: ${described.body}`);
    sites = { viewedId: viewed.id, url: described.json().url, uploadId: uploaded.id };
  }

  let diagrams = null;
  if (DIAGRAMS) {
    // An AI assistant connected the way Claude connects: its own OAuth sign-in, then MCP with the token it gets.
    const token = mcpSignIn(cookie);
    const docIds = [];
    for (let i = 0; i < DIAGRAM_DOCS; i++) {
      const { result } = mcp(token, 'create_doc', { orgId: org.id, folder: 'Architecture', title: `Diagrams ${i}` }, 'setup', 'create_doc');
      if (!result || result.isError) fail(`create_doc over MCP failed: ${JSON.stringify(result)}`);
      docIds.push(JSON.parse(result.content[0].text).id);
    }
    diagrams = { token, docIds };
  }

  return { cookie, orgId: org.id, projectId: project.id, commentIds, docIds, media, sites, diagrams };
}

// ---------------------------------------------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------------------------------------------

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function headersFor(data) {
  return { Cookie: data.cookie, 'Content-Type': 'application/json', 'X-Inklayer-Csrf': '1' };
}

// Like a browser: what this VU was last given for a path, sent back so the server can answer 304 if nothing changed.
// REVALIDATE=off asks afresh every time.
const REVALIDATE = (__ENV.REVALIDATE || 'on') !== 'off';
const stamps = {};

function get(data, path, name) {
  const headers = headersFor(data);
  if (REVALIDATE && stamps[path]) headers['If-None-Match'] = stamps[path];
  const res = http.get(`${BASE_URL}${path}`, { headers, tags: { kind: 'read', name } });
  check(res, { [`${name}: 200 or 304`]: (r) => r.status === 200 || r.status === 304 });
  if (res.status === 200 && res.headers.Etag) stamps[path] = res.headers.Etag;
  return res;
}

// One request per iteration, weighted roughly like real use: comment lists dominate (every page load in the extension).
export function reads(data) {
  if (BUSY_DRAWINGS > 0 && Math.random() < BUSY_PAGE_SHARE) {
    get(data, `/api/live/annotations?url=${encodeURIComponent(BUSY_PAGE)}`, 'busy page comments');
    return;
  }
  const roll = Math.random();
  if (roll < 0.45) {
    get(data, `/api/live/annotations?url=${encodeURIComponent(pageUrl(Math.floor(Math.random() * PAGES)))}`, 'page comments');
  } else if (roll < 0.65) {
    get(data, `/api/annotations/${pick(data.commentIds)}`, 'comment');
  } else if (roll < 0.75) {
    get(data, '/api/me', 'me');
  } else if (roll < 0.85) {
    get(data, `/api/orgs/${data.orgId}/docs`, 'doc tree');
  } else if (roll < 0.93) {
    get(data, `/api/docs/${pick(data.docIds)}`, 'doc');
  } else {
    get(data, `/api/orgs/${data.orgId}/docs/search?q=checkout`, 'doc search');
  }
}

export function writes(data) {
  const params = { headers: headersFor(data) };
  if (Math.random() < 0.5) {
    const res = http.post(`${BASE_URL}/api/projects/${data.projectId}/live/annotations`,
      annotationBody(pageUrl(Math.floor(Math.random() * PAGES)), 'Load test comment'),
      { ...params, tags: { kind: 'write', name: 'new comment' } });
    check(res, { 'new comment: 201': (r) => r.status === 201 });
  } else {
    const res = http.post(`${BASE_URL}/api/annotations/${pick(data.commentIds)}/replies`,
      JSON.stringify({ body: 'Load test reply' }),
      { ...params, tags: { kind: 'write', name: 'reply' } });
    check(res, { 'reply: 201': (r) => r.status === 201 || r.status === 200 });
  }
}

// A tab with the extension open: holds the presence connection for LIVE_SECONDS, moving the cursor twice a second.
export function live(data) {
  const ticket = http.post(`${BASE_URL}/api/presence/ticket`, null, { headers: headersFor(data), tags: { kind: 'live', name: 'presence ticket' } });
  if (!check(ticket, { 'presence ticket: 200': (r) => r.status === 200 })) {
    liveErrors.add(1);
    sleep(2); // as the extension waits before trying again, rather than hammering a server that's down
    return;
  }

  const RS = '\x1e'; // SignalR JSON protocol record separator
  const page = pageKey(Math.floor(Math.random() * PAGES));
  const holdMs = int('LIVE_SECONDS', 30) * 1000;
  const url = `${BASE_URL.replace(/^http/, 'ws')}/api/presence/hub?access_token=${encodeURIComponent(ticket.json().ticket)}`;
  const ws = new WebSocket(url, null, { tags: { kind: 'live', name: 'presence hub' } });
  let handshakeDone = false;
  let closingOnPurpose = false;
  // The server may close the connection first (overloaded, or it dropped us): stop sending then.
  const send = (message) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(message) + RS);
  };
  let cursorTimer;
  let pingTimer;

  ws.onopen = () => send({ protocol: 'json', version: 1 });

  ws.onmessage = (e) => {
    for (const frame of String(e.data).split(RS).filter(Boolean)) {
      const msg = JSON.parse(frame);
      liveMessages.add(1);
      if (!handshakeDone) {
        handshakeDone = true;
        if (msg.error) {
          liveErrors.add(1);
          closingOnPurpose = true;
          ws.close();
          return;
        }
        send({ type: 1, invocationId: '1', target: 'Join', arguments: [page] });
        cursorTimer = setInterval(() => {
          send({ type: 1, target: 'Cursor', arguments: [page, { x: Math.random() * 1280, y: Math.random() * 4000 }] });
        }, 500);
        pingTimer = setInterval(() => send({ type: 6 }), 10000);
        setTimeout(() => {
          closingOnPurpose = true;
          ws.close();
        }, holdMs);
      } else if (msg.type === 3 && msg.error) {
        liveErrors.add(1); // a hub method failed
      } else if (msg.type === 7) {
        liveErrors.add(1); // the server closed the connection
      }
    }
  };

  ws.onerror = () => liveErrors.add(1);
  ws.onclose = () => {
    if (!closingOnPurpose) liveErrors.add(1); // dropped before the tab was done with it
    clearInterval(cursorTimer);
    clearInterval(pingTimer);
  };
}

// Someone typing in a doc, in the viewer. Like the editor (client/apps/viewer/src/docs/collab.ts): while typing, an edit
// goes out every 250 ms and carets about every 120 ms; after a pause the tab saves a snapshot (merged state + markdown,
// which the server indexes for search and history). Also answers the server's "compact" requests with a snapshot.
// The server never reads the Yjs bytes, so random bytes of a realistic size exercise the same storage path.
export function docEditor(data) {
  const ticket = http.post(`${BASE_URL}/api/presence/ticket`, null, { headers: headersFor(data), tags: { kind: 'live', name: 'presence ticket' } });
  if (!check(ticket, { 'docs ticket: 200': (r) => r.status === 200 })) {
    docErrors.add(1);
    sleep(2);
    return;
  }

  const RS = '\x1e';
  const docId = data.docIds[Math.floor(Math.random() * Math.min(EDITED_DOCS, data.docIds.length))];
  const typingMs = int('TYPING_SECONDS', 8) * 1000;
  const pauseMs = int('PAUSE_SECONDS', 6) * 1000;
  const holdMs = int('EDIT_SECONDS', 45) * 1000;
  const url = `${BASE_URL.replace(/^http/, 'ws')}/api/docs/hub?access_token=${encodeURIComponent(ticket.json().ticket)}`;
  const ws = new WebSocket(url, null, { tags: { kind: 'docs', name: 'docs hub' } });

  const pending = {}; // invocationId -> { kind, at }
  let nextId = 1;
  let seq = 0;
  let opened = false;
  let closingOnPurpose = false;
  let markdown = `# Checkout spec\n\n${'The checkout page shows the order summary next to the payment form. '.repeat(20)}\n`;
  const timers = [];

  const send = (message) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(message) + RS);
  };
  const invoke = (kind, target, args) => {
    const id = String(nextId++);
    pending[id] = { kind, at: Date.now() };
    send({ type: 1, invocationId: id, target, arguments: args });
  };
  const bytes = (n) => encoding.b64encode(randomBytes(n));
  const snapshot = () => {
    if (seq > 0) invoke('snapshot', 'Snapshot', [docId, bytes(Math.min(markdown.length, 60000)), markdown, seq]);
  };

  // Typing bursts and pauses, until it's time to close the tab.
  let typing = false;
  const startTyping = () => {
    typing = true;
    timers.push(setTimeout(() => {
      typing = false;
      timers.push(setTimeout(() => {
        snapshot();
        startTyping();
      }, pauseMs));
    }, typingMs));
  };

  ws.onopen = () => send({ protocol: 'json', version: 1 });

  ws.onmessage = (e) => {
    for (const frame of String(e.data).split(RS).filter(Boolean)) {
      const msg = JSON.parse(frame);
      if (!opened) {
        opened = true;
        if (msg.error) {
          docErrors.add(1);
          closingOnPurpose = true;
          ws.close();
          return;
        }
        invoke('open', 'Open', [docId, Math.floor(Math.random() * 2147483647)]);
        continue;
      }

      if (msg.type === 3) {
        const call = pending[msg.invocationId];
        delete pending[msg.invocationId];
        if (!call) continue;
        if (msg.error) {
          docErrors.add(1, { name: call.kind });
          continue;
        }
        const took = Date.now() - call.at;
        if (call.kind === 'open') {
          const updates = msg.result.updates || [];
          seq = updates.length ? updates[updates.length - 1].seq : msg.result.snapshotSeq;
          startTyping();
          timers.push(setInterval(() => {
            if (!typing) return;
            markdown += 'More detail about the checkout page. '.slice(0, 5 + Math.floor(Math.random() * 30));
            if (markdown.length > 20000) markdown = markdown.slice(0, 4000);
            invoke('edit', 'Update', [docId, bytes(20 + Math.floor(Math.random() * 60))]);
          }, 250));
          timers.push(setInterval(() => {
            if (typing) send({ type: 1, target: 'Awareness', arguments: [docId, bytes(40)] });
          }, 120));
          timers.push(setInterval(() => send({ type: 6 }), 10000));
          timers.push(setTimeout(() => {
            snapshot();
            timers.push(setTimeout(() => {
              closingOnPurpose = true;
              ws.close();
            }, 1000));
          }, holdMs));
        } else if (call.kind === 'edit') {
          docSave.add(took);
          if (msg.result > seq) seq = msg.result;
        } else if (call.kind === 'snapshot') {
          docSnapshot.add(took);
        }
      } else if (msg.type === 1 && msg.target === 'update') {
        const theirs = msg.arguments[1];
        if (theirs > seq) seq = theirs;
      } else if (msg.type === 1 && msg.target === 'compact') {
        snapshot();
      } else if (msg.type === 7) {
        docErrors.add(1, { name: 'server closed' });
      }
    }
  };

  ws.onerror = () => docErrors.add(1, { name: 'socket error' });
  ws.onclose = () => {
    for (const t of timers) {
      clearInterval(t);
      clearTimeout(t);
    }
    if (!closingOnPurpose) docErrors.add(1, { name: 'dropped' });
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------------------------------------------

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBM = [0x1a, 0x45, 0xdf, 0xa3];
const files = {}; // made once per VU, on first use: every VU of every scenario runs this file, most never need them

// A file of the given size starting with the format's signature (the server checks it); the rest is filler.
function file(name, size, signature) {
  if (!files[name]) {
    const bytes = new Uint8Array(size);
    for (let i = signature.length; i < size; i += 4096) bytes[i] = i & 0xff;
    bytes.set(signature);
    files[name] = bytes.buffer;
  }
  return files[name];
}

function put(data, path, body, type, name, kind) {
  const res = http.put(`${BASE_URL}${path}`, body, {
    headers: { Cookie: data.cookie, 'Content-Type': type, 'X-Inklayer-Csrf': '1' },
    tags: { kind, name }, timeout: '180s', responseType: 'none',
  });
  check(res, { [`${name}: 204`]: (r) => r.status === 204 });
}

// A comment as someone who recorded the bug makes it: the comment, its screenshot, full page, recording and its still.
function commentWithMedia(data, projectId, kind) {
  const created = http.post(`${BASE_URL}/api/projects/${projectId}/live/annotations`,
    annotationBody(pageUrl(Math.floor(Math.random() * PAGES)), 'Recorded: the menu jumps when scrolling'),
    { headers: headersFor(data), tags: { kind, name: 'new comment' } });
  if (!check(created, { 'media comment: 201': (r) => r.status === 201 })) {
    if (kind === 'setup') fail(`Creating a comment for media answered ${created.status}: ${created.body}`);
    return null;
  }
  const id = created.json().id;
  put(data, `/api/annotations/${id}/screenshot?width=1280&height=800`, file('screenshot', SCREENSHOT_BYTES, PNG), 'image/png', 'upload screenshot', kind);
  put(data, `/api/annotations/${id}/media/fullpage?width=1280&height=9000`, file('fullpage', FULLPAGE_BYTES, PNG), 'image/png', 'upload full page', kind);
  put(data, `/api/annotations/${id}/media/video?width=1280&height=800`, file('video', VIDEO_BYTES, WEBM), 'video/webm', 'upload recording', kind);
  put(data, `/api/annotations/${id}/media/thumbnail?width=640&height=400`, file('thumbnail', 200 * 1024, PNG), 'image/png', 'upload still', kind);
  return id;
}

export function mediaUpload(data) {
  commentWithMedia(data, data.projectId, 'media');
}

// Someone opening a comment's recording: the player asks for "bytes=0-" (the whole file), and sometimes seeks.
export function mediaPlay(data) {
  const id = pick(data.media.commentIds);
  const play = (range, name) => {
    const res = http.get(`${BASE_URL}/api/annotations/${id}/media/video`, {
      headers: { Cookie: data.cookie, Range: range }, tags: { kind: 'media', name }, timeout: '180s', responseType: 'none',
    });
    check(res, { [`${name}: 206`]: (r) => r.status === 206 });
  };
  play('bytes=0-', 'play recording');
  if (Math.random() < 0.5) {
    play(`bytes=${Math.floor(Math.random() * (VIDEO_BYTES - 1))}-`, 'seek recording');
  }
  if (Math.random() < 0.3) {
    const res = http.get(`${BASE_URL}/api/annotations/${id}/media/fullpage`, {
      headers: { Cookie: data.cookie }, tags: { kind: 'media', name: 'full page' }, timeout: '180s', responseType: 'none',
    });
    check(res, { 'full page: 200': (r) => r.status === 200 });
  }
  sleep(1);
}

// An issue made from a comment with a recording: the server sends the screenshot, full page, recording and still to GitLab.
export function mediaIssue(data) {
  const res = http.post(`${BASE_URL}/api/annotations/${pick(data.media.commentIds)}/issues`, JSON.stringify({ connectionId: data.media.trackerId }), {
    headers: headersFor(data), tags: { kind: 'media', name: 'issue with files' }, timeout: '180s',
  });
  check(res, { 'issue with files: 201': (r) => r.status === 201 });
}

// ---------------------------------------------------------------------------------------------------------------
// Hosted sites
// ---------------------------------------------------------------------------------------------------------------

// k6 can't make zips: this writes one with every file stored as is (no compression), which the server reads like any.
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function ascii(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0x7f;
  return bytes;
}

// [[path, Uint8Array], ...] -> the zip, as an ArrayBuffer.
function zip(entries) {
  const files = entries.map(([path, data]) => ({ name: ascii(path), data, crc: crc32(data) }));
  let size = 22;
  for (const f of files) size += 30 + 46 + 2 * f.name.length + f.data.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;
  const header = (signature, f) => {
    view.setUint32(at, signature, true);
    view.setUint16(at + 4, 20, true); // version
    if (signature === 0x02014b50) {
      at += 2; // the central directory has "version made by" first
      view.setUint16(at + 4, 20, true); // version needed
    }
    view.setUint16(at + 6, 0, true); // flags
    view.setUint16(at + 8, 0, true); // stored, no compression
    view.setUint32(at + 10, 0x00210000, true); // time and date: 1980-01-01
    view.setUint32(at + 14, f.crc, true);
    view.setUint32(at + 18, f.data.length, true);
    view.setUint32(at + 22, f.data.length, true);
    view.setUint16(at + 26, f.name.length, true);
    view.setUint16(at + 28, 0, true); // extra
  };
  for (const f of files) {
    f.offset = at;
    header(0x04034b50, f);
    out.set(f.name, at + 30);
    out.set(f.data, at + 30 + f.name.length);
    at += 30 + f.name.length + f.data.length;
  }
  const directory = at;
  for (const f of files) {
    const start = at;
    header(0x02014b50, f);
    at = start;
    view.setUint16(at + 32, 0, true); // comment
    view.setUint16(at + 34, 0, true); // disk
    view.setUint16(at + 36, 0, true); // internal attributes
    view.setUint32(at + 38, 0, true); // external attributes
    view.setUint32(at + 42, f.offset, true);
    out.set(f.name, at + 46);
    at += 46 + f.name.length;
  }
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 8, files.length, true);
  view.setUint16(at + 10, files.length, true);
  view.setUint32(at + 12, at - directory, true);
  view.setUint32(at + 16, directory, true);
  return out.buffer;
}

// Text of the given size: minified-looking JavaScript or CSS (the server scans text files, so it must be text).
function text(size, line) {
  const chunk = ascii(line);
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i += chunk.length) out.set(chunk.subarray(0, Math.min(chunk.length, size - i)), i);
  return out;
}

function binary(size, signature) {
  return new Uint8Array(file(`site-${size}`, size, signature));
}

const JS_LINE = 'function t(e){return e&&e.__esModule?e.default:e}var n=t(require("react"));fetch("https://api.example.org/v1/items").then(r=>r.json());\n';
const CSS_LINE = '.card{display:flex;gap:12px;padding:16px;border-radius:12px;background:url(hero-Cd5eFg6h.png)}\n';

// The site people visit: a Vite build of a typical prototype (about 2 MB). `hashed` files are named by their content,
// so a browser keeps them; the rest it revalidates.
const VIEW_FILES = [
  { path: 'assets/index-Ab3dEf7h.js', hashed: true, size: 600 * 1024, js: true },
  { path: 'assets/vendor-Kp9qRs2t.js', hashed: true, size: 400 * 1024, js: true },
  { path: 'assets/index-Mn4vWx8y.css', hashed: true, size: 60 * 1024, css: true },
  { path: 'assets/hero-Cd5eFg6h.png', hashed: true, size: 300 * 1024 },
  { path: 'assets/photo-1-Zz1aBc2d.jpg', hashed: true, size: 150 * 1024 },
  { path: 'assets/photo-2-Yy2bCd3e.jpg', hashed: true, size: 150 * 1024 },
  { path: 'assets/photo-3-Xx3cDe4f.jpg', hashed: true, size: 150 * 1024 },
  { path: 'assets/photo-4-Ww4dEf5g.jpg', hashed: true, size: 150 * 1024 },
  { path: 'favicon.svg', hashed: false, size: 2 * 1024 },
  { path: 'logo.png', hashed: false, size: 20 * 1024 },
  { path: 'data/products.json', hashed: false, size: 50 * 1024, json: true },
];

const INDEX_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Checkout prototype</title>'
  + '<link rel="icon" href="/favicon.svg"><script type="module" crossorigin src="/assets/index-Ab3dEf7h.js"></script>'
  + '<link rel="modulepreload" crossorigin href="/assets/vendor-Kp9qRs2t.js"><link rel="stylesheet" href="/assets/index-Mn4vWx8y.css">'
  + '</head><body><div id="root"></div></body></html>';

function viewFiles() {
  return [['index.html', ascii(INDEX_HTML)]].concat(VIEW_FILES.map((f) => [f.path,
    f.js ? text(f.size, JS_LINE) : f.css ? text(f.size, CSS_LINE) : f.json ? text(f.size, '{"id":1,"name":"Lamp","price":49},\n')
      : binary(f.size, f.path.endsWith('.svg') ? ascii('<svg') : PNG)]));
}

function viewBuild() {
  return viewFiles();
}

// An upload: the same build with a bigger bundle and big media files, up to SITE_UPLOAD_MB. Made once per VU.
let uploadZip = null;
function uploadBuild() {
  if (!uploadZip) {
    const entries = viewFiles().concat([['assets/app-Qq7rSt8u.js', text(3 * MB, JS_LINE)]]);
    let left = SITE_UPLOAD_BYTES - entries.reduce((n, [, data]) => n + data.length, 0);
    for (let i = 0; left > 0; i++) {
      const size = Math.min(left, 15 * MB); // the server takes at most 20 MB a file
      entries.push([`assets/clip-${i}-Rr${i}sTu9v.mp4`, binary(size, WEBM)]);
      left -= size;
    }
    uploadZip = zip(entries);
  }
  return uploadZip;
}

function uploadSite(data, siteId, body, kind) {
  const res = http.post(`${BASE_URL}/api/docs/${siteId}/site`, body, {
    headers: { Cookie: data.cookie, 'Content-Type': 'application/zip', 'X-Inklayer-Csrf': '1' },
    tags: { kind, name: 'upload site' }, timeout: '300s',
  });
  if (!check(res, { 'upload site: 201': (r) => r.status === 201 }) && kind === 'setup') {
    fail(`Uploading a site answered ${res.status}: ${res.body}`);
  }
}

export function siteUpload(data) {
  uploadSite(data, data.sites.uploadId, uploadBuild(), 'site_upload');
}

const ORIGIN = BASE_URL.match(/^https?:\/\/[^/]+/)[0];
let siteJar = null;
let siteTags = {};

// Someone opening the site. A first visit is a new browser: the warning, accepting it, then the page and every file.
// A repeat visit: the page, then only the files the browser doesn't keep for good, asking whether they changed.
export function siteView(data) {
  const first = siteJar === null || Math.random() >= SITE_REPEAT_SHARE;
  if (first) {
    siteJar = new http.CookieJar();
    for (const pair of data.cookie.split('; ')) {
      const i = pair.indexOf('=');
      siteJar.set(BASE_URL, pair.slice(0, i), pair.slice(i + 1));
    }
    siteTags = {};
  }
  const url = `${BASE_URL}${data.sites.url}`;
  const params = (name, extra) => Object.assign({ jar: siteJar, tags: { kind: 'site', name } }, extra || {});

  if (first) {
    const warning = http.get(url, params('site warning'));
    check(warning, { 'site warning: shown': (r) => r.status === 200 && r.body.includes("You're leaving Inklayer") });
    const accept = http.post(`${url}__inklayer-accept`, { return: data.sites.url }, params('site accept', { headers: { Origin: ORIGIN }, redirects: 0 }));
    check(accept, { 'site accept: 302': (r) => r.status === 302 });
  }

  const page = http.get(url, params('site page'));
  check(page, { 'site page: 200': (r) => r.status === 200 && r.body.includes('id="root"') });

  const wanted = VIEW_FILES.filter((f) => first || !f.hashed);
  const responses = http.batch(wanted.map((f) => ['GET', `${url}${f.path}`, null,
    params('site file', { headers: siteTags[f.path] ? { 'If-None-Match': siteTags[f.path] } : {}, responseType: 'none' })]));
  responses.forEach((res, i) => {
    check(res, { 'site file: 200 or 304': (r) => r.status === 200 || r.status === 304 });
    if (res.status === 200 && res.headers.Etag) siteTags[wanted[i].path] = res.headers.Etag;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Diagrams: an AI assistant editing docs over MCP
// ---------------------------------------------------------------------------------------------------------------

const MCP_REDIRECT = 'http://127.0.0.1:33418/callback';

// The OAuth sign-in an MCP client does: register itself, send the person (with their session) to the consent page,
// allow it, and trade the code for a token (PKCE, no client secret). The redirect is never followed: the code is read
// from it.
function mcpSignIn(cookie) {
  const tags = { kind: 'setup' };
  const registered = http.post(`${BASE_URL}/connect/register`, JSON.stringify({
    client_name: 'Load test assistant', redirect_uris: [MCP_REDIRECT], token_endpoint_auth_method: 'none',
  }), { headers: { 'Content-Type': 'application/json' }, tags });
  if (registered.status !== 201) fail(`Registering the MCP client answered ${registered.status}: ${registered.body}`);
  const clientId = registered.json().client_id;

  const verifier = encoding.b64encode(randomBytes(32), 'rawurl');
  const query = [
    ['client_id', clientId], ['redirect_uri', MCP_REDIRECT], ['response_type', 'code'], ['scope', 'mcp offline_access'],
    ['code_challenge', sha256(verifier, 'base64rawurl')], ['code_challenge_method', 'S256'], ['state', 'load'],
    ['resource', `${BASE_URL}/api/mcp`],
  ].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  let answer = http.get(`${BASE_URL}/connect/authorize?${query}`, { headers: { Cookie: cookie }, redirects: 0, tags });
  if (answer.status === 200) {
    // The consent page: its hidden fields, and Allow.
    const form = { consent: 'allow' };
    for (const m of answer.body.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) form[unescapeHtml(m[1])] = unescapeHtml(m[2]);
    answer = http.post(`${BASE_URL}/connect/authorize`, form, { headers: { Cookie: cookie }, redirects: 0, tags });
  }
  const code = /[?&]code=([^&]+)/.exec(answer.headers.Location || '');
  if (!code) fail(`Allowing the MCP client answered ${answer.status} (${answer.headers.Location || 'no redirect'}): ${answer.body}`);

  const token = http.post(`${BASE_URL}/connect/token`, {
    grant_type: 'authorization_code', code: decodeURIComponent(code[1]), redirect_uri: MCP_REDIRECT, client_id: clientId, code_verifier: verifier,
  }, { tags });
  if (token.status !== 200) fail(`The MCP token request answered ${token.status}: ${token.body}`);
  return token.json().access_token;
}

function unescapeHtml(text) {
  return text.replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#43;/g, '+').replace(/&amp;/g, '&');
}

let rpcId = 0;

// One MCP tool call (streamable HTTP, stateless). The answer comes as JSON or as an event stream with one message.
function mcp(token, tool, args, kind, name) {
  const res = http.post(`${BASE_URL}/api/mcp`, JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: args } }), {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    tags: { kind, name },
  });
  let message = null;
  if (res.status === 200 && res.body) {
    const data = res.body.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
    try {
      message = JSON.parse(data.length ? data[data.length - 1] : res.body);
    } catch (_) {
      message = null;
    }
  }
  return { res, result: message && message.result };
}

// A diagram nobody has written before (its ids are new), so the server's cache can't answer for it.
function diagram(broken, big) {
  const id = `${__VU}x${__ITER}x${Math.floor(Math.random() * 1e9)}`;
  if (big) {
    const lines = ['flowchart LR'];
    for (let i = 0; i < BIG_DIAGRAM_NODES; i++) lines.push(`  n${id}_${i}[Step ${i}] -->|then| n${id}_${i + 1}{Check ${i}}`);
    if (broken) lines.push(`  n${id}_end[Not closed --> n${id}_0`);
    return lines.join('\n');
  }
  switch (Math.floor(Math.random() * 3)) {
    case 0:
      return broken
        ? `sequenceDiagram\n  Client${id}->>: request\n  Server-->>Client${id}: response`
        : `sequenceDiagram\n  Client${id}->>Server: request\n  Server-->>Client${id}: response`;
    case 1:
      return broken
        ? `erDiagram\n  ORDER${id} ||--o{ LINE : contains\n  LINE {\n    string sku\n`
        : `erDiagram\n  ORDER${id} ||--o{ LINE : contains\n  LINE {\n    string sku\n  }`;
    default:
      return broken
        ? `flowchart TD\n  A${id}[Cart] --> B${id}{Paid?\n  B${id} -->|yes| C${id}[Ship]`
        : `flowchart TD\n  A${id}[Cart] --> B${id}{Paid?}\n  B${id} -->|yes| C${id}[Ship]`;
  }
}

// Replaces a doc with new diagrams and checks the answer names exactly the broken ones.
export function diagramEdit(data) {
  const broken = new Set();
  const parts = ['# Checkout architecture', ''];
  for (let i = 1; i <= DIAGRAMS_PER_EDIT; i++) {
    const isBroken = Math.random() < BROKEN_DIAGRAM_SHARE;
    if (isBroken) broken.add(i);
    parts.push(`Step ${i}:`, '', '```mermaid', diagram(isBroken, Math.random() < BIG_DIAGRAM_SHARE), '```', '');
  }
  const { res, result } = mcp(data.diagrams.token, 'edit_doc', { docId: pick(data.diagrams.docIds), mode: 'replace_all', text: parts.join('\n') }, 'diagram', 'edit_doc');
  const ok = check(res, { 'edit_doc: saved': () => res.status === 200 && result && !result.isError });
  if (!ok) return;
  const answer = result.content.map((c) => c.text || '').join('');
  const reported = new Set([...answer.matchAll(/^- Diagram (\d+), doc line/gm)].map((m) => Number(m[1])));
  const right = reported.size === broken.size && [...broken].every((n) => reported.has(n));
  if (!right) diagramMisses.add(1);
  check(right, { 'edit_doc: names exactly the broken diagrams': (r) => r });
}
