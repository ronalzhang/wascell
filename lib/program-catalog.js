const CURRENCIES = Object.freeze(['JPY', 'USD', 'CNY']);
const RETIRED_PROGRAM_ID = 'basic-checkup';
const GROUPS = Object.freeze([
    { id: 'cell', label: '细胞与免疫' },
    { id: 'blood', label: '血液与健康评估' },
    { id: 'oncology', label: '肿瘤相关专项' },
    { id: 'oral-hair', label: '口腔与毛发' },
]);
const REGIONS = Object.freeze([
    { id: 'jp', label: '日本', status: 'active' },
    { id: 'tr', label: '土耳其', status: 'connecting', inquiryId: 'turkey-inquiry' },
    { id: 'ua', label: '乌克兰', status: 'preparing', inquiryId: 'ukraine-inquiry' },
]);

const PROGRAMS = [
    {
        id: 'autologous-stem-cells', group: 'cell', title: '自体间充质干细胞', featured: true, billing: '次',
        summary: '衔接健康评估、自体脂肪组织采集、间充质干细胞制备及后续到院安排。方案包含 120 项血液检测。',
        fit: '希望把自体细胞方案纳入长期健康管理，或希望就既有健康情况向专科医生了解选择的人士。',
        steps: ['健康资料预审', '详细体检与机构面诊', '按方案采集自体脂肪组织', '细胞制备与质量检验', '第二次到院回输与观察', '回国随访'],
        included: '方案内含 120 项血液检测。所需赴日次数、时间及具体费用以机构方案为准。',
    },
    {
        id: 'spinal-factors-advanced', group: 'cell', title: '脊髓干细胞成长因子（进阶型）', billing: '次',
        summary: '围绕复杂脊髓损伤或神经康复需求的专项咨询。',
        fit: '已有明确脊髓损伤诊断或正在接受神经康复，希望由专科团队评估是否有适用路径的人士。',
        steps: ['整理病史、影像与康复记录', '专科评估', '确认材料、给药路径及风险', '按机构安排复评'],
        included: '进阶型为报价资料中的规格，材料、途径和风险由机构书面确认。请随现有康复与诊疗团队持续评估。',
    },
    {
        id: 'spinal-factors-standard', group: 'cell', title: '脊髓干细胞成长因子（标准型）', billing: '次',
        summary: '基于已有诊断和康复状况，讨论脊髓相关的评估方案。',
        fit: '已有脊髓或神经功能方面的专科评估，希望进一步讨论专科选择的人士。',
        steps: ['资料预审', '专科面诊与风险评估', '确认项目规格及是否实施', '记录复查与康复计划'],
    },
    {
        id: 'stem-cell-growth-factors', group: 'cell', title: '干细胞成长因子', billing: '次',
        summary: '了解干细胞培养上清中的成分及其可讨论的使用场景。',
        fit: '关注皮肤或局部组织状态，愿意先了解材料来源、风险与适用条件的人士。',
        steps: ['梳理需求及现有报告', '机构面诊', '核对材料与应用范围', '确认服务及随访安排'],
        included: '项目使用干细胞培养上清中的分泌成分。资料所列来源包括羊膜、脐带、胎盘、脂肪和牙髓。培养上清方案不含干细胞，具体来源由机构确认。',
    },
    {
        id: 'autologous-nk', group: 'cell', title: '自体 NK 免疫细胞', billing: '次',
        summary: '自体免疫细胞方案的专业评估与协调。',
        fit: '已有检查或诊疗资料，希望了解其免疫细胞相关选择的人士。涉及肿瘤须进入专科评估。',
        steps: ['核对健康资料与既有治疗', '医师面诊', '细胞采集与实验室制备', '到院回输、观察与后续复查'],
        included: '培养批次、活细胞数量和放行条件以机构书面方案及质检报告为准。',
    },
    {
        id: 'blood-purification', group: 'blood', title: '血液净化', billing: '次',
        summary: '围绕已知血液或代谢指标，了解具体技术与评估条件。',
        fit: '已有明确诊疗问题或异常检验结果，愿由对应医生复核是否适用的人士。',
        steps: ['体检资料预审', '医师复核检验与用药', '确认技术和风险', '按方案到院实施、观察与复查'],
        included: '是否结合其他服务由医生评估。具体设备、处理范围及包含项按接诊机构说明确认。',
    },
    {
        id: 'blood-panel-120', group: 'blood', title: '120 项血液检测', billing: '次',
        summary: '可独立安排的血液检测组合，结果用于建立评估基线。',
        fit: '希望补充健康评估资料，或已有方案要求完成该组合检测的人士。',
        steps: ['确认检测清单与准备事项', '预约采血', '实验室检测', '领取报告并由专业人员解读'],
        included: '该检测可独立预约和报价。检测清单和报告解读方式由接诊机构确认。',
    },
    {
        id: 'microrna-oncology', group: 'oncology', title: 'MicroRNA 相关治疗咨询（4 种项目）', billing: '6 次',
        summary: '根据已有病历、治疗记录和专科资料，了解机构是否有适合讨论的路径。',
        fit: '已有肿瘤专科诊断并由原诊疗医生持续管理的人士。',
        steps: ['准备病理、影像与治疗记录', '肿瘤专科复核', '说明可选路径、证据和风险', '如适用，确认疗程与复评'],
        included: '报价资料列出 P53、PTEN、P16、TRAIL 四个相关项目名称。技术、证据、风险和适用性由肿瘤专科复核。标准治疗由患者原诊疗团队持续管理。',
    },
    {
        id: 'microrna-check', group: 'oncology', title: 'MicroRNA 相关检测（13 类）', billing: '次',
        summary: '结合已有筛查和检查记录，了解检测覆盖与结果解读。',
        fit: '希望了解检测覆盖、局限及后续复查路径，或受医生建议补充检查的人士。',
        steps: ['梳理既往筛查与风险信息', '确认检测项目及影像安排', '完成检查', '专科解读与必要复查'],
        included: '资料列 13 类相关检测及 DWIBS 影像；范围与适用性以机构书面说明为准。',
    },
    {
        id: 'periodontal-regeneration', group: 'oral-hair', title: '自体细胞牙周再生', billing: '次',
        summary: '围绕牙龈及牙周支持组织问题开放评估登记。',
        fit: '已有牙周病、牙龈退缩或牙槽骨缺损检查资料，希望讨论保留现有牙齿的人士。',
        steps: ['提交牙周检查与牙片资料', '牙周专科评估', '确认术式、访问次数与预算', '协调到院与术后复诊'],
        included: '评估部位为牙龈、牙根周围支持组织及牙槽骨。是否保留活髓应另由牙医检查。现有日元报价对应牙周方案。',
    },
    {
        id: 'vital-pulp-preservation', group: 'oral-hair', title: '活髓保存治疗（VPT）', early: true, pendingIntake: true, billing: '牙',
        summary: '牙髓仍有活性时，由牙医评估能否保留全部或部分牙髓。',
        fit: '已有牙科检查资料，希望评估保留现有牙齿及活髓条件的人士。',
        steps: ['整理牙片与既往治疗记录', '牙医检查牙髓活性与牙体情况', '确认保髓或其他治疗路径', '按方案复查'],
        included: '按单牙保髓处置计价。初诊检查和最终修复另计，具体接诊安排待确认。',
    },
    {
        id: 'dental-pulp-regeneration', group: 'oral-hair', title: '自体牙髓干细胞再生', early: true, pendingIntake: true, billing: '牙',
        summary: '针对牙髓缺失或需移除、仍有条件保留的原牙，评估牙髓组织再生。',
        fit: '已有根管治疗或牙髓诊断资料，希望了解保留原牙的方案及局限的人士。',
        steps: ['整理牙片及根管治疗记录', '专科评估原牙保存条件', '核对包含项、费用及到院次数', '按方案复诊'],
        included: '按单牙的牙髓再生处置计价。初诊检查、首次或再次根管处理、最终修复分别另计，具体接诊安排待确认。',
    },
    {
        id: 'hair-follicle', group: 'oral-hair', title: '自体毛囊细胞方案', early: true, billing: '方案',
        summary: '面向头皮与脱发需求开放评估登记，先区分脱发类型和方案条件。',
        fit: '已有或拟进行皮肤科脱发评估，希望了解自体毛囊来源细胞路线的人士。',
        steps: ['准备脱发史、照片与既有方案', '皮肤科分型评估', '确认技术、批次及复诊次数', '协调到院与随访'],
        included: '参考预算以 S-DSC 类方案测算。毛发密度与白发复色分别评估；复色研究暂未作为可预约项目。',
    },
].map((program) => Object.freeze({ region: 'jp', state: program.early ? 'early' : 'inquiry', ...program }));

const CONSULTATION_OPTIONS = [
    ...PROGRAMS.map(({ id, title, featured }) => ({ id, title, featured })),
    ...REGIONS.filter(({ inquiryId }) => inquiryId)
        .map(({ inquiryId, label }) => ({ id: inquiryId, title: label + '跨境咨询' })),
];
const programIds = new Set([...PROGRAMS.map(({ id }) => id), RETIRED_PROGRAM_ID]);
const DEFAULT_PROGRAM_PRICING = Object.freeze({ revision: 0, show: false, currency: 'JPY', quotes: Object.freeze({}) });
const TAX_BASES = new Set(['inclusive', 'exclusive', 'unspecified']);

function isRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
}

function validAmount(value, currency) {
    const scale = currency === 'JPY' ? 1 : 100;
    return typeof value === 'number' && Number.isFinite(value) && value >= 1 / scale && value <= 100_000_000
        && Math.abs(Math.round(value * scale) / scale - value) < 1e-9;
}

function validateProgramPricing(pricing) {
    if (!isRecord(pricing) || !Number.isSafeInteger(pricing.revision) || pricing.revision < 0
        || typeof pricing.show !== 'boolean' || !CURRENCIES.includes(pricing.currency) || !isRecord(pricing.quotes)) {
        throw new Error('项目价格配置无效');
    }
    const quotes = {};
    for (const [id, quote] of Object.entries(pricing.quotes)) {
        if (!programIds.has(id) || !isRecord(quote) || typeof quote.show !== 'boolean' || !isRecord(quote.amounts)) {
            throw new Error('项目报价无效');
        }
        const amounts = {};
        for (const [currency, amount] of Object.entries(quote.amounts)) {
            if (!CURRENCIES.includes(currency) || !isRecord(amount) || !validAmount(amount.min, currency)
                || !TAX_BASES.has(amount.tax)
                || (amount.max !== undefined && (!validAmount(amount.max, currency) || amount.max < amount.min))) {
                throw new Error('金额、币种或税费口径无效');
            }
            amounts[currency] = { min: amount.min, tax: amount.tax };
            if (amount.max !== undefined) amounts[currency].max = amount.max;
        }
        if (quote.show || Object.keys(amounts).length) quotes[id] = { show: quote.show, amounts };
    }
    return { revision: pricing.revision, show: pricing.show, currency: pricing.currency, quotes };
}

function projectPublicCatalog(pricing) {
    function visibleProgram(program) {
        const entry = pricing.quotes[program.id];
        const amount = pricing.show && entry?.show && entry.amounts[pricing.currency];
        if (!amount) return program;
        return { ...program, quote: { ...amount, currency: pricing.currency } };
    }
    return { groups: GROUPS, regions: REGIONS, programs: PROGRAMS.map(visibleProgram), consultationOptions: CONSULTATION_OPTIONS };
}

function activeProgramPricing(pricing) {
    const { [RETIRED_PROGRAM_ID]: retiredQuote, ...quotes } = pricing.quotes;
    return { ...pricing, quotes };
}

function getPeriodLabel(periodId) {
    const match = typeof periodId === 'string' && /^(20\d{2})(0[1-9]|1[0-2])0([1-3])$/.exec(periodId);
    if (!match) return '';
    const [, year, month, slot] = match;
    const months = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
    const slots = ['首期', '二期', '三期'];
    return year + '·' + months[Number(month) - 1] + '月' + slots[Number(slot) - 1];
}

function isPastPeriodMonth(periodId, clock) {
    const beijingMonth = new Date(clock.getTime() + 8 * 3_600_000).toISOString().slice(0, 7).replace('-', '');
    return periodId.slice(0, 6) < beijingMonth;
}

function readPeriodOptions(source, today) {
    const legacyFirstId = source.match(/name="periodId" value="(\d{8})"/)?.[1];
    const menu = source.match(/<nav class="period-options">([\s\S]*?)<\/nav>/)?.[1] ?? '';
    const links = menu.matchAll(/<a href="(\/?\d{8}|\/)"[^>]*><span>([^<]+)<\/span><small>([^<]+)<\/small><\/a>/g);
    return Array.from(links, ([, href, label, actualStatus]) => {
        const id = href === '/' ? legacyFirstId : href.replace(/^\//, '');
        if (!/^\d{4}(0[1-9]|1[0-2])0[1-3]$/.test(id || '')) return null;
        const year = Number(id.slice(0, 4));
        const month = Number(id.slice(4, 6));
        const slot = Number(id.at(-1));
        const cutoff = new Date(Date.UTC(year, month - 2, [0, 5, 15, 25][slot])).toISOString().slice(0, 10);
        const closed = today > cutoff || actualStatus === '已满';
        return { id, label, href: `/${id}`, closed, special: slot === 3 };
    }).filter(Boolean);
}

module.exports = { CURRENCIES, PROGRAMS, CONSULTATION_OPTIONS, RETIRED_PROGRAM_ID, DEFAULT_PROGRAM_PRICING, validateProgramPricing, activeProgramPricing, projectPublicCatalog, readPeriodOptions, getPeriodLabel, isPastPeriodMonth };
