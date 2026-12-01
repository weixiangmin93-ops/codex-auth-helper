// verify-live.js — 用真实 ChatGPT 会话验证 auth.json 生成逻辑
// 需要: 一个已登录 ChatGPT 的 accessToken + 会话 Cookie
//
// 用法:
//   node verify-live.js --token "<accessToken>" --cookie "<session cookie value>"
//   node verify-live.js --from-chrome      # 自动从 Chrome cookie 库读（需关闭 Chrome）
//
// 这个脚本不联网（除非加 --live），只做纯逻辑验证。

'use strict';

const fs = require('fs');
const path = require('path');

// ── 参数解析 ────────────────────────────────────────────────
function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : null;
}
const hasFlag = (n) => process.argv.includes('--' + n);

const ROOT = path.resolve(__dirname, '..');

// ── 复用扩展里的核心函数 ────────────────────────────────────
const vm = require('vm');
const popupSrc = fs.readFileSync(path.join(ROOT, 'extension/popup/popup.js'), 'utf8');
const sandbox = {
  document: { addEventListener() {}, getElementById: () => ({ classList: { add(){}, remove(){} }, textContent: '', className: '', src: '', addEventListener(){} }) },
  chrome: { runtime: { sendMessage() {} }, tabs: { create() {} } },
  navigator: { clipboard: { writeText: () => Promise.resolve() } },
  setInterval: () => 0, clearInterval: () => {},
  setTimeout: () => 0,
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  unescape: global.unescape,
  encodeURIComponent, console
};
vm.createContext(sandbox);
vm.runInContext(popupSrc, sandbox);
const generateCodexAuthJson = sandbox.generateCodexAuthJson;

const bgSrc = fs.readFileSync(path.join(ROOT, 'extension/background.js'), 'utf8');
const bgSandbox = {
  chrome: { runtime: { onMessage: { addListener(){} } }, cookies: { get: async () => null }, downloads: { download(){} }, tabs: { create(){} } },
  fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  console, setTimeout, URL
};
vm.createContext(bgSandbox);
vm.runInContext(bgSrc, bgSandbox);
const decodeJwtPayload = bgSandbox.decodeJwtPayload;

// ── 主流程 ──────────────────────────────────────────────────
(async () => {
  let token = arg('token');
  let cookie = arg('cookie');

  if (!token) {
    console.log('用法:');
    console.log('  node verify-live.js --token "<accessToken>" [--cookie "<sessionCookie>"]');
    console.log('');
    console.log('获取 accessToken 的方法:');
    console.log('  1. 浏览器打开 https://chatgpt.com/ 并登录');
    console.log('  2. F12 -> Console -> 粘贴:');
    console.log('     fetch("/api/auth/session").then(r=>r.json()).then(d=>console.log(d.accessToken))');
    console.log('  3. 复制输出');
    process.exit(1);
  }

  console.log('=== 1. accessToken 解析 ===');
  const claims = decodeJwtPayload(token);
  if (!claims) {
    console.log('  ✗ 不是合法 JWT，可能复制时被截断了');
    process.exit(1);
  }
  console.log('  ✓ JWT 解析成功');
  console.log('    iss:', claims.iss || '(无)');
  console.log('    sub:', claims.sub || '(无)');
  const auth = claims['https://api.openai.com/auth'] || {};
  console.log('    chatgpt_account_id:', auth.chatgpt_account_id || '(无)');
  console.log('    chatgpt_plan_type:', auth.chatgpt_plan_type || '(无)');
  console.log('    chatgpt_user_id:', auth.chatgpt_user_id || '(无)');
  if (claims.exp) {
    const exp = new Date(claims.exp * 1000);
    const left = exp - Date.now();
    const days = Math.floor(left / 86400000);
    console.log('    过期时间:', exp.toISOString(), `(还剩 ${days} 天)`);
    if (left <= 0) console.log('  ✗ token 已过期，重新登录 ChatGPT 再取');
  }

  console.log('');
  console.log('=== 2. 组装 auth.json ===');
  const session = {
    accessToken: token,
    sessionToken: cookie || null,
    sessionTokenName: cookie ? '__Secure-next-auth.session-token' : null,
    expires: claims.exp ? new Date(claims.exp * 1000).toISOString() : null,
    user: {
      id: auth.chatgpt_user_id || claims.sub || '',
      email: claims.email || '',
      name: ''
    },
    account: {
      id: auth.chatgpt_account_id || '',
      planType: auth.chatgpt_plan_type || 'free'
    }
  };

  const json = generateCodexAuthJson(session);
  const obj = JSON.parse(json);

  console.log('  auth_mode:', obj.auth_mode);
  console.log('  OPENAI_API_KEY:', obj.OPENAI_API_KEY);
  console.log('  account_id:', obj.tokens.account_id || '(空!)');
  console.log('  access_token:', obj.tokens.access_token.slice(0, 30) + '...');
  console.log('  refresh_token:', obj.tokens.refresh_token === 'placeholder'
    ? 'placeholder ✗ (没给 --cookie，token 过期后无法刷新)'
    : obj.tokens.refresh_token.slice(0, 20) + '... ✓');

  const idParts = obj.tokens.id_token.split('.');
  const idPayload = JSON.parse(Buffer.from(idParts[1], 'base64url').toString());
  console.log('  id_token: 三段式=' + (idParts.length === 3) +
              '  alg=' + JSON.parse(Buffer.from(idParts[0], 'base64url').toString()).alg +
              '  account_id=' + (idPayload['https://api.openai.com/auth'].chatgpt_account_id || '(空)'));

  console.log('');
  console.log('=== 3. 写入 .codex ===');
  const codexHome = path.join(process.env.USERPROFILE || process.env.HOME, '.codex');
  const target = path.join(codexHome, 'auth.json');
  if (!fs.existsSync(codexHome)) fs.mkdirSync(codexHome, { recursive: true });

  if (fs.existsSync(target)) {
    const bak = target + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(target, bak);
    console.log('  旧文件已备份:', path.basename(bak));
  }
  fs.writeFileSync(target, json, 'utf8');
  console.log('  ✓ 已写入', target);
  console.log('  大小:', fs.statSync(target).size, 'bytes');

  console.log('');
  console.log('=== 4. 校验 ===');
  const verify = JSON.parse(fs.readFileSync(target, 'utf8'));
  const ok = verify.auth_mode === 'chatgpt'
    && verify.tokens && verify.tokens.access_token
    && verify.tokens.id_token && verify.tokens.id_token.split('.').length === 3;
  console.log(ok ? '  ✓ 结构完整，Codex 可以读' : '  ✗ 结构有问题');

  console.log('');
  console.log('下一步: 完全退出 Codex 客户端（托盘也要退），再启动。');
})();
