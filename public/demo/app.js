// The demo page: a read-only token for one company, its tracking socket, a map
// and lists kept up to date from the events, and proposed slots for an open job.
// Everything from the server
// reaches the DOM as text. The token is held in a variable and nowhere else.
import * as L from '/demo/vendor/leaflet/leaflet-src.esm.js';

// The same words in the list, on the map and in its legend.
const TECHNICIAN_STATUS = {
  AVAILABLE: 'Available',
  EN_ROUTE: 'En route',
  ON_JOB: 'On job',
  OFF_DUTY: 'Off duty',
};
const JOB_STATUS = {
  UNASSIGNED: 'Unassigned',
  ASSIGNED: 'Assigned',
  EN_ROUTE: 'En route',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};
const OPEN_STATUSES = new Set(['UNASSIGNED', 'ASSIGNED']);
const COMING_FROM = {
  CURRENT_POSITION: 'From current position',
  PREVIOUS_JOB: 'After previous job',
  BASE: 'From base',
};
const NO_OPEN_JOBS =
  'No open jobs right now. The simulator assigns and starts them; new ones appear when the demo data resets.';
const NO_LONGER_OPEN = 'This job is no longer open.';
const NONE_FREE = 'No qualified technician is free in the next days.';
const ACTIVITY_LENGTH = 10;
const MAX_BACKOFF_MS = 30_000;
const RENEW_BEFORE_MS = 60_000;
const RENEW_RETRY_MS = 15_000;
const RESET_NOTICE_MS = 5000;

const stateElement = document.querySelector('#state');
const messageElement = document.querySelector('#message');
const resetNotice = document.querySelector('#reset-notice');
const technicianList = document.querySelector('#technicians');
const activityList = document.querySelector('#activity');
const jobsTitle = document.querySelector('#jobs-title');
const jobList = document.querySelector('#jobs');
const jobsEmpty = document.querySelector('#jobs-empty');
const jobsNote = document.querySelector('#jobs-note');
const slotsBox = document.querySelector('#slots');
const slotsMessage = document.querySelector('#slots-message');
const proposalList = document.querySelector('#proposals');
const estimatedNote = document.querySelector('#slots-estimated');
const refreshButton = document.querySelector('#slots-refresh');
const companyButtons = document.querySelectorAll('[data-company]');

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const map = L.map('map', {
  attributionControl: false,
  zoomAnimation: !reducedMotion,
  fadeAnimation: !reducedMotion,
  markerZoomAnimation: !reducedMotion,
}).setView([38.24, -122.64], 13);
L.control.attribution({ prefix: false }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  // The page sends no referrer, but the tile server's usage policy requires
  // one: this gives it the origin and nothing more.
  referrerPolicy: 'strict-origin-when-cross-origin',
  attribution:
    '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>',
}).addTo(map);
map.on('zoomstart', () => map.getContainer().classList.remove('gliding'));
map.on('zoomend', () => map.getContainer().classList.add('gliding'));
map.getContainer().classList.add('gliding');

/** id -> what is known about a technician, with its row and marker. */
const technicians = new Map();
let activity = [];
/** id -> an unassigned or assigned job, with its row. */
const jobs = new Map();
let jobsLoaded = false;
/** The id of the job whose slots are shown. */
let chosen;
/** Aborted as soon as its answer is no longer wanted. */
let slotRequest;

let company = 'fixwell';
/** `{ value, expiresAt }`, the latter by this computer's clock. */
let token;
let socket;
// Counts connections: whatever an older one still reports is ignored.
let generation = 0;
let failures = 0;
let retryTimer;
let renewTimer;
let resetTimer;

function setState(state, label, message = '') {
  stateElement.dataset.state = state;
  // Unchanged text is left alone, so that it is not announced again.
  if (stateElement.textContent !== label) stateElement.textContent = label;
  if (messageElement.textContent !== message) {
    messageElement.textContent = message;
  }
}

const signedOut = (message) => setState('signed-out', 'Signed out', message);
const reconnecting = (message) =>
  setState('reconnecting', 'Reconnecting', message);

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour12: false });

const tradeName = (trade) => trade.toLowerCase().replaceAll('_', ' ');

function createTechnician(id) {
  const row = element('li', '');
  const shape = element('span', 'shape');
  const name = element('span', 'name');
  const badge = element('span', 'badge');
  const details = element('span', 'details');
  row.append(shape, name, badge, details);

  const icon = element('div', 'marker');
  const markerShape = element('span', 'shape');
  const label = element('span', 'marker-label');
  icon.append(markerShape, label);
  const marker = L.marker([0, 0], {
    icon: L.divIcon({
      html: icon,
      className: 'tech-marker',
      iconSize: [16, 16],
    }),
    // The list says the same and more; a marker does nothing when chosen.
    interactive: false,
    keyboard: false,
  });
  return {
    id,
    marker,
    row,
    parts: { shape, name, badge, details, icon, markerShape, label },
  };
}

function show(technician) {
  const { parts, data, marker } = technician;
  const status = TECHNICIAN_STATUS[data.status] ?? data.status;
  for (const node of [
    parts.shape,
    parts.badge,
    parts.icon,
    parts.markerShape,
  ]) {
    node.dataset.status = data.status;
  }
  parts.name.textContent = data.name;
  parts.badge.textContent = status;
  const trades = data.trades.map(tradeName).join(', ');
  parts.details.textContent = `${trades} · last update ${time(data.updatedAt)}`;
  parts.label.textContent = `${data.name.split(' ')[0]} · ${status}`;
  marker.setLatLng([data.lat, data.lng]);
}

function removeTechnicians() {
  for (const { marker, row } of technicians.values()) {
    marker.remove();
    row.remove();
  }
  technicians.clear();
}

function applySnapshot(snapshot) {
  removeTechnicians();
  for (const item of snapshot.technicians) {
    const technician = createTechnician(item.id);
    technician.data = {
      name: item.name,
      trades: item.trades,
      status: item.status,
      ...(item.position ?? item.base),
      updatedAt: item.position?.at ?? item.updatedAt,
    };
    technicians.set(item.id, technician);
    show(technician);
    technicianList.append(technician.row);
  }
  const points = [...technicians.values()].map(({ data }) => [
    data.lat,
    data.lng,
  ]);
  if (points.length > 0) {
    // Room at the right for the labels.
    map.fitBounds(points, {
      paddingTopLeft: [30, 30],
      paddingBottomRight: [100, 30],
      maxZoom: 15,
      animate: false,
    });
  }
  for (const { marker } of technicians.values()) marker.addTo(map);
}

/** Applies a change to one technician; unknown ids wait for the next snapshot. */
function update(id, changes) {
  const technician = technicians.get(id);
  if (!technician) return;
  Object.assign(technician.data, changes);
  show(technician);
}

function showActivity() {
  activityList.replaceChildren(
    ...activity.map(({ job, at }) => {
      const row = element('li', '');
      row.append(
        element('strong', '', job.reference),
        element('span', '', JOB_STATUS[job.status] ?? job.status),
        element('time', '', time(at)),
      );
      return row;
    }),
  );
}

function addActivity({ job, at }) {
  // The events after a snapshot may repeat one another.
  const repeated = activity.some(
    (entry) =>
      entry.at === at &&
      entry.job.id === job.id &&
      entry.job.status === job.status,
  );
  if (repeated) return;
  activity = [{ job, at }, ...activity].slice(0, ACTIVITY_LENGTH);
  showActivity();
}

function clearActivity() {
  activity = [];
  showActivity();
}

function createJob(id) {
  const row = element('li', '');
  const reference = element('strong', 'reference');
  const status = element('span', 'job-status');
  const title = element('span', 'title');
  const trade = element('span', 'details');
  const button = element('button', 'choose', 'Propose slots');
  button.type = 'button';
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => toggleSlots(id));
  row.append(reference, status, title, trade, button);
  return { id, row, button, parts: { reference, status, title, trade } };
}

function showJob({ data, button, parts }) {
  parts.reference.textContent = data.reference;
  parts.status.textContent = JOB_STATUS[data.status] ?? data.status;
  // Not known for a job first heard of from an event.
  parts.title.textContent = data.title ?? '';
  parts.trade.textContent = data.trade ? tradeName(data.trade) : '';
  button.setAttribute('aria-label', `Propose slots for ${data.reference}`);
}

const byReference = (a, b) =>
  a.data.reference.localeCompare(b.data.reference, 'en', { numeric: true });

/** Adds a row in its place, or changes it where it is, which keeps the focus. */
function putJob(id, changes) {
  const known = jobs.get(id);
  const job = known ?? createJob(id);
  job.data = { ...job.data, ...changes };
  showJob(job);
  if (known) return;
  const next = [...jobs.values()]
    .filter((other) => byReference(other, job) > 0)
    .toSorted(byReference)[0];
  jobs.set(id, job);
  jobList.insertBefore(job.row, next?.row ?? null);
}

function removeJob(id) {
  const job = jobs.get(id);
  if (!job) return;
  const hadFocus = job.row.contains(document.activeElement);
  if (chosen === id) {
    closeSlots();
    jobsNote.textContent = NO_LONGER_OPEN;
  }
  job.row.remove();
  jobs.delete(id);
  if (hadFocus) jobsTitle.focus({ preventScroll: true });
}

function showJobsState() {
  const text =
    jobs.size > 0 ? '' : jobsLoaded ? NO_OPEN_JOBS : 'Waiting for jobs…';
  if (jobsEmpty.textContent !== text) jobsEmpty.textContent = text;
}

function removeJobs() {
  for (const id of jobs.keys()) removeJob(id);
  jobsNote.textContent = '';
  jobsLoaded = false;
  showJobsState();
}

/** The open jobs of a snapshot; a chosen one that is still open stays so. */
function applyJobs(list) {
  const open = list.filter((job) => OPEN_STATUSES.has(job.status));
  const ids = new Set(open.map((job) => job.id));
  for (const id of jobs.keys()) {
    if (!ids.has(id)) removeJob(id);
  }
  for (const { id, reference, title, trade, status } of open) {
    putJob(id, { reference, title, trade, status });
  }
  jobsLoaded = true;
  showJobsState();
}

function changeJob({ id, reference, status }) {
  if (OPEN_STATUSES.has(status)) putJob(id, { reference, status });
  else removeJob(id);
  showJobsState();
}

function showSlots(message, failed = false) {
  slotsMessage.textContent = message;
  proposalList.replaceChildren();
  estimatedNote.hidden = true;
  refreshButton.textContent = failed ? 'Try again' : 'Refresh';
}

const utcTime = (date) => date.toISOString().slice(11, 16);
const utcDay = (date) =>
  date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

function proposalRow(slot) {
  const start = new Date(slot.start);
  const row = element('li', '');
  row.append(element('strong', '', slot.technician.name));
  if (utcDay(start) !== utcDay(new Date())) {
    row.append(element('span', '', utcDay(start)));
  }
  row.append(
    element(
      'span',
      '',
      `Start ${utcTime(start)} UTC, end ${utcTime(new Date(slot.end))} UTC`,
    ),
    element('span', 'details', `${slot.driveMinutesBefore} min drive before`),
    element('span', 'details', COMING_FROM[slot.comingFrom] ?? slot.comingFrom),
  );
  return row;
}

function showProposals({ slots, estimated }) {
  const rows = slots.map(proposalRow);
  showSlots(rows.length > 0 ? '' : NONE_FREE);
  proposalList.append(...rows);
  estimatedNote.hidden = !estimated || rows.length === 0;
}

async function newToken(signal) {
  const fresh = await requestToken();
  // Aborted on a change of company, whose token this would not be.
  signal.throwIfAborted();
  token = fresh;
}

async function requestSlots(id, signal) {
  const ask = () =>
    fetch(`/jobs/${encodeURIComponent(id)}/slots?limit=3`, {
      headers: { authorization: `Bearer ${token.value}` },
      signal,
    });
  if (!token) await newToken(signal);
  const response = await ask();
  if (response.status !== 401) return response;
  await newToken(signal);
  return ask();
}

async function loadSlots() {
  slotRequest?.abort();
  const request = new AbortController();
  slotRequest = request;
  const { signal } = request;
  showSlots('Looking for free slots…');
  try {
    const response = await requestSlots(chosen, signal);
    if (signal.aborted) return;
    if (response.status === 409) {
      showSlots(NO_LONGER_OPEN);
    } else if (response.status === 429) {
      showSlots('Too many requests. Try again shortly.', true);
    } else if (!response.ok) {
      throw new Error(`Slots request answered ${response.status}`);
    } else {
      const body = await response.json();
      if (!signal.aborted) showProposals(body);
    }
  } catch {
    if (!signal.aborted) showSlots('The slots could not be loaded.', true);
  }
}

function closeSlots() {
  slotRequest?.abort();
  const job = jobs.get(chosen);
  job?.button.setAttribute('aria-expanded', 'false');
  job?.button.removeAttribute('aria-controls');
  chosen = undefined;
  // Nothing of one job, or one company, is left behind.
  showSlots('');
  slotsBox.hidden = true;
  jobList.after(slotsBox);
}

/** One job is open at a time; choosing it again closes it. */
function toggleSlots(id) {
  const again = chosen === id;
  closeSlots();
  jobsNote.textContent = '';
  const job = jobs.get(id);
  if (again || !job) return;
  chosen = id;
  job.button.setAttribute('aria-expanded', 'true');
  job.button.setAttribute('aria-controls', slotsBox.id);
  job.row.append(slotsBox);
  slotsBox.hidden = false;
  void loadSlots();
}

class TokenRefused extends Error {
  constructor(response) {
    super(`Token request answered ${response.status}`);
    this.status = response.status;
    this.retryAfterMs = Number(response.headers.get('retry-after')) * 1000 || 0;
  }
}

async function requestToken() {
  const response = await fetch('/demo/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ company }),
  });
  if (!response.ok) throw new TokenRefused(response);
  const body = await response.json();
  // How long it lasts is measured by the server's clock, so that a wrong clock
  // here does not matter.
  const serverNow = Date.parse(response.headers.get('date')) || Date.now();
  const lifetime = Date.parse(body.expiresAt) - serverNow;
  if (typeof body.token !== 'string' || !Number.isFinite(lifetime)) {
    throw new Error('Unexpected token response');
  }
  return { value: body.token, expiresAt: Date.now() + lifetime };
}

/** Drops the current connection and everything scheduled for it. */
function disconnect() {
  generation += 1;
  clearTimeout(retryTimer);
  clearTimeout(renewTimer);
  socket?.disconnect();
  socket = undefined;
}

function retryLater(minimumMs = 0) {
  const backoff = Math.min(MAX_BACKOFF_MS, 2000 * 2 ** failures);
  failures += 1;
  disconnect();
  retryTimer = setTimeout(connect, Math.max(minimumMs, backoff));
}

function tokenFailed(error) {
  if (!(error instanceof TokenRefused)) {
    reconnecting('Cannot reach the server. Trying again.');
  } else if (error.status === 404) {
    signedOut('The demo is not enabled on this server.');
    return;
  } else if (error.status === 429) {
    signedOut('Too many requests. Trying again shortly.');
  } else {
    signedOut('The server refused access. Trying again.');
  }
  retryLater(error.retryAfterMs);
}

async function connect() {
  disconnect();
  const mine = generation;
  if (!token || token.expiresAt - Date.now() < RENEW_BEFORE_MS) {
    try {
      const fresh = await requestToken();
      if (mine !== generation) return;
      token = fresh;
    } catch (error) {
      if (mine === generation) tokenFailed(error);
      return;
    }
  }
  open(mine);
}

/** A new token ahead of time, then a new connection with it. */
async function renew(mine) {
  try {
    const fresh = await requestToken();
    if (mine !== generation) return;
    token = fresh;
    reconnecting();
    void connect();
  } catch {
    // The connection stays as long as the old token does.
    if (mine === generation) {
      renewTimer = setTimeout(renew, RENEW_RETRY_MS, mine);
    }
  }
}

function open(mine) {
  if (!window.io) {
    signedOut('The live connection could not be loaded. Reload the page.');
    return;
  }
  renewTimer = setTimeout(
    renew,
    Math.max(1000, token.expiresAt - Date.now() - RENEW_BEFORE_MS),
    mine,
  );
  socket = window.io('/tracking', {
    auth: { token: token.value },
    // Reconnecting is done here, where the token can be renewed first.
    reconnection: false,
    forceNew: true,
  });
  const on = (name, handle) =>
    socket.on(name, (payload) => {
      if (mine === generation) handle(payload);
    });

  on('tracking.snapshot', (snapshot) => {
    applySnapshot(snapshot);
    applyJobs(snapshot.jobs);
    failures = 0;
    setState('live', 'Live');
  });
  on('technician.position', ({ technician, at }) => {
    const { id, status, lat, lng } = technician;
    update(id, { status, lat, lng, updatedAt: at });
  });
  on('technician.status_changed', ({ technician, at }) => {
    update(technician.id, { status: technician.status, updatedAt: at });
  });
  on('job.status_changed', (event) => {
    addActivity(event);
    changeJob(event.job);
  });
  on('tracking.reset', () => {
    clearActivity();
    removeJobs();
    resetNotice.hidden = false;
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => (resetNotice.hidden = true), RESET_NOTICE_MS);
    // The server sends a snapshot only to a new connection.
    reconnecting();
    void connect();
  });
  on('connect_error', ({ message }) => {
    if (message === 'Unauthorized') token = undefined;
    reconnecting(
      message === 'Too many connections'
        ? 'Too many open connections from your address. Trying again.'
        : message === 'Too many requests'
          ? 'Too many requests. Trying again shortly.'
          : 'Cannot connect. Trying again.',
    );
    retryLater();
  });
  on('disconnect', () => {
    reconnecting('The connection was lost.');
    retryLater();
  });
}

function choose(next) {
  if (next === company) return;
  disconnect();
  company = next;
  token = undefined;
  failures = 0;
  for (const button of companyButtons) {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.company === next),
    );
  }
  removeTechnicians();
  removeJobs();
  clearActivity();
  resetNotice.hidden = true;
  setState('connecting', 'Connecting');
  void connect();
}

for (const button of companyButtons) {
  button.addEventListener('click', () => choose(button.dataset.company));
}
refreshButton.addEventListener('click', () => void loadSlots());
void connect();
