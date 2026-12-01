const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const multer = require('multer');
const { createAdminAuth } = require('./lib/admin-auth');
const { createAdvisorStore } = require('./lib/advisor-store');
const { createStaffStore } = require('./lib/staff-store');
const { createAuditLog } = require('./lib/audit-log');
const { createBusinessConfigStore } = require('./lib/business-config-store');
const { createKnowledgeStore } = require('./lib/knowledge-store');
const { createServiceCaseStore } = require('./lib/service-case-store');
const { createPartnerProgram } = require('./lib/partner-program');
const { registerPartnerRoutes, salesCustomerView, salesServiceCaseView } = require('./lib/partner-routes');
const { createTrafficStore } = require('./lib/traffic-store');
const { createAccessLogWriter } = require('./lib/access-log-writer');
const { classifyTrafficSignals } = require('./lib/traffic-intelligence');
const { PROGRAMS, RETIRED_PROGRAM_ID, activeProgramPricing, projectPublicCatalog, readPeriodOptions } = require('./lib/program-catalog');
const { createRateLimiter, createClientAddress } = require('./lib/request-guard');
const { loadPublishedPeriods, validatedApplication, verifyAdvisorAttachment } = require('./lib/public-application-policy');

const app = express();
const PORT = process.env.PORT || 3003; // 使用3003端口避免与其他应用冲突
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const publishedPeriods = loadPublishedPeriods(__dirname);
const knownOrigins = new Set(['https://arksoma.com', 'https://www.arksoma.com', 'https://wascell.com', 'https://www.wascell.com']);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (IS_PRODUCTION ? '' : 'development-only');
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const PRIVATE_ROOT = path.resolve(__dirname, '..', 'wascell-private');
const ADVISOR_DATA_DIR = process.env.ADVISOR_DATA_DIR || path.join(PRIVATE_ROOT, 'advisor-data');
const ADVISOR_UPLOAD_DIR = process.env.ADVISOR_UPLOAD_DIR || path.join(PRIVATE_ROOT, 'advisor-uploads');
const ADVISOR_TEMP_DIR = process.env.ADVISOR_TEMP_DIR || path.join(os.tmpdir(), 'wascell-advisor-uploads');
const STAFF_DATA_DIR = process.env.STAFF_DATA_DIR || path.join(PRIVATE_ROOT, 'staff-data');
const BUSINESS_DATA_DIR = process.env.BUSINESS_DATA_DIR || path.join(PRIVATE_ROOT, 'business-data');
const PROGRAM_MEDIA_DIR = process.env.PROGRAM_MEDIA_DIR || path.join(path.dirname(BUSINESS_DATA_DIR), 'program-media');
const KNOWLEDGE_DATA_DIR = process.env.KNOWLEDGE_DATA_DIR || path.join(PRIVATE_ROOT, 'knowledge-data');
const SERVICE_CASE_DATA_DIR = process.env.SERVICE_CASE_DATA_DIR || path.join(PRIVATE_ROOT, 'service-case-data');
const PARTNER_PROGRAM_DATA_DIR = process.env.PARTNER_PROGRAM_DATA_DIR || path.join(BUSINESS_DATA_DIR, 'partner-program');

fs.mkdirSync(ADVISOR_TEMP_DIR, { recursive: true, mode: 0o700 });

const staffStore = createStaffStore({ dataDir: STAFF_DATA_DIR });
const auditLog = createAuditLog({ dataDir: BUSINESS_DATA_DIR });
const businessConfigStore = createBusinessConfigStore({ dataDir: BUSINESS_DATA_DIR, auditLog });
const knowledgeStore = createKnowledgeStore({
    dataDir: KNOWLEDGE_DATA_DIR,
    seedFile: path.join(__dirname, 'data', 'knowledge-seed.zh-CN.json'),
});
const adminAuth = createAdminAuth({
    ownerPassword: ADMIN_PASSWORD,
    secret: ADMIN_SESSION_SECRET,
    staffStore,
    secureCookie: IS_PRODUCTION,
});
const advisorStore = createAdvisorStore({
    dataDir: ADVISOR_DATA_DIR,
    uploadDir: ADVISOR_UPLOAD_DIR,
});
const serviceCaseStore = createServiceCaseStore({
    dataDir: SERVICE_CASE_DATA_DIR,
    auditLog,
    getCustomers: advisorStore.getApplications,
});
const partnerProgram = createPartnerProgram({
    dataDir: PARTNER_PROGRAM_DATA_DIR,
    listAccounts: staffStore.listSales,
    getCustomer: advisorStore.getApplication,
    getCustomers: advisorStore.getApplications,
    getCustomerIdentityId: advisorStore.getCustomerIdentityId,
});

const advisorUpload = multer({
    dest: ADVISOR_TEMP_DIR,
    limits: { files: 3, fileSize: 10 * 1024 * 1024, fields: 20, fieldSize: 4096, parts: 24 },
    fileFilter: (req, file, callback) => {
        const extension = path.extname(file.originalname || '').toLowerCase();
        const allowed = (
            (extension === '.pdf' && file.mimetype === 'application/pdf') ||
            ((extension === '.jpg' || extension === '.jpeg') && file.mimetype === 'image/jpeg') ||
            (extension === '.png' && file.mimetype === 'image/png')
        );
        callback(allowed ? null : new Error('附件文件类型不受支持'), allowed);
    },
});

// 访问日志文件路径
const LOG_FILE = process.env.TRAFFIC_LOG_FILE || path.join(__dirname, 'access.log');
const STATS_FILE = process.env.TRAFFIC_STATS_FILE || path.join(__dirname, 'stats.json');
const trafficStore = createTrafficStore({ file: STATS_FILE });
const accessLogWriter = createAccessLogWriter({ file: LOG_FILE });

// IP地理位置缓存
const ipLocationCache = new Map();

// 恶意请求模式列表（用于黑名单检测）
const maliciousPatterns = [
    /\.php$/i,
    /wp-admin/i,
    /wp-content/i,
    /wp-includes/i,
    /xmlrpc\.php/i,
    /\.env$/i,
    /\.git/i,
    /\.aws/i,
    /phpmyadmin/i,
    /shell\.php/i,
    /admin\.php/i,
    /config\.php/i,
];

// 检测IP是否为恶意IP（基于访问模式）
function isBlacklistedIP(ip, ipStats) {
    if (!ipStats || !ipStats[ip]) return false;
    
    const stats = ipStats[ip];
    const count = stats.count || 0;
    const maliciousCount = stats.maliciousCount || 0;
    
    // 规则1: 访问次数超过50次且恶意请求超过5次
    if (count > 50 && maliciousCount > 5) {
        return true;
    }
    
    // 规则2: 恶意请求占比超过80%（总访问>10次）
    if (count > 10 && maliciousCount > 0) {
        const maliciousRatio = maliciousCount / count;
        if (maliciousRatio > 0.8) {
            return true;
        }
    }
    
    return false;
}

// 从日志文件重新计算恶意请求次数（用于修复旧数据）
async function recalculateMaliciousCount() {
    console.log('开始重新计算恶意请求次数...');
    
    const stats = await getStatsAsync();
    const maliciousCounts = {};
    
    // 读取日志文件
    if (fs.existsSync(LOG_FILE)) {
        const readline = require('readline');
        const logStream = fs.createReadStream(LOG_FILE, { encoding: 'utf8' });
        const rl = readline.createInterface({
            input: logStream,
            crlfDelay: Infinity
        });

        for await (const line of rl) {
            try {
                if (line.trim() === '') continue;
                const logEntry = JSON.parse(line);
                const ip = logEntry.ip;
                const url = logEntry.url ? logEntry.url.toLowerCase() : '';
                
                // 检测是否为恶意请求
                const isMalicious = maliciousPatterns.some(pattern => pattern.test(url));
                
                if (isMalicious) {
                    maliciousCounts[ip] = (maliciousCounts[ip] || 0) + 1;
                }
            } catch (e) {
                // 忽略无法解析的行
            }
        }
    }
    
    // 更新 stats.json 中的 maliciousCount
    let updated = false;
    for (const ip in stats.ipStats) {
        const maliciousCount = maliciousCounts[ip] || 0;
        if (stats.ipStats[ip].maliciousCount !== maliciousCount) {
            stats.ipStats[ip].maliciousCount = maliciousCount;
            updated = true;
        }
    }
    
    if (updated) {
        await safeWriteStats(stats);
        console.log(`重新计算完成，更新了 ${Object.keys(maliciousCounts).length} 个IP的恶意请求次数`);
    } else {
        console.log('无需更新');
    }
    
    return maliciousCounts;
}

// 获取IP地理位置（使用多个数据源，优先中文）
async function getIPLocation(ip) {
    // 清理IP格式（移除 ::ffff: 前缀）
    const cleanIP = ip.replace(/^::ffff:/, '');
    
    // 跳过本地IP
    if (cleanIP === '127.0.0.1' || cleanIP === '::1' || cleanIP.startsWith('192.168.') || cleanIP.startsWith('10.')) {
        return '本地网络';
    }
    
    // 检查缓存
    if (ipLocationCache.has(cleanIP)) {
        return ipLocationCache.get(cleanIP);
    }
    
    // IPv6地址特殊处理
    if (cleanIP.includes(':')) {
        ipLocationCache.set(cleanIP, 'IPv6地址');
        return 'IPv6地址';
    }
    
    // 尝试多个数据源（优先中文）
    const sources = [
        // 数据源1: ip-api.com (中文支持，优先使用)
        async () => {
            return new Promise((resolve) => {
                const req = http.get(`http://ip-api.com/json/${cleanIP}?fields=status,country,city&lang=zh-CN`, {
                    timeout: 2000
                }, (res) => {
                    let data = '';
                    res.on('data', chunk => data += chunk);
                    res.on('end', () => {
                        try {
                            const json = JSON.parse(data);
                            if (json.status === 'success') {
                                const loc = json.city ? `${json.country} ${json.city}` : json.country;
                                resolve(loc || null);
                            } else {
                                resolve(null);
                            }
                        } catch (e) {
                            resolve(null);
                        }
                    });
                });
                req.on('error', () => resolve(null));
                req.on('timeout', () => {
                    req.destroy();
                    resolve(null);
                });
            });
        },
        // 数据源2: ipapi.co (备用，英文)
        async () => {
            return new Promise((resolve) => {
                const https = require('https');
                const req = https.get(`https://ipapi.co/${cleanIP}/json/`, {
                    timeout: 2000,
                    headers: { 'User-Agent': 'node.js' }
                }, (res) => {
                    let data = '';
                    res.on('data', chunk => data += chunk);
                    res.on('end', () => {
                        try {
                            const json = JSON.parse(data);
                            if (json.country_name && json.city) {
                                // 简单的英文到中文映射
                                const countryMap = {
                                    'China': '中国',
                                    'United States': '美国',
                                    'Japan': '日本',
                                    'South Korea': '韩国',
                                    'Singapore': '新加坡',
                                    'India': '印度',
                                    'Germany': '德国',
                                    'France': '法国',
                                    'United Kingdom': '英国',
                                    'Canada': '加拿大',
                                    'Australia': '澳大利亚',
                                    'Russia': '俄罗斯',
                                    'Brazil': '巴西',
                                    'Netherlands': '荷兰',
                                    'Ireland': '爱尔兰'
                                };
                                const country = countryMap[json.country_name] || json.country_name;
                                resolve(`${country} ${json.city}`);
                            } else if (json.country_name) {
                                const countryMap = {
                                    'China': '中国',
                                    'United States': '美国',
                                    'Japan': '日本',
                                    'South Korea': '韩国',
                                    'Singapore': '新加坡',
                                    'India': '印度',
                                    'Germany': '德国',
                                    'France': '法国',
                                    'United Kingdom': '英国',
                                    'Canada': '加拿大',
                                    'Australia': '澳大利亚',
                                    'Russia': '俄罗斯',
                                    'Brazil': '巴西',
                                    'Netherlands': '荷兰',
                                    'Ireland': '爱尔兰'
                                };
                                resolve(countryMap[json.country_name] || json.country_name);
                            } else {
                                resolve(null);
                            }
                        } catch (e) {
                            resolve(null);
                        }
                    });
                });
                req.on('error', () => resolve(null));
                req.on('timeout', () => {
                    req.destroy();
                    resolve(null);
                });
            });
        }
    ];
    
    // 依次尝试数据源
    for (const source of sources) {
        try {
            const location = await source();
            if (location) {
                ipLocationCache.set(cleanIP, location);
                return location;
            }
        } catch (error) {
            continue;
        }
    }
    
    // 所有数据源都失败
    const fallback = '未知';
    ipLocationCache.set(cleanIP, fallback);
    return fallback;
}

// Administrator recalculation modifies the shared snapshot and flushes once.
async function safeWriteStats(stats) {
    if (stats !== trafficStore.get()) throw new Error('拒绝替换当前统计快照');
    trafficStore.markDirty();
    await trafficStore.flush();
}

// 信任反向代理，正确获取客户端真实IP
app.set('trust proxy', 'loopback');

// 中间件配置
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://static.cloudflareinsights.com"],
            imgSrc: ["'self'", "data:"],
            connectSrc: ["'self'", "https://cloudflareinsights.com"]
        }
    }
}));
app.use(compression());
app.use(cors());

// 访问统计中间件
app.use((req, res, next) => {
    const timestamp = new Date().toISOString();
    const ip = createClientAddress(req, { trustLoopbackProxy: IS_PRODUCTION });
    req.logClientAddress = ip;
    const userAgent = (req.get('User-Agent') || '').slice(0, 512);
    const referer = (req.get('Referer') || '').split(/[?#]/, 1)[0].slice(0, 512);
    
    // 检测是否为恶意请求
    const url = req.url.toLowerCase();
    const isMalicious = maliciousPatterns.some(pattern => pattern.test(url));

    const logEntry = {
        timestamp,
        ip,
        method: req.method,
        url: req.path.slice(0, 2048),
        userAgent,
        referer,
        isMalicious // 标记是否为恶意请求
    };

    // Counters are exact; raw diagnostic logs may shed overload instead of exhausting memory.
    if (req.path.toLowerCase().startsWith('/api/')) {
        res.once('finish', () => accessLogWriter.record({
            ...logEntry, statusCode: res.statusCode, role: req.auth?.role || null, actorId: req.auth?.userId || null,
        }));
        res.once('close', () => {
            if (!res.writableFinished) accessLogWriter.record({ ...logEntry, statusCode: null, aborted: true });
        });
    } else {
        accessLogWriter.record(logEntry);
    }
    trafficStore.record(logEntry);

    next();
});

const submissionLimit = createRateLimiter({ limit: 8, windowMs: 15 * 60 * 1000, maxKeys: 4096 });
const submissionGlobal = createRateLimiter({ limit: 100, windowMs: 60 * 1000, maxKeys: 1 });
const ownerLoginLimit = createRateLimiter({ limit: 15, windowMs: 10 * 60 * 1000, maxKeys: 4096 });
const salesLoginLimit = createRateLimiter({ limit: 25, windowMs: 10 * 60 * 1000, maxKeys: 4096 });

function enforceRate(res, result) {
    if (result.allowed) return true;
    res.set('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
    res.status(429).json({ message: '请求过于频繁，请稍后重试' });
    return false;
}

app.use((req, res, next) => {
    const route = req.path.toLowerCase().replace(/\/+$/, '');
    if (/^\/api\/(?:owner|admin|sales|session)(?:\/|$)/.test(route)) res.set('Cache-Control', 'no-store');
    if (!route.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('Origin');
    const ownOrigin = IS_PRODUCTION ?
        knownOrigins.has(origin) : ['http://', 'https://'].some(proto => origin === proto + req.get('Host'));
    if (!ownOrigin && (origin || req.get('Sec-Fetch-Site') === 'cross-site')) {
        return res.status(403).json({ message: '请从官网页面操作' });
    }
    if (req.method === 'POST') {
        const limits = {
            '/api/advisor-applications': submissionLimit,
            '/api/admin/login': ownerLoginLimit,
            '/api/owner/login': ownerLoginLimit,
            '/api/sales/login': salesLoginLimit,
        };
        const limit = limits[route];
        if (limit && !enforceRate(res, limit(req.logClientAddress))) return;
        if (route === '/api/advisor-applications' && !enforceRate(res, submissionGlobal('unknown'))) return;
    }
    return next();
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 获取当前日期(中国时区)
function getToday() {
    const now = new Date();
    const chinaTime = new Date(now.getTime() + (8 * 60 * 60 * 1000)); // UTC+8
    return chinaTime.toISOString().split('T')[0];
}

async function getStatsAsync() { return trafficStore.get(); }
function getStats() { return trafficStore.get(); }

// 静态文件服务
const reviewMediaDir = process.env.ARKSOMA_REVIEW_MEDIA_DIR;
if (process.env.NODE_ENV === 'development' && reviewMediaDir && path.isAbsolute(reviewMediaDir)) {
    app.use('/_review-media', (req, res, next) => {
        const isLoopback = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(req.get('host') || '');
        const isReviewFile = /^\/(?:manifest\.json|[a-z0-9-]+\.(?:jpe?g|png|webp|avif|gif|mp4|vtt))$/.test(req.path);
        if (!isLoopback || !isReviewFile) return res.sendStatus(404);
        res.set('Cache-Control', 'private, no-store');
        next();
    }, express.static(reviewMediaDir, { index: false, redirect: false, cacheControl: false }));
}
const publicScripts = new Set([
    'period-switcher.js', 'chart.umd.js', 'admin.mjs', 'admin-pro.mjs', 'arksoma-ui.mjs', 'session-state.mjs',
    'partner-owner.mjs', 'partner-sales.mjs', 'consultation-form.mjs', 'portfolio.mjs', 'portfolio-project.mjs', 'portfolio-detail-copy.mjs',
    'portfolio-catalog-view.mjs', 'portfolio-program-media.mjs', 'admin-program-prices.mjs',
]);
app.use((req, res, next) => {
    let pathname;
    try { pathname = decodeURIComponent(req.path); }
    catch { return res.sendStatus(400); }
    const relative = pathname.replace(/^\/+/, '');
    const extension = path.extname(relative).toLowerCase();
    const isPublicAsset = /^(?:imgs|fonts)\/[a-z0-9_./-]+$/i.test(relative) && /\.(?:avif|webp|png|jpe?g|gif|svg|ico|woff2?|ttf|otf)$/i.test(relative) && !relative.split('/').some(part => part.startsWith('.'));
    const isPublicProgramClip = /^imgs\/arksoma\/source\/(?:vpt-repair-original\.mp4|vpt-zh-cn\.vtt)$/.test(relative);
    const isPublicPage = !relative.includes('/') && (extension === '.html' || extension === '.css' || relative === 'favicon.png' || publicScripts.has(relative));
    // API and extensionless application routes continue to their explicit handlers.
    if (isPublicAsset || isPublicProgramClip || isPublicPage || pathname.startsWith('/api/')) return next();
    if (/^\/(?:|all|admin|admin-pro|flagship-journey|\d{8}|portfolio(?:\/(?:projects(?:\/[a-z0-9-]+)?|assessment|arrangements))?\/?)$/.test(pathname)) return next();
    return res.sendStatus(404);
});
app.use('/imgs/arksoma/source', express.static(PROGRAM_MEDIA_DIR, { index: false, redirect: false }));
app.use(express.static(__dirname, {
    extensions: ['html'],
    index: false,
    setHeaders: (res, path) => {
        if (path.endsWith('.html')) {
            res.set('Cache-Control', 'no-cache');
        } else if (path.endsWith('.js') || path.endsWith('.mjs')) {
            res.set('Cache-Control', 'no-cache');
        }
    }
}));

// 客户顾问申请：资料与附件一次提交，附件不会进入静态目录。
app.post('/api/advisor-applications', (req, res) => {
    if (!req.is('multipart/form-data')) return res.status(415).json({ message: '请使用官网申请表提交' });
    advisorUpload.array('attachments', 3)(req, res, async (uploadError) => {
        const uploadedFiles = req.files || [];
        const cleanupTemporaryFiles = async () => {
            await Promise.all(uploadedFiles.map((file) => fs.promises.rm(file.path, { force: true })));
        };

        if (uploadError) {
            await cleanupTemporaryFiles();
            const isTooLarge = uploadError.code === 'LIMIT_FILE_SIZE';
            return res.status(isTooLarge ? 413 : 400).json({
                success: false,
                message: isTooLarge ? '单个附件不能超过 10 MB' : '申请表或附件格式不受支持',
            });
        }

        try {
            const totalSize = uploadedFiles.reduce((sum, file) => sum + file.size, 0);
            if (totalSize > 20 * 1024 * 1024) {
                await cleanupTemporaryFiles();
                return res.status(413).json({ success: false, message: '附件总大小不能超过 20 MB' });
            }
            const usingPortfolio = req.body.portfolio === '1' || Boolean(req.body.programId);
            const portfolioPeriods = usingPortfolio && req.body.periodId ? await readCurrentPortfolioPeriods() : [];
            const input = validatedApplication(req.body, publishedPeriods, req.get('User-Agent') || '', portfolioPeriods);
            if (usingPortfolio && uploadedFiles.length) throw new Error('本次联系登记请勿提交附件');
            await Promise.all(uploadedFiles.map(verifyAdvisorAttachment));
            const result = await advisorStore.createApplication(input, uploadedFiles, null, { publicIntake: true });
            if (!result.created) await cleanupTemporaryFiles();
            return res.status(result.created ? 201 : 200).json({
                success: true,
                orderId: result.order.id,
                createdAt: result.order.createdAt,
                duplicate: !result.created,
            });
        } catch (error) {
            await cleanupTemporaryFiles();
            const status = error.statusCode === 409 ? 409 :
                /请填写|缺少提交|附件|文件类型|申请期次|提交标识|项目无效|状态无效/.test(error.message) ? 400 : 500;
            if (status === 500) console.error('顾问申请写入失败', error.code || error.name);
            return res.status(status).json({
                success: false,
                message: status < 500 ? error.message : '申请提交失败，请稍后重试',
            });
        }
    });
});

// 所有者与销售使用独立登录入口；旧 owner API 暂留给现有后台界面迁移。
app.post('/api/owner/login', adminAuth.ownerLogin);
app.post('/api/sales/login', adminAuth.salesLogin);
app.post('/api/session/logout', adminAuth.logout);
app.get('/api/session', adminAuth.session);
app.post('/api/admin/login', adminAuth.ownerLogin);
app.post('/api/admin/logout', adminAuth.logout);
app.get('/api/admin/session', adminAuth.session);
registerPartnerRoutes(app, adminAuth, partnerProgram);

// 公开商业信息只返回前端展示白名单；内部容量和提醒规则保持私有。
app.get('/api/public/catalog', async (req, res) => {
    try {
        return res.json(await businessConfigStore.getPublic());
    } catch (error) {
        console.error('读取公开商业配置失败:', error);
        return res.status(500).json({ message: '配置暂不可用' });
    }
});

async function readCurrentPortfolioPeriods() {
    const source = await fs.promises.readFile(path.join(__dirname, 'index.html'), 'utf8');
    return readPeriodOptions(source, getToday());
}

async function readPortfolioCatalog() {
    const config = await businessConfigStore.getPrivate();
    return projectPublicCatalog(config.programPricing);
}

app.get('/api/public/programs', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        return res.json(await readPortfolioCatalog());
    } catch (error) {
        console.error('读取项目目录失败:', error);
        return res.status(500).json({ message: '项目目录暂不可用，请稍后重试' });
    }
});

app.get('/api/public/program-periods', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        return res.json({ periods: await readCurrentPortfolioPeriods() });
    } catch (error) {
        console.error('读取项目期次失败:', error);
        return res.status(500).json({ message: '暂时无法读取期次，顾问可协助确认' });
    }
});

app.get('/api/owner/program-prices', adminAuth.requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const config = await businessConfigStore.getPrivate();
        const { groups, regions } = projectPublicCatalog(config.programPricing);
        const programs = PROGRAMS.map(({ id, title, group, region, billing }) => ({ id, title, group, region, billing }));
        return res.json({ programs, regions, groups, pricing: activeProgramPricing(config.programPricing) });
    } catch (error) {
        console.error('读取项目价格失败:', error);
        return res.status(500).json({ message: '项目价格暂不可用' });
    }
});

app.patch('/api/owner/program-prices', adminAuth.requireOwner, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { pricing, reason } = req.body || {};
    if (!pricing || !Number.isSafeInteger(pricing.revision) || pricing.revision < 0) {
        return res.status(400).json({ message: '项目价格版本无效，请重新载入' });
    }
    try {
        const config = await businessConfigStore.update({ programPricing: pricing }, {
            reason,
            actorId: req.auth.userId,
            programPriceRevision: pricing.revision,
        });
        return res.json({ pricing: activeProgramPricing(config.programPricing) });
    } catch (error) {
        if (error.code === 'PROGRAM_PRICE_CONFLICT') return res.status(409).json({ message: error.message });
        if (/无效|原因/.test(error.message)) return res.status(400).json({ message: error.message });
        console.error('保存项目价格失败:', error);
        return res.status(500).json({ message: '项目价格保存失败' });
    }
});

app.get('/api/owner/config', adminAuth.requireOwner, async (req, res) => {
    try {
        return res.json(await businessConfigStore.getPrivate());
    } catch (error) {
        console.error('读取商业配置失败:', error);
        return res.status(500).json({ message: '配置读取失败' });
    }
});

app.patch('/api/owner/config', adminAuth.requireOwner, async (req, res) => {
    try {
        const { reason, ...changes } = req.body || {};
        if (Object.hasOwn(changes, 'programPricing')) {
            return res.status(400).json({ message: '请从项目价格入口修改报价' });
        }
        const config = await businessConfigStore.update(changes, {
            actorId: req.auth.userId,
            reason,
        });
        return res.json({ success: true, config });
    } catch (error) {
        const validation = /原因|无效|不支持|不能为空/.test(error.message);
        return res.status(validation ? 400 : 500).json({ message: validation ? error.message : '配置保存失败' });
    }
});

app.patch('/api/owner/config/private-journal', adminAuth.requireOwner, async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ message: '公开状态无效' });
    try {
        const config = await businessConfigStore.update(
            { showPrivateJournal: req.body.enabled },
            {
                actorId: req.auth.userId,
                reason: req.body.enabled ? '所有者公开方舟生命纪行' : '所有者停止公开方舟生命纪行',
            },
        );
        return res.json({ success: true, showPrivateJournal: config.showPrivateJournal });
    } catch (error) {
        console.error('更新方舟生命纪行公开状态失败:', error);
        return res.status(500).json({ message: '公开状态保存失败' });
    }
});

// 所有者管理销售账号；账号变更会使旧会话失效。
app.get('/api/owner/staff', adminAuth.requireOwner, async (req, res) => {
    try {
        return res.json({ items: await staffStore.listSales() });
    } catch (error) {
        console.error('读取销售账号失败:', error);
        return res.status(500).json({ message: '销售账号读取失败' });
    }
});

app.post('/api/owner/staff', adminAuth.requireOwner, async (req, res) => {
    try {
        const account = await staffStore.createSales(req.body || {});
        await auditLog.append({ actorId: req.auth.userId, action: 'staff_created', targetType: 'staff', targetId: account.id });
        return res.status(201).json({ success: true, account });
    } catch (error) {
        const validation = /用户名|密码|姓名|存在/.test(error.message);
        return res.status(validation ? 400 : 500).json({ message: validation ? error.message : '销售账号创建失败' });
    }
});

app.patch('/api/owner/staff/:id/status', adminAuth.requireOwner, async (req, res) => {
    try {
        const account = await staffStore.setActive(req.params.id, req.body?.active);
        if (!account) return res.status(404).json({ message: '销售账号不存在' });
        await auditLog.append({ actorId: req.auth.userId, action: account.active ? 'staff_enabled' : 'staff_disabled', targetType: 'staff', targetId: account.id });
        return res.json({ success: true, account });
    } catch (error) {
        return res.status(500).json({ message: '账号状态保存失败' });
    }
});

app.post('/api/owner/staff/:id/reset-password', adminAuth.requireOwner, async (req, res) => {
    try {
        const account = await staffStore.resetPassword(req.params.id, req.body?.password);
        if (!account) return res.status(404).json({ message: '销售账号不存在' });
        await auditLog.append({ actorId: req.auth.userId, action: 'staff_password_reset', targetType: 'staff', targetId: account.id });
        return res.json({ success: true, account });
    } catch (error) {
        const validation = /密码/.test(error.message);
        return res.status(validation ? 400 : 500).json({ message: validation ? error.message : '密码重置失败' });
    }
});

app.post('/api/sales/change-password', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    try {
        await staffStore.changeOwnPassword(req.auth.userId, req.body?.currentPassword, req.body?.nextPassword);
        await auditLog.append({ actorId: req.auth.userId, action: 'staff_password_changed', targetType: 'staff', targetId: req.auth.userId });
        return adminAuth.logout(req, res);
    } catch (error) {
        const validation = /密码|账号/.test(error.message);
        return res.status(validation ? 400 : 500).json({ message: validation ? error.message : '密码修改失败' });
    }
});

// 答疑库按客户旅程排序：所有者维护，销售只读已发布内容。
app.get('/api/owner/knowledge', adminAuth.requireOwner, async (req, res) => {
    try {
        return res.json({ items: await knowledgeStore.list(), stages: knowledgeStore.stages });
    } catch (error) {
        return res.status(500).json({ message: '答疑库读取失败' });
    }
});

app.post('/api/owner/knowledge', adminAuth.requireOwner, async (req, res) => {
    try {
        const item = await knowledgeStore.create(req.body || {});
        await auditLog.append({ actorId: req.auth.userId, action: 'knowledge_created', targetType: 'knowledge', targetId: item.id });
        return res.status(201).json({ success: true, item });
    } catch (error) {
        const validation = /答疑|完整|来源|排序/.test(error.message);
        return res.status(validation ? 400 : 500).json({ message: validation ? error.message : '答疑创建失败' });
    }
});

app.patch('/api/owner/knowledge/:id', adminAuth.requireOwner, async (req, res) => {
    try {
        const item = await knowledgeStore.update(req.params.id, req.body || {});
        if (!item) return res.status(404).json({ message: '答疑不存在' });
        await auditLog.append({ actorId: req.auth.userId, action: 'knowledge_updated', targetType: 'knowledge', targetId: item.id });
        return res.json({ success: true, item });
    } catch (error) {
        const validation = /答疑|完整|来源|排序/.test(error.message);
        return res.status(validation ? 400 : 500).json({ message: validation ? error.message : '答疑保存失败' });
    }
});

app.get('/api/sales/knowledge', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    try {
        return res.json({ items: await knowledgeStore.list({ publishedOnly: true }), stages: knowledgeStore.stages });
    } catch (error) {
        return res.status(500).json({ message: '答疑库读取失败' });
    }
});

// 获取统计数据API
app.get(['/api/admin/stats', '/api/owner/stats'], adminAuth.requireOwner, async (req, res) => {
    try {
        const { period = 'day', filter = 'all' } = req.query;
        const classification = req.query.classification || (filter === 'blacklist' ? 'high_risk' : 'all');

        // 输入验证
        const validPeriods = ['day', 'week', 'month', 'last3days'];
        if (!validPeriods.includes(period)) {
            return res.status(400).json({ message: '无效的时间周期参数' });
        }
        const validClassifications = ['all', 'likely_human', 'automated', 'scan', 'high_risk', 'unknown'];
        if (!validClassifications.includes(classification)) {
            return res.status(400).json({ message: '无效的访问性质参数' });
        }

        // 对于last3days，我们需要从原始日志计算，因为stats.json是按天聚合的
        if (period === 'last3days') {
            try {
                const data = await getHourlyStatsFromLog();
                return res.json(data);
            } catch (error) {
                console.error('获取最近3日统计失败:', error);
                return res.status(500).json({ message: '服务器内部错误' });
            }
        }

        // 对于 day, week, month，继续使用现有的同步逻辑
        const stats = getStats();

        // 处理统计数据
        const now = new Date();
        const result = {
            totalVisits: stats.totalVisits,
            totalIPs: Object.keys(stats.ipStats).length,
            periodData: []
        };

        // 根据周期生成数据
        if (period === 'day') {
            // 最近30天
            for (let i = 29; i >= 0; i--) {
                const date = new Date(now);
                date.setDate(date.getDate() - i);
                const dateStr = date.toISOString().split('T')[0];

                const dayData = stats.daily[dateStr] || { totalVisits: 0, uniqueIPs: new Set() };
                result.periodData.push({
                    date: dateStr,
                    visits: dayData.totalVisits,
                    uniqueIPs: dayData.uniqueIPs instanceof Set ? dayData.uniqueIPs.size : (Array.isArray(dayData.uniqueIPs) ? dayData.uniqueIPs.length : 0)
                });
            }
        } else if (period === 'week') {
            // 最近12周，修复横坐标显示问题
            for (let i = 11; i >= 0; i--) {
                const weekStart = new Date(now);
                weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + i * 7));
                const weekEnd = new Date(weekStart);
                weekEnd.setDate(weekEnd.getDate() + 6);

                let weekVisits = 0;
                const weekIPs = new Set();

                for (let d = new Date(weekStart); d <= weekEnd; d.setDate(d.getDate() + 1)) {
                    const dateStr = d.toISOString().split('T')[0];
                    const dayData = stats.daily[dateStr];
                    if (dayData) {
                        weekVisits += dayData.totalVisits;
                        // 支持 Set 和 Array 两种格式
                        if (dayData.uniqueIPs instanceof Set) {
                            dayData.uniqueIPs.forEach(ip => weekIPs.add(ip));
                        } else if (Array.isArray(dayData.uniqueIPs)) {
                            dayData.uniqueIPs.forEach(ip => weekIPs.add(ip));
                        }
                    }
                }

                // 修复：使用周开始日期作为横坐标，格式化为易读格式
                const weekLabel = `${weekStart.getMonth() + 1}/${weekStart.getDate()}`;

                result.periodData.push({
                    date: weekStart.toISOString().split('T')[0], // 保持ISO格式用于图表解析
                    label: weekLabel, // 添加显示标签
                    visits: weekVisits,
                    uniqueIPs: weekIPs.size
                });
            }
        } else if (period === 'month') {
            // 最近12个月
            for (let i = 11; i >= 0; i--) {
                const month = new Date(now.getFullYear(), now.getMonth() - i, 1);
                const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 0);

                let monthVisits = 0;
                const monthIPs = new Set();

                for (let d = new Date(month); d <= monthEnd; d.setDate(d.getDate() + 1)) {
                    const dateStr = d.toISOString().split('T')[0];
                    const dayData = stats.daily[dateStr];
                    if (dayData) {
                        monthVisits += dayData.totalVisits;
                        // 支持 Set 和 Array 两种格式
                        if (dayData.uniqueIPs instanceof Set) {
                            dayData.uniqueIPs.forEach(ip => monthIPs.add(ip));
                        } else if (Array.isArray(dayData.uniqueIPs)) {
                            dayData.uniqueIPs.forEach(ip => monthIPs.add(ip));
                        }
                    }
                }

                result.periodData.push({
                    date: `${month.getFullYear()}-${(month.getMonth() + 1).toString().padStart(2, '0')}`,
                    visits: monthVisits,
                    uniqueIPs: monthIPs.size
                });
            }
        }

        // 热门IP统计 - 支持分页和过滤
        const page = parseInt(req.query.page) || 1;
        const pageSize = 20;
        
        const summary = { likely_human: 0, automated: 0, scan: 0, high_risk: 0, unknown: 0 };
        let allIPs = Object.entries(stats.ipStats)
            .map(([ip, data]) => {
                const trafficClassification = classifyTrafficSignals(data);
                summary[trafficClassification.kind] += 1;
                return {
                    ip,
                    ...data,
                    isBlacklisted: isBlacklistedIP(ip, stats.ipStats),
                    classification: trafficClassification,
                };
            })
            .sort((a, b) => b.count - a.count);
        
        if (classification !== 'all') allIPs = allIPs.filter((item) => item.classification.kind === classification);
        
        const totalIPs = allIPs.length;
        const totalPages = Math.ceil(totalIPs / pageSize);
        const startIndex = (page - 1) * pageSize;
        const endIndex = startIndex + pageSize;
        const paginatedIPs = allIPs.slice(startIndex, endIndex);

        // 获取IP地理位置
        result.topIPs = await Promise.all(paginatedIPs.map(async (item) => {
            const location = await getIPLocation(item.ip);
            return { ...item, location };
        }));
        
        // 添加分页信息
        result.pagination = {
            currentPage: page,
            pageSize: pageSize,
            totalIPs: totalIPs,
            totalPages: totalPages,
            hasNextPage: page < totalPages,
            hasPrevPage: page > 1
        };
        
        // 添加黑名单总数（用于标签页显示）
        const blacklistTotal = Object.entries(stats.ipStats)
            .filter(([ip, data]) => isBlacklistedIP(ip, stats.ipStats))
            .length;
        result.blacklistCount = blacklistTotal;
        result.summary = summary;

        res.json(result);
    } catch (error) {
        console.error('获取统计数据失败:', error);
        res.status(500).json({ message: '服务器内部错误' });
    }
});

// 新函数：从日志文件异步获取每小时统计（修复数据统计逻辑）
async function getHourlyStatsFromLog() {
    const hourlyStats = {};
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000); // 改为24小时

    // 初始化最近24小时的骨架数据
    for (let i = 0; i < 24; i++) {
        const hour = new Date(twentyFourHoursAgo);
        hour.setHours(hour.getHours() + i, 0, 0, 0);
        const hourKey = hour.toISOString();
        hourlyStats[hourKey] = {
            date: hourKey,
            visits: 0,
            uniqueIPs: new Set(),
        };
    }

    if (fs.existsSync(LOG_FILE)) {
        const readline = require('readline');
        const logStream = fs.createReadStream(LOG_FILE, { encoding: 'utf8' });
        const rl = readline.createInterface({
            input: logStream,
            crlfDelay: Infinity
        });

        for await (const line of rl) {
            try {
                if (line.trim() === '') continue;
                const logEntry = JSON.parse(line);
                const logDate = new Date(logEntry.timestamp);

                if (logDate >= twentyFourHoursAgo) {
                    const hourKey = new Date(logDate.getFullYear(), logDate.getMonth(), logDate.getDate(), logDate.getHours()).toISOString();
                    if (hourlyStats[hourKey]) {
                        hourlyStats[hourKey].visits++;
                        hourlyStats[hourKey].uniqueIPs.add(logEntry.ip);
                    }
                }
            } catch (e) {
                // 忽略无法解析的行
            }
        }
    }

    const periodData = Object.values(hourlyStats).map(hourData => ({
        date: hourData.date,
        visits: hourData.visits,
        uniqueIPs: hourData.uniqueIPs.size,
    }));

    // 由于是独立接口，这里也返回 topIPs
    const stats = getStats();
    const topIPs = Object.entries(stats.ipStats)
        .map(([ip, data]) => ({ ip, ...data }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

    return { periodData, topIPs };
}

// 获取实时数据
app.get(['/api/admin/realtime', '/api/owner/realtime'], adminAuth.requireOwner, (req, res) => {
    try {
        const stats = getStats();
        const today = getToday();
        const todayData = stats.daily[today] || { totalVisits: 0, uniqueIPs: [] };

        res.json({
            todayVisits: todayData.totalVisits,
            todayUniqueIPs: todayData.uniqueIPs instanceof Set ? todayData.uniqueIPs.size : (Array.isArray(todayData.uniqueIPs) ? todayData.uniqueIPs.length : 0),
            totalVisits: stats.totalVisits,
            totalIPs: Object.keys(stats.ipStats).length
        });
    } catch (error) {
        console.error('获取实时数据失败:', error);
        res.status(500).json({ message: '服务器内部错误' });
    }
});

// 重新计算恶意请求次数（管理员工具）
app.post(['/api/admin/recalculate', '/api/owner/recalculate'], adminAuth.requireOwner, async (req, res) => {
    try {
        const maliciousCounts = await recalculateMaliciousCount();
        res.json({ 
            success: true, 
            message: '重新计算完成',
            updatedIPs: Object.keys(maliciousCounts).length
        });
    } catch (error) {
        console.error('重新计算失败:', error);
        res.status(500).json({ success: false, message: '重新计算失败' });
    }
});

// 顾问申请后台接口
app.get(['/api/admin/applications', '/api/owner/applications'], adminAuth.requireOwner, async (req, res) => {
    try {
        const result = await advisorStore.listApplications({
            status: req.query.status,
            periodId: req.query.periodId,
            query: req.query.query,
            page: req.query.page,
            pageSize: req.query.pageSize,
        });
        res.json(result);
    } catch (error) {
        console.error('读取顾问申请失败:', error);
        res.status(500).json({ message: '订单读取失败' });
    }
});

app.get(['/api/admin/applications/:id', '/api/owner/applications/:id'], adminAuth.requireOwner, async (req, res) => {
    try {
        const order = await advisorStore.getApplication(req.params.id);
        if (!order) return res.status(404).json({ message: '订单不存在' });
        return res.json(order);
    } catch (error) {
        console.error('读取订单详情失败:', error);
        return res.status(500).json({ message: '订单读取失败' });
    }
});

app.patch(['/api/admin/applications/:id', '/api/owner/applications/:id'], adminAuth.requireOwner, async (req, res) => {
    try {
        const order = await advisorStore.updateApplication(req.params.id, {
            status: req.body.status,
            adminNote: req.body.adminNote,
        });
        if (!order) return res.status(404).json({ message: '订单不存在' });
        return res.json({ success: true, order });
    } catch (error) {
        const isValidationError = error.message === '无效的订单状态';
        return res.status(isValidationError ? 400 : 500).json({ message: isValidationError ? error.message : '订单更新失败' });
    }
});

app.get([
    '/api/admin/applications/:id/attachments/:attachmentId',
    '/api/owner/applications/:id/attachments/:attachmentId',
], adminAuth.requireOwner, async (req, res) => {
    try {
        const attachment = await advisorStore.getAttachment(req.params.id, req.params.attachmentId);
        if (!attachment) return res.status(404).json({ message: '附件不存在' });
        return res.download(attachment.path, attachment.displayName);
    } catch (error) {
        console.error('附件下载失败:', error);
        return res.status(404).json({ message: '附件不可用' });
    }
});

// 角色隔离的客户管理接口。
app.get('/api/owner/customers', adminAuth.requireOwner, async (req, res) => {
    try {
        return res.json(await advisorStore.listForPrincipal(req.auth, req.query));
    } catch (error) {
        console.error('读取客户列表失败:', error);
        return res.status(500).json({ message: '客户读取失败' });
    }
});

app.get('/api/owner/customers/:id', adminAuth.requireOwner, async (req, res) => {
    try {
        const customer = await advisorStore.getApplication(req.params.id);
        if (!customer) return res.status(404).json({ message: '客户不存在' });
        const linkedOrders = await partnerProgram.ordersForCustomer(req.auth, customer.id);
        return res.set('Cache-Control', 'no-store').json({ ...customer, linkedOrders });
    } catch (error) {
        console.error('读取客户详情失败', error.name);
        return res.status(500).json({ message: '客户详情暂不可用' });
    }
});

app.patch('/api/owner/customers/:id/assignment', adminAuth.requireOwner, async (req, res) => {
    try {
        const salesId = req.body?.salesId;
        if (salesId !== null && typeof salesId !== 'string') return res.status(400).json({ message: '请选择有效销售账号' });
        if (salesId && !(await staffStore.listSales()).some(item => item.id === salesId && item.active)) {
            return res.status(400).json({ message: '请选择已启用的销售账号' });
        }
        const customer = await advisorStore.assignSales(req.params.id, salesId);
        if (!customer) return res.status(404).json({ message: '客户不存在' });
        await auditLog.append({
            actorId: req.auth.userId,
            action: 'customer_assigned',
            targetType: 'customer',
            targetId: customer.id,
            assignedSalesId: customer.assignedSalesId,
        });
        return res.json({ success: true, customer });
    } catch (error) {
        console.error('分配客户失败:', error);
        return res.status(500).json({ message: '客户分配失败' });
    }
});

app.post('/api/owner/customers/:id/membership', adminAuth.requireOwner, async (req, res) => {
    try {
        const config = await businessConfigStore.getPrivate();
        const type = req.body?.type;
        let customer;
        if (type === 'owner_adjusted') {
            customer = await advisorStore.adjustMembership(req.params.id, {
                expiresAt: req.body?.expiresAt,
                reason: req.body?.reason,
                actorId: req.auth.userId,
            });
        } else if (type === 'plan_confirmed' || type === 'fee_renewed') {
            if (req.body?.firstActivation === true && (type !== 'plan_confirmed' ||
                typeof req.body.reason !== 'string' || !req.body.reason.trim() || req.body.reason.length > 400)) {
                return res.status(400).json({ message: '请填写已确认的首期方案依据' });
            }
            customer = await advisorStore.recordMembershipEvent(req.params.id, {
                type,
                actorId: req.auth.userId,
                months: config.membershipMonths,
                priceSnapshot: type === 'plan_confirmed' ? config.fullPlanPrice : config.membershipFee,
                bookingId: req.body?.bookingId,
                firstActivation: req.body?.firstActivation === true,
                reason: req.body?.firstActivation === true ? req.body.reason : '',
            });
        } else {
            return res.status(400).json({ message: '不支持的会员操作' });
        }
        if (!customer) return res.status(404).json({ message: '客户不存在' });
        await auditLog.append({
            actorId: req.auth.userId,
            action: `membership_${type}`,
            targetType: 'customer',
            targetId: customer.id,
            membershipExpiresAt: customer.membershipExpiresAt,
            reason: req.body?.reason || '',
        });
        return res.json({ success: true, customer });
    } catch (error) {
        const status = error.statusCode || (/会员|到期|原因|日期|价格|不支持|缺少/.test(error.message) ? 400 : 500);
        return res.status(status).json({ message: status < 500 ? error.message : '会员操作失败' });
    }
});

app.get('/api/sales/customers', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    try {
        const result = await advisorStore.listForPrincipal(req.auth, req.query);
        return res.set('Cache-Control', 'no-store').json({ ...result, items: result.items.map(salesCustomerView) });
    } catch (error) {
        console.error('读取销售客户失败:', error);
        return res.status(500).json({ message: '客户读取失败' });
    }
});

function salesCustomerMutation(operation) {
    return async (req, res) => {
        res.set('Cache-Control', 'no-store');
        if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
        if (!req.is('application/json') || !req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({ message: '请提交所需数据' });
        }
        try {
            const { order, created } = await operation(req);
            return res.status(created ? 201 : 200).json({ customer: salesCustomerView(order) });
        } catch (error) {
            if ([400, 403, 404, 409].includes(error.statusCode)) {
                return res.status(error.statusCode).json({ message: error.message });
            }
            console.error('销售线索处理失败', { error: error.name });
            return res.status(500).json({ message: '处理线索失败，请稍后重试' });
        }
    };
}

app.post('/api/sales/customers', adminAuth.requireSalesOrOwner, salesCustomerMutation(async req => {
    await partnerProgram.assertSalesLeadAllowed(req.auth);
    return advisorStore.createSalesLead(req.body, req.auth);
}));

app.patch('/api/sales/customers/:id/follow-up', adminAuth.requireSalesOrOwner, salesCustomerMutation(async req => ({
    order: await advisorStore.updateSalesFollowUp(req.params.id, req.body, req.auth),
})));

app.patch('/api/sales/customers/:id/consultation', adminAuth.requireSalesOrOwner, salesCustomerMutation(async req => ({
    order: await advisorStore.updateConsultation(req.params.id, req.body, req.auth),
})));

app.get('/api/sales/customers/:id', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    const customer = await advisorStore.getApplication(req.params.id);
    if (!customer) return res.status(404).json({ message: '客户不存在' });
    if (customer.assignedSalesId !== req.auth.userId) return res.status(403).json({ message: '无权访问该客户' });
    return res.set('Cache-Control', 'no-store').json(salesCustomerView(customer));
});

app.post('/api/sales/customers/:id/internal-bookings', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    try {
        const customer = await advisorStore.getApplication(req.params.id);
        if (!customer) return res.status(404).json({ message: '客户不存在' });
        if (customer.assignedSalesId !== req.auth.userId) return res.status(403).json({ message: '无权访问该客户' });
        const booking = await advisorStore.createInternalBooking(req.params.id, req.body || {}, req.auth);
        await auditLog.append({
            actorId: req.auth.userId,
            action: 'internal_booking_created',
            targetType: 'customer',
            targetId: customer.id,
            bookingId: booking.id,
        });
        return res.status(201).json({ success: true, booking });
    } catch (error) {
        const status = error.statusCode || (/会员|期次|人数|无权/.test(error.message) ? 400 : 500);
        return res.status(status).json({ message: status < 500 ? error.message : '后续预约创建失败' });
    }
});

app.patch('/api/owner/customers/:id/consultation', adminAuth.requireOwner, async (req, res) => {
    try {
        const { consultation } = await advisorStore.updateConsultation(req.params.id, req.body || {}, req.auth);
        return res.json({ success: true, consultation });
    } catch (error) {
        return res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : '咨询安排暂不可用' });
    }
});

app.patch('/api/owner/customers/:id/internal-bookings/:bookingId', adminAuth.requireOwner, async (req, res) => {
    try {
        const { id, bookingId } = req.params;
        const review = () => advisorStore.reviewBooking(id, bookingId, req.body || {}, req.auth);
        const booking = req.body?.status === 'cancelled'
            ? await partnerProgram.cancelBooking(req.auth, id, bookingId, review)
            : await review();
        return res.json({ success: true, booking });
    } catch (error) {
        return res.status(error.statusCode || 500).json({ message: error.statusCode ? error.message : '预约审核暂不可用' });
    }
});

function serviceCaseErrorResponse(res, error, fallback) {
    if (/无权|仅所有者/.test(error.message)) return res.status(403).json({ message: error.message });
    if (/不存在/.test(error.message)) return res.status(404).json({ message: error.message });
    if (/不能为空|不支持|无效|不完整|十五章/.test(error.message)) return res.status(400).json({ message: error.message });
    console.error(`${fallback}:`, error);
    return res.status(500).json({ message: fallback });
}

app.get('/api/owner/service-cases', adminAuth.requireOwner, async (req, res) => {
    try {
        return res.json({ items: await serviceCaseStore.listForPrincipal(req.auth) });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '服务案例读取失败');
    }
});

app.post('/api/owner/customers/:id/service-cases', adminAuth.requireOwner, async (req, res) => {
    try {
        const customer = await advisorStore.getApplication(req.params.id);
        if (!customer) return res.status(404).json({ message: '客户不存在' });
        const serviceCase = await serviceCaseStore.createCase({
            customerId: customer.id,
            periodId: req.body?.periodId,
            periodLabel: req.body?.periodLabel,
            assignedSalesId: req.body?.assignedSalesId || customer.assignedSalesId,
        }, req.auth);
        return res.status(201).json({ success: true, serviceCase });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '服务案例创建失败');
    }
});

app.patch('/api/owner/service-cases/:id/payment', adminAuth.requireOwner, async (req, res) => {
    try {
        const serviceCase = await serviceCaseStore.confirmPayment(req.params.id, req.body || {}, req.auth);
        return res.json({ success: true, serviceCase });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '付款确认失败');
    }
});

app.patch('/api/owner/service-cases/:id/progress', adminAuth.requireOwner, async (req, res) => {
    try {
        const serviceCase = await serviceCaseStore.updateProgress(req.params.id, req.body?.status, req.auth);
        return res.json({ success: true, serviceCase });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '服务进度更新失败');
    }
});

app.patch('/api/owner/service-cases/:id/journal', adminAuth.requireOwner, async (req, res) => {
    try {
        const serviceCase = await serviceCaseStore.updateJournal(req.params.id, req.body || {}, req.auth);
        return res.json({ success: true, serviceCase });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '生命纪行状态更新失败');
    }
});

app.get('/api/sales/service-cases', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    try {
        const cases = await serviceCaseStore.listForPrincipal(req.auth);
        return res.set('Cache-Control', 'no-store').json({ items: cases.map(salesServiceCaseView) });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '服务案例读取失败');
    }
});

app.patch('/api/sales/service-cases/:id/progress', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    try {
        const serviceCase = await serviceCaseStore.updateProgress(req.params.id, req.body?.status, req.auth);
        return res.set('Cache-Control', 'no-store').json({ success: true, serviceCase: salesServiceCaseView(serviceCase) });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '服务进度更新失败');
    }
});

app.patch('/api/sales/service-cases/:id/journal', adminAuth.requireSalesOrOwner, async (req, res) => {
    if (req.auth.role !== 'sales') return res.status(403).json({ message: '请使用销售账号' });
    try {
        const serviceCase = await serviceCaseStore.updateJournal(req.params.id, req.body || {}, req.auth);
        return res.set('Cache-Control', 'no-store').json({ success: true, serviceCase: salesServiceCaseView(serviceCase) });
    } catch (error) {
        return serviceCaseErrorResponse(res, error, '生命纪行状态更新失败');
    }
});

// 管理后台保留非默认入口，减少自动扫描噪声；真正安全性由服务端会话保证。
app.get('/admin-pro', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin-pro.html'));
});

app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin.html'));
});

const portfolioTemplatePath = path.join(__dirname, 'portfolio.html');
const catalogView = import('./portfolio-catalog-view.mjs');

function selectPortfolioView(template, view) {
    return template
        .replace('data-view="home"', 'data-view="' + view + '"')
        .replace('data-page="home"', 'data-page="home" hidden')
        .replace('data-page="' + view + '" hidden', 'data-page="' + view + '"');
}

app.get(['/portfolio/projects', '/portfolio/projects/:programId'], async (req, res, next) => {
    const { programId } = req.params;
    if (programId === RETIRED_PROGRAM_ID) return res.redirect('/portfolio/projects');
    if (programId && !PROGRAMS.some(program => program.id === programId)) return res.sendStatus(404);
    res.set('Cache-Control', 'no-cache');
    const view = programId ? 'program' : 'projects';
    const templateRequest = fs.promises.readFile(portfolioTemplatePath, 'utf8');
    try {
        const [template, catalog] = await Promise.all([
            templateRequest,
            readPortfolioCatalog(),
        ]);
        const seed = JSON.stringify(catalog).replace(/</g, '\\u003c');
        let html = selectPortfolioView(template, view).replace('<!-- portfolio-catalog-seed -->',
            () => '<script type="application/json" id="portfolioCatalogSeed">' + seed + '</script>');
        if (!programId) {
            const { catalogSelection, catalogFilters, catalogRows } = await catalogView;
            const { group, selected } = catalogSelection(catalog, new URL(req.originalUrl, 'http://localhost').searchParams);
            html = html
                .replace('id="catalogContent" aria-busy="true"', 'id="catalogContent" aria-busy="false"')
                .replace('id="catalogList"', 'id="catalogList" data-initial-group="' + group + '"')
                .replace('<!-- portfolio-catalog-filters -->', () => catalogFilters(catalog.groups, group))
                .replace('<!-- portfolio-catalog-list --><p>正在读取项目目录…</p>',
                    () => catalogRows(catalog.programs, group, selected?.id));
        }
        return res.type('html').send(html);
    } catch (error) {
        console.error('准备项目目录失败:', error);
        return templateRequest.then(template => res.type('html').send(selectPortfolioView(template, view)), next);
    }
});

app.get(['/', '/portfolio'], (req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(portfolioTemplatePath);
});

app.get(['/portfolio/assessment', '/portfolio/arrangements'], async (req, res, next) => {
    try {
        const view = req.path.replace(/\/$/, '').split('/').pop();
        const template = await fs.promises.readFile(portfolioTemplatePath, 'utf8');
        return res.set('Cache-Control', 'no-cache').type('html').send(selectPortfolioView(template, view));
    } catch (error) {
        return next(error);
    }
});

// 月度脚本仍生成 index.html，作为当前旗舰期次及既有预约入口。
app.get('/flagship-journey', (req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'index.html'));
});

// 启动服务器
const server = app.listen(PORT, '127.0.0.1', () => {
    console.log(`方舟计划网站服务器运行在端口 ${PORT}`);
    console.log(`访问地址: http://localhost:${PORT}`);
    console.log(`管理后台: http://localhost:${PORT}/admin-pro`);
});

// Stop accepting requests, then persist the final shared snapshot.
let shuttingDown = false;
async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    const timeout = setTimeout(() => process.exit(1), 10000);
    timeout.unref();
    server.close(async () => {
        try { await Promise.all([trafficStore.close(), accessLogWriter.close()]); process.exit(0); }
        catch (error) { console.error('统计保存失败:', error.message); process.exit(1); }
    });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
