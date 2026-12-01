// test/auth.test.js — 纯 Node 环境下的逻辑自测，不需要浏览器
// 跑法: node test/auth.test.js
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;

function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' -> ' + detail : ''}`); }
}

// ── 1. manifest 结构校验 ─────────────────────────────────────
console.log('\n[1] manifest.json');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8'));

check('manifest_version 是 3', manifest.manifest_version === 3);
check('声明 downloads 权限', manifest.permissions.includes('downloads'));
check('声明 cookies 权限', manifest.permissions.includes('cookies'),
  '没有 cookies 权限就读不到 refresh_token');

const hosts = manifest.host_permissions || [];
check('host_permissions 用 /* 通配', hosts.every(h => h.endsWith('/*')),
  'MV3 不接受带尾斜杠的写法: ' + hosts.join(','));
check('覆盖 chatgpt.com', hosts.some(h => h.includes('chatgpt.com')));
check('覆盖 chat.openai.com', hosts.some(h => h.includes('chat.openai.com')));

check('service_worker 指向 background.js', manifest.background.service_worker === 'background.js');
check('popup 指向 popup/popup.html', manifest.action.default_popup === 'popup/popup.html');

// 图标文件真的存在
for (const [size, rel] of Object.entries(manifest.icons)) {
  check(`icon ${size} 存在`, fs.existsSync(path.join(ROOT, 'extension', rel)), rel);
}

// ── 2. generateCodexAuthJson 逻辑 ────────────────────────────
console.log('\n[2] generateCodexAuthJson');

// 把 popup.js 塞进一个假 DOM 沙箱里，只为了拿到函数
const popupSrc = fs.readFileSync(path.join(ROOT, 'extension/popup/popup.js'), 'utf8');
const sandbox = {
  document: {
    addEventListener() {},
    getElementById() { return { classList: { add() {}, remove() {} }, textContent: '', className: '', src: '', addEventListener() {} }; }
  },
  chrome: { runtime: { sendMessage() {}, lastError: null }, tabs: { create() {} } },
  navigator: { clipboard: { writeText: () => Promise.resolve() } },
  setInterval: () => 0,
  clearInterval: () => {},
  setTimeout: () => 0,
  // 浏览器全局，Node 里要手动补
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  unescape: global.unescape,
  encodeURIComponent,
  console
};
vm.createContext(sandbox);
vm.runInContext(popupSrc, sandbox);

check('generateCodexAuthJson 已定义', typeof sandbox.generateCodexAuthJson === 'function');

// 造一个假 session
const now = Math.floor(Date.now() / 1000);
const fakeSession = {
  accessToken: 'header.' + Buffer.from(JSON.stringify({ exp: now + 864000 })).toString('base64url') + '.sig',
  sessionToken: 'COOKIE-VALUE-ABC',
  sessionTokenName: '__Secure-next-auth.session-token',
  expires: new Date((now + 864000) * 1000).toISOString(),
  user: { id: 'user-abc', email: 'someone@example.com', name: 'Test' },
  account: { id: 'acct-xyz', planType: 'plus' }
};

const json = JSON.parse(sandbox.generateCodexAuthJson(fakeSession));

check('auth_mode = chatgpt', json.auth_mode === 'chatgpt');
check('OPENAI_API_KEY 为 null', json.OPENAI_API_KEY === null);
check('access_token 原样透传', json.tokens.access_token === fakeSession.accessToken);
check('refresh_token 用会话 Cookie，不是 placeholder', json.tokens.refresh_token === 'COOKIE-VALUE-ABC',
  '实际: ' + json.tokens.refresh_token);
check('account_id 正确', json.tokens.account_id === 'acct-xyz');
check('last_refresh 是 ISO 时间', !isNaN(Date.parse(json.last_refresh)));

// id_token 结构
const parts = json.tokens.id_token.split('.');
check('id_token 是三段式', parts.length === 3);
check('id_token 第三段是 synthetic', parts[2] === 'synthetic');

const hdr = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
check('header.alg = none', hdr.alg === 'none');
check('header.cpa_synthetic = true', hdr.cpa_synthetic === true);
check('payload 带 chatgpt_account_id',
  payload['https://api.openai.com/auth'].chatgpt_account_id === 'acct-xyz');
check('payload 带 chatgpt_plan_type',
  payload['https://api.openai.com/auth'].chatgpt_plan_type === 'plus');
check('payload 带 email', payload.email === 'someone@example.com');
check('payload exp 是数字', typeof payload.exp === 'number');

// base64url 不含非法字符
check('id_token 不含 + / =', !/[+/=]/.test(parts[0]) && !/[+/=]/.test(parts[1]));

// ── 3. 空会话兜底 ───────────────────────────────────────────
console.log('\n[3] 字段缺失兜底');
const emptyJson = JSON.parse(sandbox.generateCodexAuthJson({ accessToken: 'a.b.c' }));
check('空 session 不抛异常', true);
check('空 session 的 refresh_token 退化为 placeholder',
  emptyJson.tokens.refresh_token === 'placeholder');
check('空 session 的 account_id 是空串', emptyJson.tokens.account_id === '');
check('空 session 的 plan_type 默认 free',
  JSON.parse(Buffer.from(emptyJson.tokens.id_token.split('.')[1], 'base64url').toString())
    ['https://api.openai.com/auth'].chatgpt_plan_type === 'free');

// ── 4. background.js 的 decodeJwtPayload ────────────────────
console.log('\n[4] decodeJwtPayload');
const bgSrc = fs.readFileSync(path.join(ROOT, 'extension/background.js'), 'utf8');
const bgSandbox = {
  chrome: {
    runtime: { onMessage: { addListener() {} } },
    cookies: { get: async () => null },
    downloads: { download() {} },
    tabs: { create() {} }
  },
  fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  console, setTimeout, URL
};
vm.createContext(bgSandbox);
vm.runInContext(bgSrc, bgSandbox);

check('decodeJwtPayload 已定义', typeof bgSandbox.decodeJwtPayload === 'function');

const goodJwt = 'x.' + Buffer.from(JSON.stringify({ exp: 1800000000, sub: 'u1' })).toString('base64url') + '.y';
const claims = bgSandbox.decodeJwtPayload(goodJwt);
check('能解出 exp', claims && claims.exp === 1800000000);
check('能解出 sub', claims && claims.sub === 'u1');
check('乱码输入返回 null', bgSandbox.decodeJwtPayload('not-a-jwt') === null);
check('空输入返回 null', bgSandbox.decodeJwtPayload('') === null);

// ── 5. popup.js 引用的 DOM id 都在 popup.html 里 ────────────
console.log('\n[5] DOM id 一致性');
const html = fs.readFileSync(path.join(ROOT, 'extension/popup/popup.html'), 'utf8');
const ids = [...popupSrc.matchAll(/getElementById\('([^']+)'\)/g)].map(m => m[1]);
const uniqueIds = [...new Set(ids)];
for (const id of uniqueIds) {
  check(`#${id} 存在`, html.includes(`id="${id}"`));
}

// ── 6. popup.html 引用的文件存在 ────────────────────────────
console.log('\n[6] 资源引用');
check('popup.css 存在', fs.existsSync(path.join(ROOT, 'extension/popup/popup.css')));
check('popup.js 存在', fs.existsSync(path.join(ROOT, 'extension/popup/popup.js')));
check('html 引用 popup.css', html.includes('href="popup.css"'));
check('html 引用 popup.js', html.includes('src="popup.js"'));

// ── 7. 无外部网络依赖 ──────────────────────────────────────
console.log('\n[7] 无外部依赖');
const allSrc = ['extension/background.js', 'extension/popup/popup.js', 'extension/popup/popup.html']
  .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
const externalUrls = [...allSrc.matchAll(/https?:\/\/[^\s"'<>)]+/g)]
  .map(m => m[0])
  .filter(u => !u.includes('chatgpt.com') && !u.includes('chat.openai.com') && !u.includes('googleusercontent.com') && !u.includes('w3.org'))
  // JWT claim 命名空间，不是网络请求地址
  .filter(u => u !== 'https://api.openai.com/auth');
check('没有第三方上报地址', externalUrls.length === 0, externalUrls.join(', '));

// ── 汇总 ───────────────────────────────────────────────────
console.log(`\n${'='.repeat(50)}`);
console.log(`  ${pass} passed, ${fail} failed`);
console.log('='.repeat(50));
process.exit(fail === 0 ? 0 : 1);
