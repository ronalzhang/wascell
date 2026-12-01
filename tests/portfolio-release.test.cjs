const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createStaffStore } = require('../lib/staff-store');

let child;
let baseUrl;
let runtimeDir;
let salesOneId;
const archivedQuote = { show: true, amounts: { JPY: { min: 41000, tax: 'unspecified' } } };

test.before(async () => {
    runtimeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wascell-admin-integration-'));
    const businessDir = path.join(runtimeDir, 'business');
    await fs.mkdir(businessDir);
    const mediaDir = path.join(runtimeDir, 'program-media');
    await fs.mkdir(mediaDir);
    const clipFixture = Buffer.alloc(96);
    clipFixture.write('ftyp', 4);
    await fs.writeFile(path.join(mediaDir, 'vpt-repair-original.mp4'), clipFixture);
    await fs.writeFile(path.join(mediaDir, 'vpt-zh-cn.vtt'),
        'WEBVTT\n\n00:00.000 --> 00:01.000\n第一步\n\n00:01.000 --> 00:02.000\n第二步\n\n' +
        '00:02.000 --> 00:03.000\n第三步\n\n00:03.000 --> 00:04.000\n第四步\n');
    await fs.writeFile(path.join(businessDir, 'business-config.json'), JSON.stringify({
        programPricing: { revision: 0, show: false, currency: 'JPY', quotes: { 'basic-checkup': archivedQuote } },
    }));
    const integrationStaff = createStaffStore({ dataDir: path.join(runtimeDir, 'staff') });
    salesOneId = (await integrationStaff.createSales({
        username: 'sales.integration',
        displayName: '集成销售',
        password: 'Sales-Integration-2026',
    })).id;
    const port = 41000 + (process.pid % 1000);
    baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ['app.js'], {
        cwd: path.resolve(__dirname, '..'),
        env: {
            ...process.env,
            PORT: String(port),
            NODE_ENV: 'test',
            ADMIN_PASSWORD: 'integration-password',
            ADMIN_SESSION_SECRET: 'integration-session-secret',
            ADVISOR_DATA_DIR: path.join(runtimeDir, 'data'),
            ADVISOR_UPLOAD_DIR: path.join(runtimeDir, 'uploads'),
            STAFF_DATA_DIR: path.join(runtimeDir, 'staff'),
            BUSINESS_DATA_DIR: businessDir,
            KNOWLEDGE_DATA_DIR: path.join(runtimeDir, 'knowledge'),
            SERVICE_CASE_DATA_DIR: path.join(runtimeDir, 'service-cases'),
            TRAFFIC_STATS_FILE: path.join(runtimeDir, 'traffic.json'),
            TRAFFIC_LOG_FILE: path.join(runtimeDir, 'access.log'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    let lastError;
    for (let attempt = 0; attempt < 40; attempt += 1) {
        try {
            const response = await fetch(`${baseUrl}/`);
            if (response.ok) return;
        } catch (error) {
            lastError = error;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw lastError || new Error('test server did not start');
});

test.after(async () => {
    if (child?.exitCode === null && child.signalCode === null) {
        const stopped = once(child, 'exit');
        child.kill('SIGTERM');
        await stopped;
    }
    if (runtimeDir) await fs.rm(runtimeDir, { recursive: true, force: true });
});

test('the public VPT clip supports seeking and serves its Chinese captions', async () => {
    const { publishedProgramMedia } = await import('../portfolio-program-media.mjs');
    const media = publishedProgramMedia['vital-pulp-preservation'].video;
    assert.equal(media.chapters.length, 4);
    const clip = await fetch(baseUrl + media.src, { headers: { range: 'bytes=0-63' } });
    assert.equal(clip.status, 206);
    assert.match(clip.headers.get('content-type'), /^video\/mp4\b/);
    assert.match(clip.headers.get('content-range'), /^bytes 0-63\/\d+$/);
    assert.equal(Buffer.from(await clip.arrayBuffer()).toString('ascii', 4, 8), 'ftyp');
    const captions = await fetch(baseUrl + media.captionsSrc);
    assert.equal(captions.status, 200);
    assert.match(captions.headers.get('content-type'), /^text\/vtt\b/);
    assert.equal((await captions.text()).match(/-->/g).length, 4);
    assert.equal((await fetch(baseUrl + '/_review-media/manifest.json')).status, 404);
});

test('program price controls authorize the owner and expose only the selected published quote', async () => {
    const publicUrl = `${baseUrl}/api/public/programs`;
    const settingsUrl = `${baseUrl}/api/owner/program-prices`;
    const before = await fetch(publicUrl);
    assert.equal(before.status, 200);
    const original = await before.json();
    assert.equal(original.programs.length, 13);
    assert.equal(original.programs[0].title, '自体间充质干细胞');
    assert.deepEqual(original.programs.filter(program => program.early).map(program => program.id),
        ['vital-pulp-preservation', 'dental-pulp-regeneration', 'hair-follicle']);
    assert.ok(original.programs.every(program => !Object.hasOwn(program, 'source')));
    assert.deepEqual(original.consultationOptions.map(({ id }) => id),
        [...original.programs.map(({ id }) => id), 'turkey-inquiry', 'ukraine-inquiry']);
    assert.equal(original.programs.some((program) => Object.hasOwn(program, 'quote')), false);
    assert.equal((await fetch(settingsUrl)).status, 401);

    const headers = { 'content-type': 'application/json' };
    const sales = await fetch(`${baseUrl}/api/sales/login`, {
        method: 'POST', headers,
        body: JSON.stringify({ username: 'sales.integration', password: 'Sales-Integration-2026' }),
    });
    assert.equal((await fetch(settingsUrl, { headers: { cookie: sales.headers.get('set-cookie') } })).status, 403);

    const owner = await fetch(`${baseUrl}/api/owner/login`, {
        method: 'POST', headers,
        body: JSON.stringify({ password: 'integration-password' }),
    });
    headers.cookie = owner.headers.get('set-cookie');
    const existing = await fetch(settingsUrl, { headers });
    assert.equal(existing.status, 200);
    const initial = await existing.json();
    assert.deepEqual(initial.programs.map(({ id }) => id), original.programs.map(({ id }) => id));
    assert.equal(Object.hasOwn(initial.pricing.quotes, 'basic-checkup'), false);
    const pricing = {
        revision: initial.pricing.revision, show: true, currency: 'JPY',
        quotes: {
            'periodontal-regeneration': {
                show: true, amounts: {
                    JPY: { min: 3300000, tax: 'inclusive' },
                    USD: { min: 22000.55, tax: 'exclusive' },
                },
            },
        },
    };
    const update = (next) => fetch(settingsUrl, {
        method: 'PATCH', headers, body: JSON.stringify({ pricing: next, reason: '验证项目报价' }),
    });
    const saved = await update(pricing);
    assert.equal(saved.status, 200);
    let active = await (await fetch(publicUrl)).json();
    const dental = (catalog) => catalog.programs.find((program) => program.id === 'periodontal-regeneration');
    assert.deepEqual(dental(active).quote, { currency: 'JPY', min: 3300000, tax: 'inclusive' });
    assert.ok(!JSON.stringify(active).includes('22000.55'));
    const catalogPage = await (await fetch(baseUrl + '/portfolio/projects?group=oral-hair')).text();
    assert.match(catalogPage, /3,300,000 日元/);
    assert.doesNotMatch(catalogPage, /22000\.55|basic-checkup/);
    const stored = JSON.parse(await fs.readFile(path.join(runtimeDir, 'business', 'business-config.json'), 'utf8'));
    assert.deepEqual(stored.programPricing.quotes['basic-checkup'], archivedQuote);
    assert.equal((await update(pricing)).status, 409);

    pricing.revision++;
    pricing.currency = 'CNY';
    assert.equal((await update(pricing)).status, 200);
    active = await (await fetch(publicUrl)).json();
    assert.equal(Object.hasOwn(dental(active), 'quote'), false);

    pricing.revision++;
    pricing.currency = 'USD';
    pricing.show = false;
    assert.equal((await update(pricing)).status, 200);
    active = await (await fetch(publicUrl)).json();
    assert.equal(Object.hasOwn(dental(active), 'quote'), false);
});

test('portfolio routes load and a selected project stays attached to a consultation', async () => {
    for (const route of ['/', '/portfolio', '/portfolio/projects', '/portfolio/assessment', '/portfolio/arrangements']) {
        const response = await fetch(baseUrl + route);
        assert.equal(response.status, 200);
        assert.match(await response.text(), /查看项目与费用/);
    }
    const legacy = await fetch(baseUrl + '/flagship-journey');
    const catalogHtml = await (await fetch(baseUrl + '/portfolio/projects?group=oral-hair')).text();
    assert.equal((catalogHtml.match(/class="program-item/g) || []).length, 4);
    assert.match(catalogHtml, /data-initial-group="oral-hair"/);
    assert.match(catalogHtml, /id="portfolioCatalogSeed"/);
    assert.doesNotMatch(catalogHtml, /基础体检/);
    for (const id of ['autologous-stem-cells', 'vital-pulp-preservation', 'dental-pulp-regeneration']) {
        const detail = await fetch(baseUrl + '/portfolio/projects/' + id);
        assert.equal(detail.status, 200);
        assert.match(await detail.text(), /id="programPage"/);
    }
    assert.equal((await fetch(baseUrl + '/portfolio/projects/unknown-project')).status, 404);
    const retired = await fetch(baseUrl + '/portfolio/projects/basic-checkup', { redirect: 'manual' });
    assert.equal(retired.status, 302);
    assert.equal(retired.headers.get('location'), '/portfolio/projects');
    assert.equal(legacy.status, 200);
    assert.match(await legacy.text(), /periodSheet/);
    const published = await (await fetch(baseUrl + '/api/public/program-periods')).json();
    assert.ok(published.periods.length >= 5);
    for (const period of published.periods) {
        assert.equal(period.href, '/' + period.id);
        const page = await fetch(baseUrl + period.href);
        assert.equal(page.status, 200);
        assert.match(await page.text(), new RegExp('data-period-id="' + period.id + '"'));
    }
    const body = new FormData();
    body.set('name', '本地测试');
    body.set('contact', 'test-contact');
    body.set('submissionKey', 'portfolio-test-request');
    body.set('portfolio', '1');
    body.set('programId', 'hair-follicle');
    body.set('reportStatus', 'incomplete');
    const applicationUrl = baseUrl + '/api/advisor-applications';
    assert.equal((await fetch(applicationUrl, { method: 'POST', body })).status, 400);
    body.set('contactConsent', 'yes');
    body.set('programLabel', 'ignored-client-label');
    const application = await fetch(applicationUrl, { method: 'POST', body });
    assert.equal(application.status, 201);
    const { orderId } = await application.json();
    const owner = await fetch(`${baseUrl}/api/owner/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'integration-password' }),
    });
    const response = await fetch(`${baseUrl}/api/owner/applications/${orderId}`, {
        headers: { cookie: owner.headers.get('set-cookie') },
    });
    const order = await response.json();
    assert.equal(order.programId, 'hair-follicle');
    assert.equal(order.reportStatus, 'incomplete');
    assert.equal(order.contactConsent, true);
    assert.equal(order.programLabel, '自体毛囊细胞方案');
    assert.equal(order.source.page, '/portfolio');

    body.set('programId', 'periodontal-regeneration');
    assert.equal((await fetch(applicationUrl, { method: 'POST', body })).status, 409);

    const assigned = await fetch(baseUrl + '/api/owner/customers/' + orderId + '/assignment', {
        method: 'PATCH',
        headers: { cookie: owner.headers.get('set-cookie'), 'content-type': 'application/json' },
        body: JSON.stringify({ salesId: salesOneId }),
    });
    assert.equal(assigned.status, 200);
    const sales = await fetch(baseUrl + '/api/sales/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'sales.integration', password: 'Sales-Integration-2026' }),
    });
    const salesResponse = await fetch(baseUrl + '/api/sales/customers/' + orderId, {
        headers: { cookie: sales.headers.get('set-cookie') },
    });
    assert.equal(salesResponse.status, 200);
    const customer = await salesResponse.json();
    assert.equal(customer.programLabel, '自体毛囊细胞方案');
    assert.equal(customer.reportStatus, 'incomplete');
    assert.equal(customer.contactConsent, undefined);

    for (const [id, title] of [['turkey-inquiry', '土耳其跨境咨询'], ['ukraine-inquiry', '乌克兰跨境咨询']]) {
        body.set('programId', id);
        body.set('submissionKey', 'portfolio-test-' + id);
        const regional = await fetch(applicationUrl, { method: 'POST', body });
        assert.equal(regional.status, 201);
        const { orderId: regionalOrderId } = await regional.json();
        const stored = await (await fetch(baseUrl + '/api/owner/applications/' + regionalOrderId, {
            headers: { cookie: owner.headers.get('set-cookie') },
        })).json();
        assert.equal(stored.programId, id);
        assert.equal(stored.programLabel, title);
    }
    body.set('programId', 'basic-checkup');
    body.set('submissionKey', 'portfolio-test-retired');
    assert.equal((await fetch(applicationUrl, { method: 'POST', body })).status, 400);
});
