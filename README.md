# Codex 认证助手 (Codex Auth Helper)

一键把浏览器里已登录的 ChatGPT 会话导出成 Codex 客户端能直接读的 `auth.json`，
跳过 `auth.openai.com` 那条要收手机验证码的授权流程。

纯本地 Chrome 扩展，不上传、不联网（除了读你自己的 ChatGPT 会话），无需服务器。


> 仓库: https://github.com/weixiangmin93-ops/codex-auth-helper  
> 落地页: https://weixiangmin93-ops.github.io/codex-auth-helper/  
> 直接下载: https://github.com/weixiangmin93-ops/codex-auth-helper/releases/latest

---

## 它到底在干什么

Codex 客户端启动时读 `%USERPROFILE%\.codex\auth.json`。这个文件里放的是：

```json
{
  "auth_mode": "chatgpt",
  "OPENAI_API_KEY": null,
  "tokens": {
    "id_token": "<无签名 JWT，只放 claims>",
    "access_token": "<ChatGPT 的 accessToken>",
    "refresh_token": "<会话 Cookie 原文>",
    "account_id": "<chatgpt_account_id>"
  },
  "last_refresh": "2026-12-01T15:04:05.000Z"
}
```

正常路径下，`access_token` / `refresh_token` 得走 OAuth 授权拿 —— 而那一步要手机验证码。
但 Codex 对 `id_token` **不验签**，只从 payload 里读 `chatgpt_account_id` 和 `chatgpt_plan_type`；
`access_token` 就是 ChatGPT 网页版自己用的那一个，网页登录态里现成有。

于是这个插件做的事：从浏览器会话里把 `accessToken` 和会话 Cookie 捞出来，按上面的结构拼好，
`id_token` 用 `alg: none` 现场合成一个。Codex 拿起来就能用。

---

## 安装

### 1. 加载扩展

1. 打开 Chrome，地址栏输入 `chrome://extensions/`
2. 右上角打开 **开发者模式**
3. 点 **加载已解压的扩展程序**
4. 选择本仓库的 `extension` 文件夹（含 `manifest.json` 的那一层）
5. 在工具栏拼图图标里把 **Codex认证助手** 固定出来

### 2. 导出 auth.json

1. 确保当前浏览器已登录 <https://chatgpt.com/>
2. 点插件图标，弹窗会自动读取会话
3. 看到头像、邮箱、套餐和倒计时 = 读到了
4. 点 **导出 auth.json**，文件落到默认下载目录

### 3. 装进 Codex

```powershell
# Windows PowerShell
Copy-Item "$env:USERPROFILE\Downloads\auth.json" "$env:USERPROFILE\.codex\auth.json" -Force
```

```bash
# macOS / Linux
cp ~/Downloads/auth.json ~/.codex/auth.json
```

然后完全退出 Codex 客户端再启动（托盘里也要退干净，不是关窗口）。

---

## 验证是否生效

```powershell
codex login status
```

或者直接在 Codex 里发一条消息。能回话就是通了。

如果 Codex 提示未登录 / 401，八成是 `access_token` 过期了（通常 10 天左右），
回浏览器重新点一次导出即可。

---

## 这一版修了什么（相对上游 v1.0.0）

上游代码直接跑是会失败的，两个硬伤：

| # | 问题 | 后果 | 修法 |
|---|------|------|------|
| 1 | `host_permissions` 写成 `https://chatgpt.com/`（带尾斜杠） | MV3 匹配模式不认这种写法，`fetch` 被 CORS 拦，弹窗永远显示"未登录" | 改成 `https://chatgpt.com/*`，并补上 `chat.openai.com` |
| 2 | 只取 `/api/auth/session` 响应里的 `sessionToken`，但**该接口不返回这个字段** | `refresh_token` 恒等于字符串 `"placeholder"`，token 一过期 Codex 刷不动，只能反复重导 | 新增 `cookies` 权限，从 `__Secure-next-auth.session-token` 等候选名里直接读会话 Cookie |
| 3 | `expires` 完全信任服务端字段 | 字段缺失时倒计时显示错乱 | 从 `access_token` 的 JWT payload 里解 `exp` 覆盖 |
| 4 | 账号 ID / 套餐类型只从 `session.account` 取 | 字段缺失时生成空 `account_id`，请求必 401 | 从 `access_token` 的 `https://api.openai.com/auth` claim 兜底 |

另外加了：刷新凭证状态显示、复制 JSON 按钮。

---

## 已知限制

- **`refresh_token` 不是真正的 OAuth2 refresh_token**，是会话 Cookie。
  Codex 尝试刷新时大概率失败。真失败就重新导出一次 —— 这本来就是这套方案的设计前提。
- **会话 Cookie 有有效期**（通常 30 天）。过期了要重新登录 ChatGPT 网页版再导。
- **`access_token` 大约 10 天一轮**。倒计时归零就得重导。
- **只支持 Chrome / Edge 等 Chromium 内核**。Firefox 的 `cookies` API 语义不同，未适配。
- **单账号**。多账号要手动切换 `auth.json`。

---

## 安全说明

- 扩展只声明 `downloads` + `cookies` + 两个 ChatGPT 域名的 host 权限
- 全程无任何外部请求，没有 CDN、没有统计、没有上报接口
- 生成的 `auth.json` 里是**你的账号凭证**，等同于登录态。别提交到 git、别发给别人
- 代码就三个文件（`background.js` / `popup.js` / `manifest.json`），随时可审

---

## 目录结构

```
codex-auth-helper/
├── extension/              # Chrome 扩展本体
│   ├── manifest.json
│   ├── background.js       # Service Worker：读 session + 读 cookie + 下载
│   ├── icons/
│   └── popup/
│       ├── popup.html
│       ├── popup.css
│       └── popup.js        # UI 逻辑 + auth.json 组装
├── landing-page/           # 静态落地页（可直接挂 GitHub Pages）
│   ├── index.html
│   ├── privacy.html
│   ├── style.css
│   ├── style-green.css
│   └── script.js
└── README.md
```

---

## 部署落地页到 GitHub Pages

仓库 → Settings → Pages → Source 选 `Deploy from a branch`，
Branch 选 `main`，目录填 `/landing-page`，保存。等一两分钟出地址。

---

## License

MIT
