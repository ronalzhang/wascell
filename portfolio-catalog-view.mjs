export function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
}

export function programHref(id) {
    return '/portfolio/projects/' + encodeURIComponent(id);
}

export function projectHref({ group, project } = {}) {
    const search = new URLSearchParams();
    if (group) search.set('group', group);
    if (project) search.set('project', project);
    return '/portfolio/projects' + (search.size ? '?' + search : '') + (project ? '#program' : '');
}

export function quoteAmount({ currency, min, max }) {
    const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: currency === 'JPY' ? 0 : 2 });
    const unit = { JPY: '日元', CNY: '人民币', USD: '美元', TRY: '土耳其里拉', UAH: '乌克兰格里夫纳' }[currency] || currency;
    return number.format(min) + (max !== undefined && max !== min ? '–' + number.format(max) : '') + ' ' + unit;
}

export function catalogSelection({ programs, groups }, params) {
    const selected = programs.find(({ id }) => id === params.get('project'));
    const requestedGroup = groups.find(({ id }) => id === params.get('group'))?.id;
    return { selected, group: selected?.group || requestedGroup || '' };
}

export function catalogFilters(groups, activeGroup = '') {
    return [{ id: '', label: '全部项目' }, ...groups].map(({ id, label }) =>
        '<a class="filter-link" data-group="' + escapeHtml(id) + '" href="' + projectHref({ group: id }) + '"' +
        (id === activeGroup ? ' aria-current="true"' : '') + '>' + escapeHtml(label) + '</a>').join('');
}

export function catalogRows(programs, group, selectedId) {
    return programs.filter((program) => !group || program.group === group).map((program) => {
        const amount = program.quote ? quoteAmount(program.quote) + ' / ' + program.billing : '费用待确认';
        return '<div class="program-item' + (program.featured ? ' featured-project' : '') + '">' +
            '<a class="program-link" href="' + programHref(program.id) + '"><strong>' + escapeHtml(program.title) +
            (program.early ? ' <span class="new-program">2026 新项目</span>' : '') +
            '</strong><small>' + escapeHtml(amount) + '</small></a>' +
            '<a class="program-preview" href="' + projectHref({ group, project: program.id }) +
            '" data-project="' + escapeHtml(program.id) + '" aria-label="查看' + escapeHtml(program.title) +
            '简介"' + (program.id === selectedId ? ' aria-current="true"' : '') +
            '>简介<i class="chevron" aria-hidden="true"></i></a></div>';
    }).join('');
}
