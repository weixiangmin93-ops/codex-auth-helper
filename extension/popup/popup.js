// popup.js — Codex 认证助手核心交互逻辑
// 纯本地处理：读 Session → 组装 auth.json → 交给 Service Worker 下载

let globalSession = null;
let countdownInterval = null;

document.addEventListener('DOMContentLoaded', () => {
  initSessionFetch();
  bindEvents();
});

/**
 * 初始化 Session 获取
 */
function initSessionFetch() {
  showState('loading');

  chrome.runtime.sendMessage({ action: 'fetch_session' }, (response) => {
    if (chrome.runtime.lastError) {
      console.error('通信错误:', chrome.runtime.lastError);
      showState('unauthorized');
      return;
    }

    if (response && response.success) {
      globalSession = response.data;
      renderAuthorizedState(response.data);
      showState('authorized');
    } else {
      const code = response && response.error;
      // 网络不通和未登录是两码事，不能都显示"请先登录"
      if (code === 'NETWORK_UNREACHABLE' || code === 'NETWORK_TIMEOUT') {
        showNetworkError(code);
      } else {
        showState('unauthorized');
      }
    }
  });
}

/**
 * 网络不通时的界面：告诉用户是代理问题，不是账号问题
 */
function showNetworkError(code) {
  const desc = document.querySelector('#state-unauthorized .state-desc');
  const title = document.querySelector('#state-unauthorized .state-title');
  if (title) title.textContent = '连不上 chatgpt.com';
  if (desc) {
    desc.innerHTML = code === 'NETWORK_TIMEOUT'
      ? '请求超时。浏览器扩展的网络请求不走系统代理，<br>需要在代理软件里开启 <b>TUN 模式</b>（虚拟网卡），<br>或让 chatgpt.com 走直连规则。'
      : '浏览器扩展的网络请求不走系统代理，<br>需要在代理软件里开启 <b>TUN 模式</b>（虚拟网卡），<br>或让 chatgpt.com 走直连规则。';
  }
  showState('unauthorized');
}

/**
 * 切换界面显示状态
 * @param {'loading'|'unauthorized'|'authorized'} state
 */
function showState(state) {
  const loadingEl = document.getElementById('state-loading');
  const unauthorizedEl = document.getElementById('state-unauthorized');
  const authorizedEl = document.getElementById('state-authorized');

  loadingEl.classList.remove('active');
  unauthorizedEl.classList.remove('active');
  authorizedEl.classList.remove('active');

  if (state === 'loading') {
    loadingEl.classList.add('active');
  } else if (state === 'unauthorized') {
    unauthorizedEl.classList.add('active');
  } else if (state === 'authorized') {
    authorizedEl.classList.add('active');
  }
}

/**
 * 渲染已登录状态的 UI 数据
 */
function renderAuthorizedState(session) {
  const avatarEl = document.getElementById('user-avatar');
  const nameEl = document.getElementById('user-name');
  const emailEl = document.getElementById('user-email');
  const planEl = document.getElementById('badge-plan');
  const expiresEl = document.getElementById('token-expires');

  const user = session.user || {};
  avatarEl.src = user.image || 'https://lh3.googleusercontent.com/a/default-user=s96-c';
  nameEl.textContent = user.name || 'ChatGPT 用户';
  emailEl.textContent = user.email || '未绑定邮箱';

  const account = session.account || {};
  const planType = (account.planType || 'free').toUpperCase();
  planEl.textContent = planType;

  if (planType === 'PLUS' || planType === 'PRO') {
    planEl.className = 'plan-badge plus';
  } else {
    planEl.className = 'plan-badge free';
  }

  // 会话 Cookie 是否拿到的提示
  const cookieEl = document.getElementById('token-cookie');
  if (cookieEl) {
    if (session.sessionToken) {
      cookieEl.textContent = session.sessionTokenName || '已获取';
      cookieEl.className = 'detail-value text-glow-success';
    } else {
      cookieEl.textContent = '未获取（刷新将失效）';
      cookieEl.className = 'detail-value text-danger';
    }
  }

  const expiresTime = session.expires ? new Date(session.expires) : null;
  if (expiresTime && !isNaN(expiresTime.getTime())) {
    expiresEl.textContent = formatLocalDate(expiresTime);
    startCountdown(expiresTime);
  } else {
    expiresEl.textContent = '长期有效';
    document.getElementById('token-countdown').textContent = '无限';
  }
}

/**
 * 绑定所有 DOM 按钮事件
 */
function bindEvents() {
  document.getElementById('btn-login').addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://chatgpt.com/' });
    window.close();
  });

  document.getElementById('btn-download').addEventListener('click', () => {
    if (!globalSession) return;
    const authJsonString = generateCodexAuthJson(globalSession);

    chrome.runtime.sendMessage({
      action: 'download_auth_json',
      jsonContent: authJsonString
    }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('下载通信异常:', chrome.runtime.lastError);
        showToast('下载失败，请重新尝试');
        return;
      }
      if (response && response.success) {
        showToast('auth.json 已开始下载');
      } else {
        showToast('下载失败，请重新尝试');
      }
    });
  });

  const copyBtn = document.getElementById('btn-copy');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => {
      if (!globalSession) return;
      copyToClipboard(generateCodexAuthJson(globalSession), '已复制到剪贴板');
    });
  }
}

/**
 * 实时计算并更新剩余过期时间倒计时
 */
function startCountdown(expiresTime) {
  if (countdownInterval) clearInterval(countdownInterval);

  const countdownEl = document.getElementById('token-countdown');

  function update() {
    const now = new Date();
    const diff = expiresTime - now;

    if (diff <= 0) {
      countdownEl.textContent = '已过期';
      countdownEl.className = 'detail-value text-danger';
      clearInterval(countdownInterval);
      return;
    }

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    let displayStr = '';
    if (days > 0) displayStr += `${days}天`;
    if (hours > 0 || days > 0) displayStr += `${hours}时`;
    displayStr += `${minutes}分${seconds}秒`;

    countdownEl.textContent = displayStr;
  }

  update();
  countdownInterval = setInterval(update, 1000);
}

/**
 * 格式化输出本地化的年月日 时分
 */
function formatLocalDate(date) {
  const pad = (num) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 核心转换：ChatGPT Session → Codex 规范的 auth.json
 *
 * 字段对应关系（codex-cli 0.17x 的 auth.json 结构）：
 *   auth_mode      "chatgpt"   走 ChatGPT 订阅额度而不是 API Key 计费
 *   OPENAI_API_KEY null        没有 API Key，鉴权靠 tokens
 *   tokens.id_token       Codex 只从中读 claims（account_id / plan_type），不验签
 *   tokens.access_token   ChatGPT 的 accessToken，直接当 bearer 用
 *   tokens.refresh_token  会话 Cookie 原文，token 过期时 Codex 拿它去刷新
 *   tokens.account_id     ChatGPT 账号 ID，请求头里要带
 *
 * ⚠️ 已知限制：refresh_token 用的是 ChatGPT 的会话 Cookie，不是真正的 OAuth2
 * refresh_token（真正的只能走 auth.openai.com 授权流程，那一步要手机验证——
 * 正是本插件要绕开的）。Codex 刷新时可能失败，届时重新导出一次 auth.json。
 */
function generateCodexAuthJson(session) {
  const accountId = session.account?.id || '';
  const email = session.user?.email || '';
  const planType = session.account?.planType || 'free';
  const userId = session.user?.id || '';
  const iat = Math.floor(Date.now() / 1000);
  const exp = session.expires
    ? Math.floor(new Date(session.expires).getTime() / 1000)
    : iat + (30 * 24 * 3600);

  // Synthetic id_token：alg=none 的无签名 JWT，Codex 只读 payload 不验签
  const jwtHeader = { alg: 'none', typ: 'JWT', cpa_synthetic: true };
  const jwtPayload = {
    iat,
    exp,
    'https://api.openai.com/auth': {
      chatgpt_account_id: accountId,
      chatgpt_plan_type: planType,
      chatgpt_user_id: userId,
      user_id: userId
    },
    email
  };

  const base64UrlEncode = (obj) => {
    const str = JSON.stringify(obj);
    const base64 = btoa(unescape(encodeURIComponent(str)));
    return base64.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  };

  const syntheticIdToken = `${base64UrlEncode(jwtHeader)}.${base64UrlEncode(jwtPayload)}.synthetic`;

  const authConfig = {
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: {
      id_token: syntheticIdToken,
      access_token: session.accessToken,
      refresh_token: session.sessionToken || 'placeholder',
      account_id: accountId
    },
    last_refresh: new Date().toISOString()
  };

  return JSON.stringify(authConfig, null, 2);
}

/**
 * 一键复制
 */
function copyToClipboard(text, successMsg) {
  navigator.clipboard.writeText(text)
    .then(() => showToast(successMsg))
    .catch(err => {
      console.error('复制失败:', err);
      showToast('复制失败，请手动选取');
    });
}

/**
 * Toast 反馈
 */
function showToast(message) {
  const toast = document.getElementById('toast');
  const toastMsg = document.getElementById('toast-message');

  toastMsg.textContent = message;
  toast.classList.add('show');

  setTimeout(() => toast.classList.remove('show'), 2000);
}
