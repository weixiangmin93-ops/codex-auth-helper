// background.js — Service Worker：读取 Session + 读取会话 Cookie + 触发下载
// Manifest V3 最佳实践：所有异步逻辑都在 Service Worker 内闭环，避免 Popup 生命周期丢失。

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'fetch_session') {
    fetchChatGPTSession()
      .then(sessionData => sendResponse({ success: true, data: sessionData }))
      .catch(error => {
        console.error('获取 ChatGPT Session 失败:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true; // 保持异步通道开启
  }

  if (message.action === 'download_auth_json') {
    const dataUrl = 'data:application/json;charset=utf-8,' + encodeURIComponent(message.jsonContent);
    chrome.downloads.download({
      url: dataUrl,
      filename: 'auth.json',
      saveAs: false
    }, (downloadId) => {
      if (chrome.runtime.lastError) {
        console.error('下载异常:', chrome.runtime.lastError);
        sendResponse({ success: false, error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ success: true, downloadId: downloadId });
      }
    });
    return true;
  }

  if (message.action === 'open_chatgpt') {
    chrome.tabs.create({ url: 'https://chatgpt.com/' });
    sendResponse({ success: true });
    return false;
  }
});

/**
 * 会话 Cookie 名称候选。
 * NextAuth / Auth.js 在不同部署阶段用过不同的前缀，
 * __Secure- 前缀的 Cookie 只能在 HTTPS 下读取。
 */
const SESSION_COOKIE_NAMES = [
  '__Secure-next-auth.session-token',
  '__Secure-authjs.session-token',
  'next-auth.session-token',
  'authjs.session-token'
];

/**
 * 读取 ChatGPT 的会话 Cookie 原文，作为 auth.json 里 refresh_token 的载体。
 * 真正的 OAuth2 refresh_token 只能通过 auth.openai.com 的授权流程拿到，
 * 而那个流程正是需要手机验证的一步——本插件绕开的正是这一步，
 * 所以这里退而求其次：用会话 Cookie 顶上。
 */
async function readSessionCookie() {
  for (const name of SESSION_COOKIE_NAMES) {
    try {
      const cookie = await chrome.cookies.get({ url: 'https://chatgpt.com/', name });
      if (cookie && cookie.value) {
        return { name: cookie.name, value: cookie.value, expires: cookie.expirationDate };
      }
    } catch (e) {
      // 单个 Cookie 读失败不影响后续候选
      console.warn('读取 Cookie 失败:', name, e);
    }
  }
  return null;
}

/**
 * 解析 JWT 的 payload（不做签名校验，仅取字段）。
 * accessToken 本身就是 JWT，里面的 exp 是权威的过期时间，
 * 比 /api/auth/session 返回的 expires 字段更可靠。
 */
function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = decodeURIComponent(
      atob(padded)
        .split('')
        .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}

/**
 * 跨域请求 ChatGPT Session 接口。
 * manifest 里声明了 https://chatgpt.com/* 的 host_permissions，
 * Service Worker 因此不受同源策略限制。
 *
 * 网络不通时会抛 TypeError: Failed to fetch —— 这在墙内是常态，
 * 必须和"未登录"区分开，否则用户看到的是误导性的"请先登录"。
 */
async function fetchChatGPTSession() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  let response;
  try {
    response = await fetch('https://chatgpt.com/api/auth/session', {
      method: 'GET',
      headers: {
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      },
      credentials: 'include',
      signal: controller.signal
    });
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error('NETWORK_TIMEOUT');
    }
    throw new Error('NETWORK_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error('UNAUTHORIZED');
  }

  if (!response.ok) {
    throw new Error(`HTTP 异常，状态码: ${response.status}`);
  }

  const data = await response.json();

  if (!data || !data.accessToken) {
    throw new Error('UNAUTHORIZED');
  }

  // 用 accessToken 内的 exp 覆盖/补齐 expires，避免服务端字段缺失
  const claims = decodeJwtPayload(data.accessToken);
  if (claims && claims.exp) {
    data.expires = new Date(claims.exp * 1000).toISOString();
  }

  // 会话 Cookie 作为 refresh_token 载体。
  // 注意：/api/auth/session 自己就会返回 sessionToken，
  // 所以接口的值优先，Cookie 只作为兜底 —— 否则 Cookie 读不到时
  // 会把接口给的好值冲成 null。
  const cookie = await readSessionCookie();
  if (!data.sessionToken) {
    data.sessionToken = cookie ? cookie.value : null;
    data.sessionTokenName = cookie ? cookie.name : null;
  } else {
    data.sessionTokenName = '__Secure-next-auth.session-token (接口返回)';
  }

  // 兜底：从 accessToken 的 claims 里补齐账号信息
  if (!data.account) data.account = {};
  if (!data.account.id && claims) {
    const authClaim = claims['https://api.openai.com/auth'] || {};
    if (authClaim.chatgpt_account_id) data.account.id = authClaim.chatgpt_account_id;
    if (authClaim.chatgpt_plan_type) data.account.planType = authClaim.chatgpt_plan_type;
  }
  if (!data.user) data.user = {};
  if (!data.user.id && claims) {
    const authClaim = claims['https://api.openai.com/auth'] || {};
    if (authClaim.chatgpt_user_id) data.user.id = authClaim.chatgpt_user_id;
  }

  return data;
}
