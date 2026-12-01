# push.ps1 — 一键把本地仓库推到 GitHub
# 用法:
#   powershell -ExecutionPolicy Bypass -File .\push.ps1 -RepoName codex-auth-helper
#   powershell -ExecutionPolicy Bypass -File .\push.ps1 -RepoName codex-auth-helper -Private

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$RepoName,

    [switch]$Private,

    [string]$Description = 'Codex 认证助手 - 把已登录的 ChatGPT 会话导出成 Codex 可读的 auth.json，跳过手机验证码',

    [string]$Proxy = 'http://127.0.0.1:7897',

    [string]$Branch = 'main'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

function Write-Step($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Write-Ok($m)   { Write-Host "  OK  $m" -ForegroundColor Green }

# 0. 代理：GitHub 直连不通时必须走
if ($Proxy) {
    Write-Step "配置代理 $Proxy"
    git -C $repoRoot config http.proxy $Proxy
    git -C $repoRoot config https.proxy $Proxy
    $env:HTTPS_PROXY = $Proxy
    $env:HTTP_PROXY = $Proxy
    Write-Ok "已写入仓库级 git config"
}

# 1. 确认已登录
Write-Step "检查 gh 登录状态"
$status = gh auth status 2>&1 | Out-String
if ($status -notmatch 'Logged in to github\.com') {
    Write-Host $status
    throw "gh 未登录。先跑: gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key"
}
$account = if ($status -match 'account\s+(\S+)') { $matches[1] } else { (gh api user --jq .login 2>$null) }
Write-Ok "账号: $account"

# 2. 建仓（已存在则跳过）
Write-Step "创建远程仓库 $account/$RepoName"
$exists = gh repo view "$account/$RepoName" --json name 2>$null
if ($LASTEXITCODE -eq 0 -and $exists) {
    Write-Ok "仓库已存在，直接推"
} else {
    $vis = if ($Private) { '--private' } else { '--public' }
    gh repo create "$account/$RepoName" $vis --description $Description --source $repoRoot --remote origin 2>&1 |
        ForEach-Object { Write-Host "  $_" }
}

# 3. 确保 remote 指向正确
$remoteUrl = "https://github.com/$account/$RepoName.git"
$current = git -C $repoRoot remote get-url origin 2>$null
if ($current -ne $remoteUrl) {
    if ($current) { git -C $repoRoot remote set-url origin $remoteUrl }
    else { git -C $repoRoot remote add origin $remoteUrl }
}
Write-Ok "origin -> $remoteUrl"

# 4. 分支名与推送
$curBranch = git -C $repoRoot rev-parse --abbrev-ref HEAD
if ($curBranch -ne $Branch) {
    git -C $repoRoot branch -M $Branch
    Write-Ok "分支 $curBranch -> $Branch"
}

Write-Step "推送到 GitHub"
git -C $repoRoot push -u origin $Branch 2>&1 | ForEach-Object { Write-Host "  $_" }

# 5. 打 tag 触发 Actions 打包
Write-Step "打 tag 触发自动打包"
$ver = (Get-Content (Join-Path $repoRoot 'extension\manifest.json') -Raw | ConvertFrom-Json).version
$tag = "v$ver"
$existing = git -C $repoRoot tag -l $tag
if ($existing) {
    Write-Host "  tag $tag 已存在，跳过" -ForegroundColor Yellow
} else {
    git -C $repoRoot tag -a $tag -m "Release $tag"
    git -C $repoRoot push origin $tag 2>&1 | ForEach-Object { Write-Host "  $_" }
    Write-Ok "已推送 tag $tag"
}

Write-Host ""
Write-Host "仓库: https://github.com/$account/$RepoName" -ForegroundColor Green
Write-Host "Pages 需手动开一次: Settings -> Pages -> Source 选 GitHub Actions" -ForegroundColor Gray
