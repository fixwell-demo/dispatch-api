import { expect, type Page, test } from '@playwright/test';

const TILES = 'https://tile.openstreetmap.org/';
// A grey pixel: the tests neither depend on the tile server nor load it.
const TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGN49+7dfwAJVAPCJqpy5AAAAABJRU5ErkJggg==',
  'base64',
);

interface Watched {
  /** Console errors, page errors and Content-Security-Policy violations. */
  problems: () => Promise<string[]>;
  tileReferers: (string | undefined)[];
  foreignRequests: string[];
}

/** Call before the first navigation. */
async function watch(page: Page, baseURL: string): Promise<Watched> {
  const errors: string[] = [];
  const tileReferers: (string | undefined)[] = [];
  const foreignRequests: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith(TILES)) return;
    if (new URL(url).host !== new URL(baseURL).host) foreignRequests.push(url);
  });
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { cspViolations: seen });
    document.addEventListener('securitypolicyviolation', (event) => {
      seen.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  await page.route(`${TILES}**`, async (route) => {
    tileReferers.push((await route.request().allHeaders())['referer']);
    await route.fulfill({ contentType: 'image/png', body: TILE });
  });
  return {
    problems: async () => [
      ...errors,
      ...(await page.evaluate(
        () => (window as unknown as { cspViolations: string[] }).cspViolations,
      )),
    ],
    tileReferers,
    foreignRequests,
  };
}

const state = (page: Page) => page.getByTestId('connection-state');
const markers = (page: Page) => page.locator('.leaflet-marker-icon');
const names = (page: Page) => page.locator('#technicians .name');

/** Where Leaflet has put each marker on the map. */
const placements = (page: Page) =>
  markers(page).evaluateAll((icons) =>
    icons.map((icon) => (icon as HTMLElement).style.transform),
  );

const fitsTheScreen = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );

const NONE_FREE = 'No qualified technician is free in the next days.';
const CLOSED = 'This job is no longer open.';
const openJobs = (page: Page) =>
  page.getByRole('region', { name: 'Open jobs' });
const jobRows = (page: Page) => page.locator('#jobs > li');
const proposals = (page: Page) => page.locator('#proposals > li');

test('shows the technicians of a company moving, and switches company', async ({
  page,
  baseURL,
}, testInfo) => {
  // The wait for an open job can take most of a simulator round.
  test.setTimeout(240_000);
  const watched = await watch(page, baseURL!);
  await page.goto('/demo/');

  await expect(page.getByText('Fictional company, demo data')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'noindex,nofollow',
  );
  await expect(state(page)).toHaveText('Live', { timeout: 10_000 });
  await expect.poll(() => markers(page).count()).toBeGreaterThanOrEqual(8);
  await expect(page.getByText('© OpenStreetMap contributors')).toBeVisible();
  await expect(
    page.getByText("Map images are loaded from OpenStreetMap's servers."),
  ).toBeVisible();
  // One word for each status, on the map as in the list.
  const statuses = ['Available', 'En route', 'On job', 'Off duty'];
  await expect(page.locator('.legend li')).toHaveText(statuses);
  for (const text of await page.locator('.marker-label').allInnerTexts()) {
    expect(statuses).toContain(text.split(' · ')[1]);
  }
  for (const text of await page
    .locator('#technicians .badge')
    .allInnerTexts()) {
    expect(statuses).toContain(text);
  }

  const before = await placements(page);
  await expect
    .poll(() => placements(page), { timeout: 15_000 })
    .not.toEqual(before);

  expect(await fitsTheScreen(page)).toBe(true);
  await page.screenshot({
    path: `test-results/screenshots/demo-${testInfo.project.name}.png`,
    fullPage: true,
  });

  // Read in one go: the job rows, and their buttons, come and go.
  const controls = await page
    .locator('button:visible, a.action, .leaflet-bar a')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const { width, height } = node.getBoundingClientRect();
        return { text: node.textContent, width, height };
      }),
    );
  for (const { text, width, height } of controls) {
    expect(height, text!).toBeGreaterThanOrEqual(44);
    expect(width, text!).toBeGreaterThanOrEqual(44);
  }

  // The simulator soon takes every open job; the reseed, at most about two and
  // a half minutes later, brings them back. Hence the long wait.
  await expect(jobRows(page).first()).toBeVisible({ timeout: 180_000 });
  const choose = openJobs(page)
    .getByRole('button', { name: /^Propose slots for FW-\d+$/ })
    .first();
  await choose.click();
  // Read in one go, as the job can be taken at any moment.
  let outcome = { proposals: [] as string[], text: '' };
  await expect
    .poll(async () => {
      outcome = await openJobs(page).evaluate((panel) => ({
        proposals: [...panel.querySelectorAll<HTMLElement>('#proposals > li')]
          .filter((item) => item.checkVisibility())
          .map((item) => item.innerText),
        text: (panel as HTMLElement).innerText,
      }));
      return (
        outcome.proposals.length > 0 ||
        outcome.text.includes(NONE_FREE) ||
        outcome.text.includes(CLOSED)
      );
    })
    .toBe(true);
  for (const proposal of outcome.proposals) {
    expect(proposal).toMatch(/^\p{Lu}\p{L}+ \p{Lu}/u);
    expect(proposal).toMatch(/Start \d\d:\d\d UTC, end \d\d:\d\d UTC/);
    expect(proposal).toMatch(/\d+ min drive before/);
    expect(proposal).toMatch(
      /From current position|After previous job|From base/,
    );
  }
  expect(await fitsTheScreen(page)).toBe(true);
  if (outcome.proposals.length > 0) {
    // On a wide screen the side column scrolls by itself.
    await openJobs(page).evaluate((panel) =>
      panel.querySelector('#slots')?.scrollIntoView({ block: 'nearest' }),
    );
    await page.screenshot({
      path: `test-results/screenshots/demo-${testInfo.project.name}.png`,
      fullPage: true,
    });
  }

  const fixwell = await names(page).allInnerTexts();
  const harbourline = page.getByRole('button', { name: 'Harbourline Repairs' });
  await harbourline.click();
  await expect(harbourline).toHaveAttribute('aria-pressed', 'true');
  await expect(state(page)).toHaveText('Live', { timeout: 10_000 });
  await expect(markers(page)).toHaveCount(3);
  await expect(names(page)).toHaveCount(3);
  await expect(proposals(page)).toHaveCount(0);
  for (const name of fixwell) {
    await expect(page.locator('body')).not.toContainText(name.split(' ')[0]!);
  }

  expect(await fitsTheScreen(page)).toBe(true);
  // The token stays in memory.
  expect(
    await page.evaluate(() => localStorage.length + sessionStorage.length),
  ).toBe(0);
  expect(await page.context().cookies()).toEqual([]);
  expect(watched.foreignRequests).toEqual([]);
  // The tile server refuses requests that do not say which site they are for.
  expect(watched.tileReferers.length).toBeGreaterThan(0);
  expect(new Set(watched.tileReferers)).toEqual(
    new Set([`${new URL(baseURL!).origin}/`]),
  );
  // The browser itself logs a refused request: the job was taken in between.
  const problems = (await watched.problems()).filter(
    (problem) =>
      !(outcome.text.includes(CLOSED) && problem.includes('status of 409')),
  );
  expect(problems).toEqual([]);
});

test('starts over after a data reset and renews its token in time', async ({
  page,
  baseURL,
}) => {
  const watched = await watch(page, baseURL!);
  // The first token is made to look about to expire. The renewal gets the same
  // one back, which spares the limit on new tokens.
  let requests = 0;
  let issued: { token: string; expiresAt: string; company: string };
  await page.route('**/demo/token', async (route) => {
    requests += 1;
    if (requests > 1) return route.fulfill({ status: 201, json: issued });
    const response = await route.fetch();
    issued = (await response.json()) as typeof issued;
    const soon = Date.parse(response.headers()['date']!) + 64_000;
    await route.fulfill({
      response,
      json: { ...issued, expiresAt: new Date(soon).toISOString() },
    });
  });
  // Passes the socket through, and can add a message of its own.
  let inject: (message: string) => void = () => {};
  let sockets = 0;
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    sockets += 1;
    socket.connectToServer();
    inject = (message) => socket.send(message);
  });

  await page.goto('/demo/');
  await expect(state(page)).toHaveText('Live', { timeout: 10_000 });
  await expect.poll(() => requests, { timeout: 10_000 }).toBe(2);
  await expect.poll(() => sockets).toBe(2);
  await expect(state(page)).toHaveText('Live', { timeout: 10_000 });

  // A job change that cannot come from the server, so it is surely cleared.
  inject(
    '42/tracking,["job.status_changed",{"job":{"id":"x","reference":"<b>FW-0</b>","status":"COMPLETED","technicianId":null},"at":"2000-01-01T00:00:00.000Z"}]',
  );
  const activity = page.locator('#activity');
  await expect(activity).toContainText('<b>FW-0</b>');
  inject('42/tracking,["tracking.reset",{"at":"2000-01-01T00:00:01.000Z"}]');

  await expect(page.getByText('Demo data was reset')).toBeVisible();
  await expect(activity).not.toContainText('FW-0');
  await expect.poll(() => sockets).toBe(3);
  await expect(state(page)).toHaveText('Live', { timeout: 10_000 });
  await expect.poll(() => markers(page).count()).toBeGreaterThanOrEqual(8);
  await expect(page.getByText('Demo data was reset')).toBeHidden({
    timeout: 10_000,
  });
  expect(requests).toBe(2);
  expect(await watched.problems()).toEqual([]);

  // Jobs that only this page knows about, with scripted answers for their slots.
  const change = (id: string, reference: string, status: string) =>
    inject(
      `42/tracking,["job.status_changed",${JSON.stringify({
        job: { id, reference, status, technicianId: null },
        at: '2000-01-01T00:00:02.000Z',
      })}]`,
    );
  const slot = {
    technician: { id: 't', name: '<i>Ada Nobody</i>' },
    start: '2000-01-02T14:35:00.000Z',
    end: '2000-01-02T15:20:00.000Z',
    driveMinutesBefore: 12,
    comingFrom: 'BASE',
  };
  const found = (slots: unknown[]) => ({
    status: 200,
    json: { estimated: true, slots },
  });
  const answers = [
    { status: 409, json: {} },
    { status: 429, json: {} },
    { status: 401, json: {} },
    found([slot]),
    found([]),
  ];
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/jobs/*/slots?limit=3', async (route) => {
    if (route.request().url().includes('/jobs/slow/')) {
      await held;
      // The page has given up on it by now.
      return route.fulfill(found([slot])).catch(() => {});
    }
    return route.fulfill(answers.shift()!);
  });
  change('mine', 'ZZ-9001', 'UNASSIGNED');
  change('slow', 'ZZ-9002', 'ASSIGNED');
  const mine = jobRows(page).filter({ hasText: 'ZZ-9001' });
  const choose = page.getByRole('button', {
    name: 'Propose slots for ZZ-9001',
  });
  await expect(mine).toContainText('Unassigned');
  await choose.click();
  await expect(choose).toHaveAttribute('aria-expanded', 'true');
  await expect(mine.getByText(CLOSED)).toBeVisible();

  await mine.getByRole('button', { name: 'Refresh' }).click();
  await expect(mine.getByText('Too many requests.')).toBeVisible();
  // A refused token is replaced once, without the visitor noticing.
  await mine.getByRole('button', { name: 'Try again' }).click();
  await expect(proposals(page)).toHaveText([
    /2 Jan.*<i>Ada Nobody<\/i>|<i>Ada Nobody<\/i>.*2 Jan/,
  ]);
  await expect(proposals(page)).toContainText('Start 14:35 UTC, end 15:20 UTC');
  await expect(proposals(page)).toContainText('12 min drive before');
  await expect(proposals(page)).toContainText('From base');
  await expect(mine.getByText('Drive times are estimates.')).toBeVisible();
  expect(requests).toBe(3);

  // The answer for a job that is no longer chosen is ignored.
  await page.getByRole('button', { name: 'Propose slots for ZZ-9002' }).click();
  await expect(choose).toHaveAttribute('aria-expanded', 'false');
  await expect(
    openJobs(page).getByText('Looking for free slots'),
  ).toBeVisible();
  await choose.click();
  await expect(mine.getByText(NONE_FREE)).toBeVisible();
  release();
  await expect(proposals(page)).toHaveCount(0);

  change('mine', 'ZZ-9001', 'EN_ROUTE');
  await expect(mine).toHaveCount(0);
  await expect(openJobs(page).getByText(CLOSED)).toBeVisible();
  await expect(openJobs(page).getByRole('heading')).toBeFocused();

  inject('42/tracking,["tracking.reset",{"at":"2000-01-01T00:00:03.000Z"}]');
  await expect(jobRows(page).filter({ hasText: 'ZZ-9002' })).toHaveCount(0);
  await expect(openJobs(page).getByText(CLOSED)).toBeHidden();
  // Only the refused requests, which the browser logs by itself.
  expect(
    (await watched.problems()).filter(
      (problem) => !/status of (401|409|429)/.test(problem),
    ),
  ).toEqual([]);
});

test('keeps working when the map tiles cannot be loaded', async ({
  page,
  baseURL,
}) => {
  await watch(page, baseURL!);
  // Registered later, so it wins over the stub.
  await page.route(`${TILES}**`, (route) => route.abort());
  await page.goto('/demo/');
  await expect(state(page)).toHaveText('Live', { timeout: 10_000 });
  await expect.poll(() => markers(page).count()).toBeGreaterThanOrEqual(8);
  await expect(names(page).first()).toBeVisible();
});

for (const [status, says] of [
  [404, 'The demo is not enabled on this server.'],
  [429, 'Too many requests.'],
] as const) {
  test(`says so when the token request answers ${status}`, async ({ page }) => {
    await page.route('**/demo/token', (route) =>
      route.fulfill({ status, json: { statusCode: status } }),
    );
    await page.goto('/demo/');
    await expect(state(page)).toHaveText('Signed out');
    await expect(page.getByText(says)).toBeVisible();
  });
}

// Looked for in the markup: a browser driven with scripting off still parses
// the page as if it were on, so `<noscript>` never shows here.
test('has a message for a browser without JavaScript', async ({ request }) => {
  const page = await (await request.get('/demo/')).text();
  expect(page).toMatch(/<noscript>[^]*needs JavaScript[^]*<\/noscript>/);
});
