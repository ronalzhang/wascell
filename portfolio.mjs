import { catalogFilters, catalogRows, catalogSelection, escapeHtml, programHref, projectHref, quoteAmount } from './portfolio-catalog-view.mjs';

const $ = (selector, root = document) => root.querySelector(selector);
const viewTitles = { projects: '项目与费用', assessment: '评估流程', arrangements: '跨境安排' };
const pagePath = location.pathname.replace(/\/$/, '').split('/').at(-1);
const programMatch = location.pathname.match(/^\/portfolio\/projects\/([a-z0-9-]+)\/?$/);
const page = programMatch ? 'program' : Object.hasOwn(viewTitles, pagePath) ? pagePath : 'home';
const dialog = $('#advisorDialog');
const form = $('#programAdvisorForm');
const periodField = $('#consultPeriodField');
const pendingPeriodCopy = '期次待确认，可先咨询流程。';
const regionStatus = {
    active: '可咨询安排',
    connecting: '对接准备中',
    preparing: '筹备中',
};

document.body.dataset.view = page;
for (const view of document.querySelectorAll('[data-page]')) view.hidden = view.dataset.page !== page;
if (page !== 'home') {
    const nav = page === 'program' ? 'projects' : page;
    document.title = viewTitles[nav] + ' · ARKSOMA';
    $('.site-nav [data-nav="' + nav + '"]').setAttribute('aria-current', 'page');
}

async function requestJson(url, options) {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(body?.message || '暂时无法连接，请稍后重试。');
    return body;
}

let catalogRequest;
try {
    const catalogSeed = $('#portfolioCatalogSeed');
    if (catalogSeed) catalogRequest = Promise.resolve(JSON.parse(catalogSeed.textContent));
} catch {
    // Fall back to the API if a cached shell has an invalid seed.
}
function getCatalog() {
    catalogRequest ??= requestJson('/api/public/programs', { cache: 'no-store' }).catch(() => {
        catalogRequest = undefined;
        return null;
    });
    return catalogRequest;
}
let periodsRequest;
function getPeriods() {
    periodsRequest ??= requestJson('/api/public/program-periods', { cache: 'no-store' })
        .then(({ periods }) => periods)
        .catch(() => null);
    return periodsRequest;
}

function showPeriodList(root, periods) {
    if (!root) return;
    const available = (periods || []).filter(({ closed }) => !closed);
    if (!available.length) {
        root.innerHTML = '<p class="period-label">' + pendingPeriodCopy + '</p>';
        return;
    }
    const items = available.map(({ label }) =>
        '<li><span>' + escapeHtml(label) + '</span><small>可登记意向</small></li>').join('');
    root.innerHTML = '<p class="period-label">近期意向期次，接诊日期由机构确认。</p>' +
        '<ul class="period-items">' + items + '</ul>';
}

function programStatus(program) {
    if (program.pendingIntake) return '接诊待确认';
    return program.early ? '可登记评估意向' : '可咨询';
}

function quoteMarkup(program) {
    const help = '<details class="quote-help"><summary aria-label="费用说明">?</summary>' +
        '<p>报价按项目所列单位计费。方案范围、税费和包含项以书面报价确认。</p></details>';
    if (!program.quote) {
        return '<div class="price-summary"><div class="price-heading"><strong>费用待确认</strong>' + help +
            '</div><small>评估后提供书面费用明细</small></div>';
    }
    const taxLabel = { inclusive: '含税参考', exclusive: '未税参考', unspecified: '税费待确认' }[program.quote.tax];
    const billing = { 牙: '每牙', 次: '每次', 方案: '每套方案', '6 次': '按 6 次计价' }[program.billing] || program.billing;
    return '<div class="price-summary"><div class="price-heading"><strong>' + escapeHtml(quoteAmount(program.quote)) +
        '</strong>' + help + '</div><small>' + escapeHtml(billing) + ' · ' + taxLabel +
        ' · 以书面报价为准</small></div>';
}

function detailSections(program) {
    const fit = program.fit ? '<p>' + escapeHtml(program.fit) + '</p>' : '';
    const included = program.included ? '<p>' + escapeHtml(program.included) + '</p>' : '';
    const steps = (program.steps || []).map((step) => '<li>' + escapeHtml(step) + '</li>').join('');
    return (fit || included
        ? '<details class="disclosure"><summary>适合咨询与方案范围</summary>' + fit + included + '</details>'
        : '') +
        (steps ? '<details class="disclosure"><summary>评估与服务流程</summary><ol>' + steps + '</ol></details>' : '') +
        (program.featured
            ? '<details class="disclosure"><summary>近期赴日与期次</summary><div data-period-list><p>正在核对近期档期…</p></div>' +
                '<a class="text-link" href="/portfolio/arrangements#travelTitle">查看赴日协调流程</a></details>'
            : '');
}

function renderDetail(program, group, regionName) {
    const target = $('#program');
    const summary = program.featured
        ? '<dl class="program-facts"><div><dt>参考安排</dt><dd>两次赴日</dd></div>' +
            '<div><dt>方案包含</dt><dd><a class="inline-link" href="' + projectHref({ project: 'blood-panel-120' }) + '">120 项血液检测</a></dd></div></dl>'
        : '<p class="description">' + escapeHtml(program.summary || '为正式评估补充所需体检资料。') + '</p>';
    target.hidden = false;
    target.classList.add('paper');
    target.innerHTML =
        '<a class="text-link mobile-back" href="' + projectHref({ group }) + '">返回项目列表</a>' +
        '<p class="program-status">' + escapeHtml([regionName, programStatus(program)].filter(Boolean).join(' · ')) +
        (program.early ? ' <span class="new-program">2026 新项目</span>' : '') + '</p>' +
        '<h2><a class="program-title-link" href="' + programHref(program.id) + '">' + escapeHtml(program.title) + '</a></h2>' + summary + quoteMarkup(program) +
        (program.featured ? '<div class="program-period"><p class="period-label" data-period-summary>' + pendingPeriodCopy + '</p></div>' : '') +
        '<button class="button button-primary" type="button" data-advisor="' + escapeHtml(program.id) +
        '" data-program-title="' + escapeHtml(program.title) + '">' + (program.early && !program.pendingIntake ? '登记评估意向' : '先咨询这项方案') + '</button>' +
        '<a class="text-link detail-read-link" href="' + programHref(program.id) + '">查看完整详情<i class="chevron" aria-hidden="true"></i></a>' +
        '<small class="consult-caption">首次咨询无需上传报告，预约另行确认</small>' +
        '<div class="detail-sections">' + detailSections(program) + '</div>';
    if (program.featured) {
        const periodsRoot = $('[data-period-list]', target);
        const periodSummary = $('[data-period-summary]', target);
        getPeriods().then((periods) => {
            if (!periodsRoot.isConnected) return;
            showPeriodList(periodsRoot, periods);
            if (periods?.some(({ closed }) => !closed)) {
                periodSummary.textContent = '近期可登记意向，接诊日期由机构确认。';
            }
        });
    }
}

async function renderProjects() {
    const view = $('#projectsView');
    const content = $('#catalogContent');
    const filters = $('#catalogFilters');
    const list = $('#catalogList');
    const detail = $('#program');
    const data = await getCatalog();
    content.setAttribute('aria-busy', 'false');
    if (!data) {
        list.innerHTML = '<div><p role="alert">暂时无法加载项目。</p><button type="button" class="button button-outline" id="retryCatalog">重新加载</button></div>';
        $('#retryCatalog').addEventListener('click', renderProjects, { once: true });
        return;
    }

    const { groups, programs: catalog, regions } = data;
    if (!filters.children.length) filters.innerHTML = catalogFilters(groups);
    let currentGroup = list.dataset.initialGroup;
    let currentProject;
    function displayLocation({ moveFocus = false, scrollToDetail = false } = {}) {
        const { selected, group } = catalogSelection(data, new URLSearchParams(location.search));
        const narrow = matchMedia('(max-width: 413px)').matches;
        if (group !== currentGroup) {
            list.innerHTML = catalogRows(catalog, group);
            list.scrollTop = 0;
            currentGroup = group;
        }
        for (const link of filters.querySelectorAll('[data-group]')) {
            if (link.dataset.group === group) link.setAttribute('aria-current', 'true');
            else link.removeAttribute('aria-current');
        }
        for (const link of list.querySelectorAll('[data-project]')) {
            if (link.dataset.project === selected?.id) link.setAttribute('aria-current', 'true');
            else link.removeAttribute('aria-current');
        }
        content.classList.toggle('has-detail', Boolean(selected));
        view.classList.toggle('catalog-ready', Boolean(selected));
        if (selected && selected.id !== currentProject) {
            renderDetail(selected, group, regions.find(({ id }) => id === selected.region)?.label || '');
        } else if (!selected) {
            detail.hidden = true;
            detail.replaceChildren();
        }
        currentProject = selected?.id;
        if (selected && (scrollToDetail || narrow)) {
            if (moveFocus || narrow) detail.focus({ preventScroll: true });
            detail.scrollIntoView({ block: 'start' });
        } else if (moveFocus) {
            const focusTarget = selected ? detail : $('[aria-current]', filters);
            focusTarget?.focus({ preventScroll: true });
            if (!selected) filters.scrollIntoView({ block: 'nearest' });
        }
    }

    displayLocation({ scrollToDetail: location.hash === '#program' });
    document.addEventListener('click', (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest('a[href]');
        if (!link || link.target || link.hasAttribute('download')) return;
        const url = new URL(link.href);
        if (url.origin !== location.origin || url.pathname !== '/portfolio/projects') return;
        event.preventDefault();
        if (url.href === location.href) return;
        const returning = link.classList.contains('mobile-back');
        history.pushState(null, '', url);
        displayLocation({ moveFocus: returning || event.detail === 0 });
    });
    window.addEventListener('popstate', () => displayLocation());
    content.dataset.interactive = 'true';
}

async function updateConsultPeriods() {
    const period = form.elements.periodId;
    const current = period.value;
    periodField.hidden = true;
    period.disabled = true;
    if (form.elements.programId.value !== 'autologous-stem-cells') {
        period.replaceChildren();
        return;
    }
    const version = popupVersion;
    const options = (await getPeriods() || []).filter(({ closed }) => !closed);
    if (version !== popupVersion || form.elements.programId.value !== 'autologous-stem-cells') return;
    period.replaceChildren(new Option('由顾问协助协调期次', ''),
        ...options.map(({ id, label }) => new Option(label, id, false, id === current)));
    periodField.hidden = options.length === 0;
    period.disabled = periodField.hidden;
}

let consultationAttempt;
let popupVersion = 0;
let consultationSubmitting = false;
const reportStatus = $('#consultStatus');
function newConsultId() {
    return crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
}

async function showAdvisor(programId = '') {
    const version = ++popupVersion;
    const success = $('#advisorReceived');
    if (!success.hidden) form.reset();
    success.hidden = true;
    $('#advisorFields').hidden = false;
    reportStatus.textContent = '';
    $('.advisor-extras').open = false;
    const select = form.elements.programId;
    const button = $('button[type="submit"]', form);
    select.replaceChildren(new Option('正在读取项目…', ''));
    select.disabled = true;
    button.disabled = true;
    periodField.hidden = true;
    form.elements.periodId.disabled = true;
    if (!dialog.open) dialog.showModal();
    const data = await getCatalog();
    if (version !== popupVersion || !dialog.open) return;
    if (!data) {
        reportStatus.textContent = '项目暂时无法加载，请关闭后重试。';
        return;
    }
    select.replaceChildren(new Option('请选择项目或地区', ''),
        ...data.consultationOptions.map(({ id, title }) => new Option(title, id, false, id === programId)));
    select.disabled = false;
    button.disabled = false;
    updateConsultPeriods();
}

document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-advisor]');
    if (trigger) showAdvisor(trigger.dataset.advisor);
});
dialog.addEventListener('cancel', event => {
    if (consultationSubmitting) event.preventDefault();
});
for (const closeForm of dialog.querySelectorAll('form[method="dialog"]')) {
    closeForm.addEventListener('submit', event => {
        if (consultationSubmitting) event.preventDefault();
    });
}
dialog.addEventListener('close', () => { popupVersion++; });
form.elements.programId.addEventListener('change', updateConsultPeriods);
form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('button[type="submit"]', form);
    if (button.disabled) return;
    consultationSubmitting = true;
    button.disabled = true;
    const closeButton = dialog.querySelector('form[method="dialog"] button');
    closeButton.disabled = true;
    reportStatus.textContent = '正在提交…';
    const body = new FormData(form);
    body.set('portfolio', '1');
    const payload = JSON.stringify([...body]);
    const version = popupVersion;
    if (consultationAttempt?.payload !== payload) consultationAttempt = { payload, key: newConsultId() };
    body.set('submissionKey', consultationAttempt.key);
    try {
        const response = await requestJson('/api/advisor-applications', { method: 'POST', body, signal: AbortSignal.timeout?.(15000) });
        consultationAttempt = undefined;
        if (popupVersion !== version) return;
        $('#advisorFields').hidden = true;
        $('#advisorReference').textContent = '意向编号 ' + response.orderId;
        $('#advisorReceived').hidden = false;
        $('#advisorReceived button').focus();
    } catch (error) {
        if (popupVersion === version) {
            reportStatus.textContent = error.name === 'TimeoutError' ? '提交等待超时，请重试以获取同一笔回执。' : error.message;
        }
    } finally {
        consultationSubmitting = false;
        closeButton.disabled = false;
        button.disabled = false;
    }
});

$('[data-site-info]').addEventListener('click', () => $('#siteInfoDialog').showModal());
$('[data-site-year]').textContent = new Date().getFullYear();

function observeSections(root) {
    const desktop = matchMedia('(min-width: 900px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    if (!desktop.matches || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.replace('section-pending', 'section-entered');
            observer.unobserve(entry.target);
        }
    }, { rootMargin: '0px 0px -36px' });
    for (const section of root.querySelectorAll('[data-reveal]')) {
        if (section.getBoundingClientRect().top <= innerHeight || section.closest('details')) continue;
        section.classList.add('section-pending');
        observer.observe(section);
    }
}

if (page === 'projects') renderProjects();
if (page !== 'program') {
    const activeView = $('[data-page="' + page + '"]');
    requestAnimationFrame(() => observeSections(activeView));
}
if (page === 'program') {
    const root = $('#programPage');
    const catalog = getCatalog();
    import('./portfolio-project.mjs')
        .then(({ renderProgramPage }) => renderProgramPage(root, programMatch[1], catalog, { programStatus, quoteMarkup, observeSections }))
        .catch(() => {
            root.innerHTML = '<div class="content interior"><h1>项目详情暂不可用</h1>' +
                '<a class="text-link" href="/portfolio/projects">返回项目目录</a></div>';
        });
}
if (page === 'arrangements') {
    getPeriods().then((periods) => showPeriodList($('#arrangementPeriods'), periods));
    getCatalog().then((data) => {
        const notes = {
            jp: '可咨询接诊评估、赴日协调与回国随访。具体方案和日期由接诊机构确认。',
            tr: '正在准备服务对接，可先了解接诊方向及评估资料。具体项目、费用和开放时间详询顾问。',
            ua: '目前处于筹备阶段。服务范围及开放时间详询顾问。',
        };
        $('#destinationList').innerHTML = data?.regions.map(({ id, label, status, inquiryId }) =>
            '<details class="disclosure' + (status === 'active' ? ' active-region' : '') + '"><summary><strong>' +
            escapeHtml(label) + '</strong><small>' + escapeHtml(regionStatus[status] || '待确认') +
            '</small></summary><p>' + escapeHtml(notes[id] || '具体安排待确认。') + '</p>' +
            (inquiryId ? '<button class="text-link plain-button region-inquiry" type="button" data-advisor="' +
                escapeHtml(inquiryId) + '">详询顾问<i class="chevron" aria-hidden="true"></i></button>' : '') + '</details>'
        ).join('') || '<p>暂时无法读取地区进度。你可以先联系顾问。</p>';
    });
}
