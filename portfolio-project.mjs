import { programDetails } from './portfolio-detail-copy.mjs';
import { escapeHtml, programHref } from './portfolio-catalog-view.mjs';
import { publishedProgramMedia } from './portfolio-program-media.mjs';

const $ = (selector, root = document) => root.querySelector(selector);

const EXPLANATION_ART = {
    lab: ['lab', '细胞制备环境示意'],
    spine: ['spine', '脊柱与神经结构示意'],
    'blood-test': ['blood', '实验室血液样本示意'],
    imaging: ['imaging', '磁共振检查环境示意'],
    periodontal: ['periodontal', '牙根周围支持组织示意'],
    hair: ['hair', '头皮与毛囊结构示意'],
};

function notesMarkup(notes) {
    return notes.map(([label, value]) =>
        '<div><h3>' + escapeHtml(label) + '</h3><p>' + escapeHtml(value) + '</p></div>').join('');
}

function illustrationMarkup(key) {
    if (!key) return '';
    const [asset, label] = EXPLANATION_ART[key];
    return '<figure class="detail-explanation-art"><img src="/imgs/arksoma/detail-' + asset +
        '.webp" alt="' + label + '" width="508" height="508" loading="lazy" decoding="async"><figcaption>' +
        label + ' · 原创示意</figcaption></figure>';
}

function feeTable(article) {
    const rows = article.fees.map(([label, status, scope]) =>
        '<tr><th scope="row">' + escapeHtml(label) + '</th><td><strong>' + escapeHtml(status) +
        '</strong><p>' + escapeHtml(scope) + '</p></td></tr>').join('');
    return '<table class="detail-fee-table"><thead><tr><th scope="col">费用项目</th>' +
        '<th scope="col">计费方式与范围</th></tr></thead><tbody>' + rows + '</tbody></table>';
}

function guideSection(guide) {
    const head = guide.columns.map(label => '<th scope="col">' + escapeHtml(label) + '</th>').join('');
    const rows = guide.rows.map(([label, ...cells]) =>
        '<tr><th scope="row">' + escapeHtml(label) + '</th>' +
        cells.map(value => '<td>' + escapeHtml(value) + '</td>').join('') + '</tr>').join('');
    return '<section class="detail-section detail-guide" id="project-guide" data-reveal><h2>' +
        escapeHtml(guide.title) + '</h2>' + (guide.summary ? '<p>' + escapeHtml(guide.summary) + '</p>' : '') +
        (guide.points ? '<div class="guide-points">' + notesMarkup(guide.points) + '</div>' : '') +
        '<table class="detail-fee-table guide-table"><thead><tr>' + head + '</tr></thead><tbody>' + rows + '</tbody></table>' +
        (guide.related ? '<a class="text-link" href="' + programHref(guide.related[0]) + '">' +
            escapeHtml(guide.related[1]) + '</a>' : '') + '</section>';
}

function scheduleSection(schedule) {
    const items = schedule.items.map(([name, estimate, context]) =>
        '<div data-reveal><dt>' + escapeHtml(name) + '</dt><dd>' + escapeHtml(estimate) +
        '<small>' + escapeHtml(context) + '</small></dd></div>').join('');
    return '<section class="detail-section detail-schedule" id="project-schedule">' +
        '<h2 data-reveal>' + escapeHtml(schedule.title) + '</h2><dl class="schedule-list">' +
        items + '</dl><p class="schedule-basis">' + escapeHtml(schedule.note) + '</p></section>';
}

async function getReviewMedia(id) {
    const published = publishedProgramMedia[id] || null;
    if (!['127.0.0.1', 'localhost'].includes(location.hostname)) return published;
    const manifest = await fetch('/_review-media/manifest.json')
        .then(response => response.ok ? response.json() : null).catch(() => null);
    return manifest?.[id] || published;
}

function reviewMediaUrl(file) {
    return '/_review-media/' + encodeURIComponent(file);
}

function reviewFigureGrid(figures, inStep = false) {
    const tiles = figures.map(({ file, src, title, caption }) =>
        (inStep ? '<figure>' : '<figure data-reveal>') +
        '<img src="' + escapeHtml(src || reviewMediaUrl(file)) + '" alt="' + escapeHtml(title) +
        '" loading="lazy" decoding="async"><figcaption><strong>' + escapeHtml(title) + '</strong>' +
        '<span>' + escapeHtml(caption) + '</span></figcaption></figure>').join('');
    return '<div class="source-media-grid' + (inStep ? ' process-figures' : '') + '">' + tiles + '</div>';
}

function reviewFigures({ title, description, figures, sections }) {
    if (!figures?.length && !sections?.length) return '';
    const gallery = sections ? sections.map(section => '<section class="source-media-chapter"><header data-reveal><h3>' +
        escapeHtml(section.title) + '</h3><p>' + escapeHtml(section.description) + '</p></header>' +
        reviewFigureGrid(section.figures) + '</section>').join('') : reviewFigureGrid(figures);
    return '<section class="detail-section source-media-section" id="project-media"><header data-reveal><h2>' +
        escapeHtml(title) + '</h2><p>' + escapeHtml(description) + '</p></header>' + gallery + '</section>';
}

function processIllustrations(steps, media) {
    const figures = media?.figures || [];
    const byFile = new Map(figures.map(figure => [figure.file, figure]));
    const imagesByStep = steps.map((_, index) =>
        (media?.flow?.[index + 1] || []).map(file => byFile.get(file)).filter(Boolean));
    const usedFiles = new Set(imagesByStep.flat().map(figure => figure.file));
    return {
        imagesByStep,
        supplemental: media ? reviewFigures({ ...media, figures: figures.filter(figure => !usedFiles.has(figure.file)) }) : '',
    };
}

function processTimeline(steps, imagesByStep, supplemental) {
    const firstIllustratedStep = imagesByStep.findIndex(images => images.length > 0);
    const items = steps.map(([name, description], index) => {
        const images = imagesByStep[index];
        const isMediaEntry = index === firstIllustratedStep && !supplemental;
        return '<li data-reveal' + (images.length ? ' class="process-illustrated"' : '') +
            (isMediaEntry ? ' id="project-media"' : '') + '><div class="process-copy"><strong>' +
            escapeHtml(name) + '</strong>' + (description ? '<p>' + escapeHtml(description) + '</p>' : '') + '</div>' +
            (images.length ? reviewFigureGrid(images, true) : '') + '</li>';
    }).join('');
    return '<ol class="detail-timeline">' + items + '</ol>';
}

function sourceMovie({ file, src, poster, posterSrc, captions, captionsSrc, chapters }) {
    const buttons = chapters.map(({ label, at }, index) =>
        '<li><button type="button" data-source-time="' + Number(at) + '" aria-pressed="' + (index === 0) + '">' +
        '<span aria-hidden="true">' + String(index + 1).padStart(2, '0') + '</span>' +
        escapeHtml(label) + '</button></li>').join('');
    return '<figure class="source-movie" data-source-movie data-reveal><video controls playsinline preload="metadata" src="' +
        escapeHtml(src || reviewMediaUrl(file)) + '" poster="' + escapeHtml(posterSrc || reviewMediaUrl(poster)) + '">' +
        '<track kind="captions" srclang="zh-CN" label="简体中文（全屏字幕）" src="' + escapeHtml(captionsSrc || reviewMediaUrl(captions)) + '">' +
        '浏览器暂时无法播放视频。</video>' +
        '<div class="source-caption" role="status" aria-atomic="true"><span data-source-count>第 1 / ' + chapters.length +
        ' 步</span><div><strong data-source-caption-title>' + escapeHtml(chapters[0].label) +
        '</strong><p data-source-caption-copy>' + escapeHtml(chapters[0].description) + '</p></div></div>' +
        '<ol class="movie-steps" aria-label="跳到视频步骤">' + buttons +
        '</ol><figcaption>原版病例短片 · 约 12 秒 · 3 倍速 · 无声。含口腔术中画面。</figcaption></figure>';
}

function enableSourceMovie(movie, chapters) {
    if (!movie) return;
    const video = $('video', movie);
    const buttons = [...movie.querySelectorAll('[data-source-time]')];
    const count = $('[data-source-count]', movie);
    const title = $('[data-source-caption-title]', movie);
    const description = $('[data-source-caption-copy]', movie);
    let activeIndex = 0;
    function syncChapter() {
        const next = Math.max(0, chapters.findLastIndex(chapter => video.currentTime >= chapter.at));
        if (next === activeIndex) return;
        buttons[activeIndex].setAttribute('aria-pressed', 'false');
        buttons[next].setAttribute('aria-pressed', 'true');
        activeIndex = next;
        count.textContent = '第 ' + (next + 1) + ' / ' + chapters.length + ' 步';
        title.textContent = chapters[next].label;
        description.textContent = chapters[next].description;
    }
    video.addEventListener('timeupdate', syncChapter);
    video.addEventListener('seeked', syncChapter);
    buttons.forEach((button, index) => button.addEventListener('click', () => {
        video.currentTime = chapters[index].at;
        syncChapter();
        video.play().catch(() => {});
    }));
}

function dentalMovie(mode, steps) {
    const vital = mode === 'vital';
    const stages = vital ? ['深龋评估', '去除龋坏', '保护牙髓', '修复复查'] :
        ['检查两颗牙', '供体细胞制备', '根管预处理', '移植观察', '最终修复'];
    const stageButtons = stages.map((label, index) =>
        '<li><button type="button" data-movie-step="' + index + '" aria-pressed="' + (index === 0) +
        '"><span aria-hidden="true">' + (index + 1) + '</span>' + label + '</button></li>').join('');
    const stagesArtwork = vital ? `
        <g class="movie-overlay" data-scene="0"><path d="M112 39q35 18 71 0l-14 41-19 18-23-14Z" fill="#684538"/>
            <circle cx="149" cy="76" r="38" class="movie-focus"/></g>
        <g class="movie-overlay" data-scene="1"><path d="M117 40q31 16 60 0l-15 40-13 12-13-12Z" fill="#182c42"/>
            <circle cx="148" cy="85" r="35" class="movie-focus"/></g>
        <g class="movie-overlay" data-scene="2"><path d="M117 40q31 16 60 0l-15 40-13 12-13-12Z" fill="#182c42"/>
            <path d="M131 73q17 10 34 0l-3 11-13 11-13-11Z" fill="#73ccc4"/>
            <circle cx="149" cy="80" r="31" class="movie-focus"/></g>
        <g class="movie-overlay" data-scene="3"><path d="M117 40q30 12 60 0l-15 40-13 12-13-12Z" fill="#8fc6ce"/>
            <path d="M118 42q29 7 58 0" stroke="#e3f5f4" stroke-width="4" fill="none"/></g>` : `
        <g class="movie-overlay" data-scene="0"><circle cx="147" cy="108" r="47" class="movie-focus"/>
            <g transform="translate(245 40) scale(.68)"><path d="M8 18q11-18 31-8 27-10 34 9 4 16-14 37l-6 34q-4 10-10 0L36 59 26 91q-6 9-10-3l-4-33Q0 36 8 18Z" fill="#ead4ac"/>
            <path d="M18 26q18 7 44-1-7 17-24 21-15-2-20-20Z" fill="#bd735d"/></g></g>
        <g class="movie-overlay" data-scene="1"><ellipse cx="269" cy="127" rx="55" ry="32" fill="#274964" stroke="#83b6bd" stroke-width="2"/>
            <circle cx="245" cy="119" r="5" fill="#a9cce4"/><circle cx="278" cy="114" r="7" fill="#a9cce4"/>
            <circle cx="267" cy="138" r="6" fill="#a9cce4"/><circle cx="298" cy="130" r="4" fill="#a9cce4"/></g>
        <g class="movie-overlay" data-scene="2"><path d="M133 43h32l-7 38h-19Z" fill="#213c53"/>
            <path d="M145 45v43l-43 96m52-139v43l42 96" fill="none" stroke="#83cad4" stroke-width="3" stroke-dasharray="5 5"/>
            <circle cx="148" cy="108" r="39" class="movie-focus"/></g>
        <g class="movie-overlay" data-scene="3"><path d="M145 74q-6 38-37 99m46-99q6 38 36 99" fill="none" stroke="#96d9ca" stroke-width="5"/>
            <circle cx="138" cy="90" r="5" fill="#c3ebdb"/><circle cx="158" cy="106" r="6" fill="#c3ebdb"/>
            <circle cx="122" cy="119" r="4" fill="#c3ebdb"/><circle cx="169" cy="126" r="4" fill="#c3ebdb"/></g>
        <g class="movie-overlay" data-scene="4"><path d="M87 62q-5-31 29-36 19 1 33 13 22-17 41-13 31 6 24 37-8 12-25 15-42-13-80 0-15-3-22-16Z" fill="#a8c8cd" stroke="#dff0ed" stroke-width="2"/>
            <circle cx="149" cy="99" r="57" class="movie-focus"/></g>`;
    return `<figure class="dental-movie" data-dental-movie data-current="0">
        <div class="movie-screen">
            <svg viewBox="0 0 336 214" aria-hidden="true" focusable="false">
                <defs><linearGradient id="tooth-enamel" x2="0" y2="1">
                    <stop stop-color="#f8e9ce"/><stop offset="1" stop-color="#bda07b"/>
                </linearGradient></defs>
                <path d="M86 60q-8-25 13-34 26-10 50 13 26-23 51-13 22 9 13 34
                    -8 24-13 40l-3 85q-1 17-13 11l-33-75-34 75q-12 7-14-11l-3-84Q98 78 86 60Z" fill="url(#tooth-enamel)" stroke="#e5d3b3" stroke-width="2"/>
                <path d="M101 62q6-22 32-9l16 10 16-10q26-13 33 9l-12 36-4 61-32-61-29 61-7-62Z" fill="#dbad7e"/>
                <path d="M113 78q12 2 22-1l14 8 16-8q9 3 19 1l-18 27 22 77-40-71-38 71 22-77Z" fill="${vital ? '#a8594d' : '#455d72'}"/>
                ${stagesArtwork}
            </svg>
            <div class="movie-control"><button type="button" data-movie-play>播放流程</button>
                <span data-movie-count>1 / ${stages.length}</span></div>
        </div>
        <div class="movie-text" aria-live="polite"><strong data-movie-title>${escapeHtml(steps[0][0])}</strong>
            <p data-movie-description>${escapeHtml(steps[0][1])}</p></div>
        <ol class="movie-steps" aria-label="选择流程阶段">${stageButtons}</ol>
        <figcaption>原创分步示意。画面用于解释关键环节，实际处置及复查由牙医确认。</figcaption>
    </figure>`;
}

function enableDentalMovie(movie, steps) {
    if (!movie) return;
    const play = $('[data-movie-play]', movie);
    const buttons = [...movie.querySelectorAll('[data-movie-step]')];
    let index = 0;
    let timer;
    function show(next) {
        index = next;
        movie.dataset.current = String(index);
        $('[data-movie-title]', movie).textContent = steps[index][0];
        $('[data-movie-description]', movie).textContent = steps[index][1];
        $('[data-movie-count]', movie).textContent = (index + 1) + ' / ' + steps.length;
        buttons.forEach((button, position) => button.setAttribute('aria-pressed', String(position === index)));
    }
    function pause() {
        clearInterval(timer);
        timer = undefined;
        play.textContent = '播放流程';
    }
    buttons.forEach((button, next) => button.addEventListener('click', () => {
        pause();
        show(next);
    }));
    play.addEventListener('click', () => {
        if (timer) return pause();
        if (index === steps.length - 1) show(0);
        play.textContent = '暂停播放';
        timer = setInterval(() => {
            if (index + 1 < steps.length) show(index + 1);
            else pause();
        }, 4200);
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) pause();
    });
}

export async function renderProgramPage(root, id, catalogRequest, { programStatus, quoteMarkup, observeSections }) {
    const [data, reviewMedia] = await Promise.all([catalogRequest, getReviewMedia(id)]);
    const program = data?.programs.find(item => item.id === id);
    const article = programDetails[id];
    if (!program || !article) {
        root.innerHTML = '<div class="content interior"><h1>项目详情暂不可用</h1>' +
            '<a class="text-link" href="/portfolio/projects">返回项目目录</a></div>';
        return;
    }

    const safeTitle = escapeHtml(program.title);
    document.title = program.title + ' · ARKSOMA';
    const region = data.regions.find(item => item.id === program.region)?.label || '';
    const facts = (article.facts || [['服务地区', region], ['服务状态', programStatus(program)]])
        .map(([label, value]) => '<div><dt>' + escapeHtml(label) + '</dt><dd>' + escapeHtml(value) + '</dd></div>').join('');
    const steps = article.fullSteps || article.steps;
    const { imagesByStep, supplemental } = processIllustrations(steps, reviewMedia);
    const timeline = processTimeline(steps, imagesByStep, supplemental);
    const movie = reviewMedia?.video ? sourceMovie(reviewMedia.video) : article.movie && dentalMovie(article.movie, article.steps);
    const illustratedTranscript = movie && imagesByStep.some(images => images.length > 0);
    const process = movie
        ? movie + '<details class="disclosure detail-transcript"' + (illustratedTranscript ? ' open' : '') +
            '><summary>阅读完整流程</summary>' + timeline + '</details>'
        : timeline;
    const processSection = '<section class="detail-section" id="project-process"><h2 data-reveal>' +
        (article.movie === 'vital' ? '先看活髓保存的四个关键环节' : '从评估到复诊') + '</h2>' + process + '</section>';
    const processLink = '<a href="#project-process">流程图解</a>';
    const earlyProcess = article.movie === 'vital';
    const questions = article.questions.map(([question, answer]) =>
        '<details class="disclosure"><summary>' + escapeHtml(question) + '</summary><p>' +
        escapeHtml(answer) + '</p></details>').join('');
    const consult = '<button class="button button-primary" type="button" data-advisor="' +
        escapeHtml(program.id) + '">咨询这个项目<i class="chevron" aria-hidden="true"></i></button>';
    const includedLink = program.featured
        ? '<a class="text-link" href="' + programHref('blood-panel-120') + '">查看包含的 120 项血液检测</a>' : '';

    root.innerHTML =
        '<div class="portfolio-masthead detail-masthead masthead-' + article.art + '">' +
        '<div class="content detail-intro"><nav class="breadcrumbs" aria-label="当前位置">' +
        '<a href="/portfolio/projects">项目与费用</a><span aria-hidden="true">／</span><span aria-current="page">' + safeTitle + '</span></nav>' +
        '<header class="detail-lead"><p class="eyebrow">' + escapeHtml([region, programStatus(program)].filter(Boolean).join(' · ')) +
        (program.early ? ' <span class="new-program">2026 新项目</span>' : '') + '</p>' +
        '<h1>' + safeTitle + '</h1><p class="detail-overview">' + escapeHtml(article.overview) + '</p>' +
        '<div class="actions">' + consult + '<a class="text-link" href="#project-fees">查看费用</a></div></header>' +
        '<dl class="detail-facts">' + facts + '</dl>' +
        '<nav class="detail-jumps" aria-label="详情章节">' + (earlyProcess ? processLink : '') +
        '<a href="#project-overview">项目原理</a><a href="#project-guide">项目详解</a><a href="#project-assessment">适用评估</a>' +
        '<a href="#project-schedule">时间与排期</a>' +
        (earlyProcess ? '' : processLink) + (supplemental ? '<a href="#project-media">参考图解</a>' : '') +
        '<a href="#project-aftercare">注意与复诊</a><a href="#project-fees">费用构成</a><a href="#project-faq">风险与问答</a></nav></div></div>' +
        '<div class="paper detail-paper"><div class="content detail-columns">' +
        '<div class="detail-main">' + (earlyProcess ? processSection : '') +
        '<section class="detail-section" id="project-overview" data-reveal><h2>' +
        escapeHtml(article.subject) + '</h2>' + illustrationMarkup(article.illustration) + '<div class="detail-notes">' +
        notesMarkup(article.topics) + '</div></section>' +
        guideSection(article.guide) +
        '<section class="detail-section" id="project-assessment" data-reveal><h2>适用评估与面诊准备</h2><p>' + escapeHtml(program.fit) +
        '</p><div class="detail-notes">' + notesMarkup(article.assessment) + '</div></section>' +
        scheduleSection(article.schedule) +
        (earlyProcess ? '' : processSection) + supplemental +
        '<section class="detail-section" id="project-aftercare" data-reveal><h2>注意事项与复诊安排</h2>' +
        '<div class="detail-notes aftercare-notes">' + notesMarkup([
            ['到院前核对', article.precautions],
            ['离院后跟进', article.followUp],
        ]) + '</div></section>' +
        '<section class="detail-section" id="project-fees" data-reveal><h2>费用构成</h2>' + quoteMarkup(program) +
        feeTable(article) + includedLink + '</section>' +
        '<section class="detail-section detail-faq" id="project-faq" data-reveal><h2>风险与常见问题</h2>' +
        '<p class="detail-risk">' + escapeHtml(article.risks) + '</p>' + questions + '</section></div>' +
        '<aside class="detail-fees"><h2>预约前先确认</h2>' + quoteMarkup(program) +
        '<p>以项目当地货币标价。涉及折算时按确认预约时的汇率执行，服务范围及包含项以书面明细为准。</p>' +
        '<a class="text-link" href="#project-fees">查看计费项目</a>' + consult + '</aside></div></div>';
    enableDentalMovie($('[data-dental-movie]', root), article.steps);
    enableSourceMovie($('[data-source-movie]', root), reviewMedia?.video?.chapters);
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    requestAnimationFrame(() => observeSections(root));
}
