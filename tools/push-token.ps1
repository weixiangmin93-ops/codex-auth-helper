# push-token.ps1 — 不依赖 gh 的部署路径：用 Personal Access Token 直接推
#
# 用法:
#   .\push-token.ps1 -Repo codex-auth-helper -Token ghp_xxxxxxxx
#   .\push-token.ps1 -Repo codex-auth-helper -Token ghp_xxxxxxxx -Private
#
# Token 生成页: https://github.com/settings/tokens/new
#   勾选 repo（全选子项）+ workflow（推 .github/workflows 需要）
#   有效期建议 7 天，用完即删
#
# 安全性: Token 只在本进程内存和一次性的 git remote URL 里出现，
#         推送完成后自动把 remote 换回不带 Token 的形式。

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Repo,
    [Parameter(Mandatory = $true)][string]$Token,
    [string]$Owner,
    [switch]$Private,
    [string]$Proxy = 'http://127.0.0.1:7897',
    [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

function Say($m)  { Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "  OK  $m" -ForegroundColor Green }
function Warn2($m){ Write-Host "  !!  $m" -ForegroundColor Yellow }

# 1. 代理
if ($Proxy) {
    git -C $repoRoot config http.proxy $Proxy
    git -C $repoRoot config https.proxy $Proxy
    Say "代理 $Proxy 已写入仓库级 git config"
}

# 2. 用 Token 查当前用户
Say "验证 Token"
$auth = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$Token"))
$headers = @{
    Authorization  = "Basic $auth"
    'User-Agent'   = 'codex-auth-helper-deploy'
    Accept         = 'application/vnd.github+json'
}
try {
    $me = Invoke-RestMethod -Uri 'https://api.github.com/user' -Headers $headers -TimeoutSec 30
} catch {
    throw "Token 无效或网络不通: $($_.Exception.Message)"
}
if (-not $Owner) { $Owner = $me.login }
Ok "账号: $($me.login)"

# 3. 建仓库（已存在则跳过）
Say "创建 $Owner/$Repo"
$exists = $false
try {
    Invoke-RestMethod -Uri "https://api.github.com/repos/$Owner/$Repo" -Headers $headers -TimeoutSec 30 | Out-Null
    $exists = $true
} catch { }

if ($exists) {
    Ok "仓库已存在"
} else {
    $body = @{
        name        = $Repo
        description = 'Codex 认证助手 - 把已登录的 ChatGPT 会话导出成 Codex 可读的 auth.json，跳过手机验证码'
        private     = [bool]$Private
        has_issues  = $true
        has_wiki    = $false
    } | ConvertTo-Json
    Invoke-RestMethod -Uri 'https://api.github.com/user/repos' -Method Post -Headers $headers `
        -Body $body -ContentType 'application/json' -TimeoutSec 30 | Out-Null
    Ok "已创建"
}

# 4. 推送（remote URL 里临时带 Token）
$pushUrl = "https://x-access-token:$Token@github.com/$Owner/$Repo.git"
$cleanUrl = "https://github.com/$Owner/$Repo.git"

$cur = git -C $repoRoot remote get-url origin 2>$null
if ($cur) { git -C $repoRoot remote set-url origin $pushUrl }
else      { git -C $repoRoot remote add origin $pushUrl }

$br = git -C $repoRoot rev-parse --abbrev-ref HEAD
if ($br -ne $Branch) { git -C $repoRoot branch -M $Branch; Ok "分支 $br -> $Branch" }

Say "推送 $Branch"
git -C $repoRoot push -u origin $Branch 2>&1 | ForEach-Object { Write-Host "  $_" }

# 5. 打 tag 触发 Actions
Say "打 tag"
$ver = (Get-Content (Join-Path $repoRoot 'extension\manifest.json') -Raw | ConvertFrom-Json).version
$tag = "v$ver"
if (git -C $repoRoot tag -l $tag) {
    Warn2 "tag $tag 已存在，跳过"
} else {
    git -C $repoRoot tag -a $tag -m "Release $tag"
    git -C $repoRoot push origin $tag 2>&1 | ForEach-Object { Write-Host "  $_" }
    Ok "已推送 $tag"
}

# 6. 擦掉 remote 里的 Token
git -C $repoRoot remote set-url origin $cleanUrl
Ok "remote 已还原为 $cleanUrl（Token 不再落盘）"

Write-Host ""
Write-Host "仓库:   https://github.com/$Owner/$Repo" -ForegroundColor Green
Write-Host "Actions: https://github.com/$Owner/$Repo/actions" -ForegroundColor Green
Write-Host "Pages 需手动开一次: Settings -> Pages -> Source 选 GitHub Actions" -ForegroundColor Gray
Write-Host "Token 用完去 https://github.com/settings/tokens 删掉" -ForegroundColor Yellow
