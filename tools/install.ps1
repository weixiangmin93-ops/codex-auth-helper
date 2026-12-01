# install.ps1 — 把 auth.json 装进 Codex 并验证
# 用法: powershell -ExecutionPolicy Bypass -File .\install.ps1
#       powershell -ExecutionPolicy Bypass -File .\install.ps1 -Source "D:\some\auth.json"

[CmdletBinding()]
param(
    [string]$Source = "$env:USERPROFILE\Downloads\auth.json",
    [string]$CodexHome = "$env:USERPROFILE\.codex",
    [switch]$RestartCodex
)

$ErrorActionPreference = 'Stop'

function Write-Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "  OK  $msg" -ForegroundColor Green }
function Write-Warn2($msg){ Write-Host "  !!  $msg" -ForegroundColor Yellow }

# 1. 找源文件
Write-Step "定位 auth.json"
if (-not (Test-Path -LiteralPath $Source)) {
    $alt = Get-ChildItem -Path "$env:USERPROFILE\Downloads" -Filter 'auth*.json' -File -ErrorAction SilentlyContinue |
           Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($alt) {
        Write-Warn2 "默认路径没有，改用最新的: $($alt.FullName)"
        $Source = $alt.FullName
    } else {
        throw "找不到 auth.json。先从扩展里点『导出 auth.json』，或用 -Source 指定路径。"
    }
}
Write-Ok $Source

# 2. 校验结构
Write-Step "校验 auth.json 结构"
$raw = Get-Content -LiteralPath $Source -Raw -Encoding UTF8
$obj = $raw | ConvertFrom-Json

if (-not $obj.tokens) { throw "缺少 tokens 字段，这不是 Codex 的 auth.json。" }
if (-not $obj.tokens.access_token) { throw "缺少 tokens.access_token。" }
if ($obj.tokens.refresh_token -eq 'placeholder') {
    Write-Warn2 "refresh_token 是 placeholder —— 说明导出时没读到会话 Cookie，token 过期后无法刷新。"
}

# 从 access_token 里解 exp，算出还剩多久
$expInfo = 'unknown'
try {
    $parts = $obj.tokens.access_token.Split('.')
    if ($parts.Count -ge 2) {
        $b64 = $parts[1].Replace('-','+').Replace('_','/')
        while ($b64.Length % 4) { $b64 += '=' }
        $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
        $claims = $json | ConvertFrom-Json
        if ($claims.exp) {
            $exp = [DateTimeOffset]::FromUnixTimeSeconds([int64]$claims.exp).ToLocalTime()
            $left = $exp - (Get-Date)
            $expInfo = "$($exp.ToString('yyyy-MM-dd HH:mm'))（还剩 $([math]::Floor($left.TotalDays)) 天）"
        }
    }
} catch { Write-Warn2 "access_token 不是合法 JWT，可能已被截断。" }

$accountId = $obj.tokens.account_id
if (-not $accountId) { Write-Warn2 "account_id 为空，Codex 请求会 401。" }

Write-Ok "auth_mode      = $($obj.auth_mode)"
Write-Ok "account_id     = $(if($accountId){$accountId}else{'(空)'})"
Write-Ok "access_token   = 过期于 $expInfo"
Write-Ok "refresh_token  = $(if($obj.tokens.refresh_token){'已设置'}else{'空'})"

# 3. 备份旧文件
Write-Step "部署到 $CodexHome"
if (-not (Test-Path -LiteralPath $CodexHome)) {
    New-Item -ItemType Directory -Path $CodexHome -Force | Out-Null
    Write-Ok "创建目录 $CodexHome"
}

$target = Join-Path $CodexHome 'auth.json'
if (Test-Path -LiteralPath $target) {
    $bak = Join-Path $CodexHome ("auth.json.bak-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Copy-Item -LiteralPath $target -Destination $bak -Force
    Write-Ok "旧文件已备份 -> $(Split-Path $bak -Leaf)"
}

Copy-Item -LiteralPath $Source -Destination $target -Force
Write-Ok "已写入 $target"

# 4. 权限收紧：只给自己读写
Write-Step "收紧文件权限"
try {
    $acl = Get-Acl -LiteralPath $target
    $acl.SetAccessRuleProtection($true, $false)
    $acl.Access | ForEach-Object { $acl.RemoveAccessRule($_) | Out-Null }
    $me = "$env:USERDOMAIN\$env:USERNAME"
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
        $me, 'FullControl', 'Allow')
    $acl.AddAccessRule($rule) | Out-Null
    Set-Acl -LiteralPath $target -AclObject $acl
    Write-Ok "仅 $me 可访问"
} catch {
    Write-Warn2 "权限设置失败（不影响使用）: $($_.Exception.Message)"
}

# 5. 找 Codex 并验证
Write-Step "验证 Codex 登录状态"
$codexExe = Get-ChildItem -Path "$env:LOCALAPPDATA\Programs","$env:ProgramFiles" -Filter 'codex.exe' -Recurse -Depth 3 -ErrorAction SilentlyContinue |
            Select-Object -First 1
$codexCli = (Get-Command codex -ErrorAction SilentlyContinue)

if ($codexCli) {
    & $codexCli.Source login status 2>&1 | ForEach-Object { Write-Host "  $_" }
} elseif ($codexExe) {
    Write-Ok "找到 Codex: $($codexExe.FullName)"
    Write-Host "  桌面客户端没有 login status 子命令，直接启动验证。" -ForegroundColor Gray
} else {
    Write-Warn2 "PATH 里没有 codex 命令，也没找到 codex.exe。手动启动 Codex 客户端验证。"
}

# 6. 可选重启
if ($RestartCodex) {
    Write-Step "重启 Codex"
    Get-Process -Name 'ChatGPT','Codex' -ErrorAction SilentlyContinue | ForEach-Object {
        Write-Host "  结束进程 $($_.Name) ($($_.Id))" -ForegroundColor Gray
        $_.Kill()
    }
    Start-Sleep -Seconds 2
    $pkg = Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction SilentlyContinue
    if ($pkg) {
        Start-Process "shell:AppsFolder\$($pkg.PackageFamilyName)!App"
        Write-Ok "已启动"
    }
}

Write-Host ""
Write-Host "完成。Codex 里发一条消息试试。" -ForegroundColor Green
Write-Host "如果还是 401，说明 access_token 过期了 —— 回浏览器重新导出一次。" -ForegroundColor Gray
