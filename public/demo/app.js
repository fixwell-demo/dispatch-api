// The demo page: a read-only token for one company, its tracking socket, and a
// map and lists kept up to date from the events. Everything from the server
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
  const trades = data.trades
    .map((trade) => trade.toLowerCase().replaceAll('_', ' '))
    .join(', ');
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
  on('job.status_changed', addActivity);
  on('tracking.reset', () => {
    clearActivity();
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
  clearActivity();
  resetNotice.hidden = true;
  setState('connecting', 'Connecting');
  void connect();
}

for (const button of companyButtons) {
  button.addEventListener('click', () => choose(button.dataset.company));
}
void connect();
