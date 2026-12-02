// SureStep AI Agent 注册表与业务系统接口（预留）
// ------------------------------------------------------------
// 这里只定义接口，不包含任何密钥。真实连接时：
//   - 在后端（例如 Railway 上的服务）保存密钥，前端只填后端网址
//   - 把下面 INTEGRATIONS 对应项的 endpoint 改成后端地址即可
// 未填写 endpoint 的系统一律显示“接口已预留，未连接”，不会发出任何网络请求。
// ------------------------------------------------------------

export const INTEGRATIONS = {
  aiGateway: { name: 'AI Agent 网关', endpoint: null, note: '对话与任务执行（建议部署在 Railway 后端）' },
  crm:       { name: 'CRM',          endpoint: null, module: 'crm' },
  clients:   { name: 'Clients',      endpoint: null, module: 'customers' },
  quotation: { name: 'Quotation',    endpoint: null, module: 'quotation' },
  invoice:   { name: 'Invoice',      endpoint: null, module: 'invoice' },
  jobs:      { name: 'Jobs',         endpoint: null, module: 'jobs' },
  warranty:  { name: 'Warranty',     endpoint: null, module: 'warranty' },
  metaAds:   { name: 'Meta Ads',     endpoint: null },
  database:  { name: '数据库',        endpoint: null },
  railway:   { name: 'Railway',      endpoint: null }
};

export const AGENTS = {
  terence: {
    title: 'CEO 指挥中心',
    mission: '统筹全公司 AI 团队，查看业绩、审批报价与安排任务。',
    integrations: ['crm', 'quotation', 'invoice', 'jobs', 'database'],
    actions: ['查看今日业绩总览', '审批待处理报价', '给团队分配任务', '召开晨会'],
    kpis: [['本月询盘', '—'], ['待审批报价', '—'], ['进行中工程', '—']]
  },
  marketing: {
    title: 'AI 营销经理工作台',
    mission: '制定营销策略、内容排期与活动计划，跟进各渠道表现。',
    integrations: ['crm', 'metaAds', 'database'],
    actions: ['生成本周营销计划', '整理竞争对手动态', '制定节日推广活动', '汇总渠道数据'],
    kpis: [['进行中活动', '—'], ['本周内容', '—'], ['线索转化率', '—']]
  },
  brand: {
    title: 'AI 品牌大使工作台',
    mission: '负责品牌形象、社交媒体内容与客户口碑维护。',
    integrations: ['clients', 'warranty', 'database'],
    actions: ['撰写社媒贴文', '回复客户评价', '准备案例展示', '检查品牌规范'],
    kpis: [['待发布内容', '—'], ['新增评价', '—'], ['品牌提及', '—']]
  },
  ads: {
    title: 'AI 广告投手工作台',
    mission: '管理 Meta Ads 广告投放、预算分配与广告素材测试。',
    integrations: ['metaAds', 'crm', 'database'],
    actions: ['查看广告表现', '优化预算分配', '生成广告文案', '建立 A/B 测试'],
    kpis: [['今日花费', '—'], ['CPL', '—'], ['ROAS', '—']]
  },
  sales: {
    title: 'AI 销售顾问工作台',
    mission: '跟进客户询盘，生成报价并安排工程与售后保修。',
    integrations: ['crm', 'clients', 'quotation', 'invoice', 'jobs', 'warranty'],
    actions: ['跟进新询盘', '生成报价单', '安排现场勘察', '查询保修记录'],
    kpis: [['新询盘', '—'], ['待跟进', '—'], ['本月成交', '—']]
  }
};

export function integrationStatus(key) {
  const item = INTEGRATIONS[key];
  return { key, name: item?.name || key, connected: Boolean(item?.endpoint) };
}

// 向 AI Agent 发送消息。未连接网关时返回明确的离线说明，不伪造 AI 回复。
export async function sendAgentMessage(agentId, text) {
  const gateway = INTEGRATIONS.aiGateway.endpoint;
  if (!gateway) {
    return { ok: false, offline: true, reply: 'AI Agent 网关尚未连接。接口已预留，连接后即可在此直接对话与执行任务。' };
  }
  const response = await fetch(`${gateway.replace(/\/$/, '')}/agents/${encodeURIComponent(agentId)}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  });
  if (!response.ok) throw new Error(`AI 网关返回 ${response.status}`);
  const data = await response.json();
  return { ok: true, reply: data.reply ?? '' };
}

// ---------- 今日任务（真实数据接口） ----------
// 优先级：1) INTEGRATIONS.aiGateway / database 接口（真实系统）  2) data/tasks.json（可手动编辑）
const MODULE_NAMES = { campaign: '营销活动', task: '任务', crm: 'CRM', clients: 'Clients', quotation: '报价', invoice: '发票', jobs: '工程', warranty: '保修', metaAds: 'Meta Ads' };
export const moduleName = key => MODULE_NAMES[key] || key;
let taskCache = null;
export async function loadAllTasks(force = false) {
  if (taskCache && (!force || bridge.connected)) return taskCache;
  const endpoint = INTEGRATIONS.database.endpoint || INTEGRATIONS.aiGateway.endpoint;
  if (endpoint) {
    try {
      const r = await fetch(`${endpoint.replace(/\/$/, '')}/office/tasks`);
      if (r.ok) { const data = await r.json(); taskCache = { source: '真实数据', live: true, ...data }; return taskCache; }
    } catch (error) { console.warn('任务接口连接失败，改用本地任务文件', error); }
  }
  try {
    const r = await fetch('./data/tasks.json', { cache: 'no-store' });
    const data = await r.json();
    if (bridge.connected) return taskCache;   // 读档期间业务系统的真实资料已经到了：不要覆盖
    taskCache = { source: data.source || '本地任务文件', live: false, updatedAt: data.updatedAt, agents: data.agents || {} };
  } catch { taskCache = { source: '无数据', live: false, agents: {} }; }
  // 合并在办公室里手动派发的任务（保存在本机浏览器）
  for (const [id, list] of Object.entries(loadAssigned())) (taskCache.agents[id] ||= []).push(...list);
  return taskCache;
}

// ---------- 派任务 ----------
// 已连接 AI 网关：发到 POST {网关}/office/tasks；未连接：只保存在本机浏览器，并标明"本地模拟"。
const ASSIGNED_KEY = 'surestep-assigned-tasks';
function loadAssigned() { try { return JSON.parse(localStorage.getItem(ASSIGNED_KEY)) || {}; } catch { return {}; } }
export function saveAssigned() {
  if (!taskCache) return;
  const out = {};
  for (const [id, list] of Object.entries(taskCache.agents)) { const mine = list.filter(t => t.assigned); if (mine.length) out[id] = mine; }
  localStorage.setItem(ASSIGNED_KEY, JSON.stringify(out));
}
export async function assignAgentTask(agentId, title, module) {
  if (bridge.connected) {
    const result = await assignViaBusinessSystem(agentId, title);
    return { title, module, remote: true, viaBusinessSystem: true, ok: !!result.ok, code: result.code };
  }
  const all = await loadAllTasks();
  const task = { title, module, progress: 0, detail: '刚派发', assigned: true, createdAt: Date.now() };
  const gateway = INTEGRATIONS.aiGateway.endpoint;
  if (gateway) {
    try {
      const r = await fetch(`${gateway.replace(/\/$/, '')}/office/tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId, title, module }) });
      if (r.ok) { task.detail = '已发送到 AI 网关'; task.remote = true; }
    } catch (error) { console.warn('派任务接口连接失败，先保存在本机', error); }
  }
  if (!task.remote) task.detail = '本地模拟进度（AI 网关未连接）';
  (all.agents[agentId] ||= []).push(task);
  saveAssigned();
  return task;
}
// 本地模拟：员工在电脑前工作时，派发的任务慢慢推进；返回刚完成的任务
export function advanceAssigned(agentId, amount) {
  const list = taskCache?.agents?.[agentId]; if (!list) return null;
  const t = list.find(x => x.assigned && !x.remote && x.progress < 1); if (!t) return null;
  const before = Math.floor(t.progress * 20);
  t.progress = Math.min(1, t.progress + amount);
  if (t.progress >= 1) { t.detail = '已完成（本地模拟）'; saveAssigned(); return t; }
  if (Math.floor(t.progress * 20) !== before) saveAssigned();   // 每 5% 存一次
  return null;
}
export function hasPendingAssigned(agentId) { return !!taskCache?.agents?.[agentId]?.some(t => t.assigned && !t.remote && t.progress < 1); }
export function clearAssigned() { localStorage.removeItem(ASSIGNED_KEY); taskCache = null; }
export async function loadAgentTasks(agentId) {
  const all = await loadAllTasks();
  return { source: all.source, live: all.live, updatedAt: all.updatedAt, tasks: all.agents[agentId] || [] };
}

// ---------- 连接 SureStep 业务系统（bs.surestep.asia）的桥接 ----------
// 业务系统只接受自己网站发出的请求，所以由业务系统"扩展区"里的桥接页面（office-bridge）打开本办公室，
// 再用浏览器的 postMessage 把任务传过来；派任务也交回桥接页面，由 Owner 确认后送进业务系统。
// 这里不保存任何密码或 Token，只接受来自下面网址的消息。
export const BUSINESS_SYSTEM = { name: 'SureStep 业务系统', origins: ['https://bs.surestep.asia'] };
// 只在本机开发时（办公室开在 127.0.0.1 / localhost）额外接受本机的模拟业务系统，方便测试
if (['127.0.0.1', 'localhost'].includes(location.hostname)) BUSINESS_SYSTEM.origins.push('http://localhost:4180');
// 业务系统员工 ID ↔ 办公室人物（按职位对应）
const BS_AGENT = { 'marketing-manager': 'marketing', 'brand-ambassador': 'brand', 'ads-specialist': 'ads', 'sales-consultant': 'sales' };
const OFFICE_TO_BS = Object.fromEntries(Object.entries(BS_AGENT).map(([k, v]) => [v, k]));
const STATUS_PROGRESS = { TODO: 0.05, READY: 0.15, IN_PROGRESS: 0.5, REVISION_REQUESTED: 0.45, BLOCKED: 0.4, AWAITING_APPROVAL: 0.85, COMPLETED: 1, CANCELLED: 0 };
const STATUS_TEXT = { TODO: '待开始', READY: '就绪', IN_PROGRESS: '进行中', REVISION_REQUESTED: '需要修改', BLOCKED: '受阻', AWAITING_APPROVAL: '等待你审批', COMPLETED: '已完成', CANCELLED: '已取消' };
let homeStats = null;
export const getHomeStats = () => homeStats;
const bridge = { port: null, origin: null, connected: false, listeners: new Set(), pending: new Map() };
export const bridgeConnected = () => bridge.connected;
export const onTasksChanged = fn => bridge.listeners.add(fn);
export const canAssignTo = officeId => !bridge.connected || Boolean(OFFICE_TO_BS[officeId]);

function mapBusinessTasks(payload) {
  const agents = {};
  for (const t of Array.isArray(payload.tasks) ? payload.tasks : []) {
    const id = BS_AGENT[t.assignedAgentId]; if (!id || t.status === 'CANCELLED') continue;
    const status = String(t.status || '');
    (agents[id] ||= []).push({
      title: String(t.title || '（无标题）').slice(0, 120), module: t.campaignName ? 'campaign' : 'task',
      moduleLabel: t.campaignName ? String(t.campaignName).slice(0, 24) : '任务',
      progress: STATUS_PROGRESS[status] ?? 0.1,
      detail: [STATUS_TEXT[status] || status, t.stageName, t.dueAt ? `截止 ${String(t.dueAt).slice(0, 10)}` : ''].filter(Boolean).join(' · '),
      status
    });
  }
  return agents;
}

export function startBusinessBridge() {
  if (!window.opener) return false;
  window.addEventListener('message', event => {
    if (!BUSINESS_SYSTEM.origins.includes(event.origin) || event.source !== window.opener) return;
    const msg = event.data; if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
    if (msg.type === 'surestep-office/tasks') {
      bridge.connected = true; bridge.origin = event.origin;
      taskCache = { source: BUSINESS_SYSTEM.name, live: true, updatedAt: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }), agents: mapBusinessTasks(msg) };
      bridge.listeners.forEach(fn => { try { fn(); } catch { /* 忽略 */ } });
    } else if (msg.type === 'surestep-office/home' && msg.home && typeof msg.home === 'object') {
      const h = msg.home, num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
      homeStats = { live: true, counts: { campaigns: num(h.counts?.campaigns), openTasks: num(h.counts?.openTasks), pendingApprovals: num(h.counts?.pendingApprovals) },
        budgetPct: num(h.budget?.percentage), costUsd: num(h.costUsd),
        recent: (Array.isArray(h.recent) ? h.recent : []).slice(0, 4).map(r => ({ eventType: String(r?.eventType || ''), agentName: OFFICE_NAMES[BS_AGENT[r?.agentId]] || String(r?.agentName || ''), campaignName: String(r?.campaignName || ''), occurredAt: String(r?.occurredAt || '') })) };
      bridge.listeners.forEach(fn => { try { fn(); } catch { /* 忽略 */ } });
    } else if (msg.type === 'surestep-office/assign-result' && bridge.pending.has(msg.requestId)) {
      bridge.pending.get(msg.requestId)(msg); bridge.pending.delete(msg.requestId);
    }
  });
  // 告诉桥接页面：办公室已准备好（只发给业务系统网址）
  for (const origin of BUSINESS_SYSTEM.origins) { try { window.opener.postMessage({ type: 'surestep-office/ready' }, origin); } catch { /* 忽略 */ } }
  return true;
}

// 通过业务系统派任务：桥接页面会弹出确认框，Owner 同意后才真正送出
export function assignViaBusinessSystem(officeId, title) {
  const agentId = OFFICE_TO_BS[officeId];
  if (!bridge.connected || !agentId) return Promise.resolve({ ok: false, code: 'BRIDGE_UNAVAILABLE' });
  const requestId = crypto.randomUUID();
  return new Promise(resolve => {
    const timer = setTimeout(() => { bridge.pending.delete(requestId); resolve({ ok: false, code: 'TIMEOUT' }); }, 600000);
    bridge.pending.set(requestId, result => { clearTimeout(timer); resolve(result); });
    window.opener.postMessage({ type: 'surestep-office/assign', requestId, agentId, message: String(title).slice(0, 500) }, bridge.origin);
  });
}

// ---------- 待审批汇总（业务系统里状态为 AWAITING_APPROVAL 的任务） ----------
const OFFICE_NAMES = { marketing: 'Ethan', brand: 'Ava', ads: 'Ryan', sales: 'Sophia', terence: 'Terence' };
export function approvalSummary() {
  const out = { total: 0, byAgent: {}, items: [], live: !!taskCache?.live };
  for (const [id, list] of Object.entries(taskCache?.agents || {})) for (const t of list) {
    if (t.status !== 'AWAITING_APPROVAL') continue;
    out.total++; out.byAgent[id] = (out.byAgent[id] || 0) + 1; out.items.push({ agent: id, agentName: OFFICE_NAMES[id] || id, title: t.title });
  }
  return out;
}
