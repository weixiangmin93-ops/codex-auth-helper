# create-shortcut.ps1 — 在桌面创建 Codex 启动快捷方式
#
# Codex 是 MSIX 包，不是普通 exe，所以不能用 .lnk 直接指向 exe 的老办法。
# 正确做法：TargetPath 指 explorer.exe，Arguments 传 shell:AppsFolder\<AUMID>。
#
# 用法:
#   .\create-shortcut.ps1
#   .\create-shortcut.ps1 -Name "Codex DEV"

[CmdletBinding()]
param(
    [string]$Name = 'Codex',
    [string]$PackageName = 'OpenAI.Codex'
)

$ErrorActionPreference = 'Stop'

function Say($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m)  { Write-Host "  OK  $m" -ForegroundColor Green }
function Warn2($m){ Write-Host "  !!  $m" -ForegroundColor Yellow }

# 1. 找包
Say "查找 MSIX 包 $PackageName"
$pkg = Get-AppxPackage -Name $PackageName -ErrorAction SilentlyContinue
if (-not $pkg) {
    throw "没找到已安装的 $PackageName。先从 Microsoft Store 装一次。"
}
$aumid = "$($pkg.PackageFamilyName)!App"
Ok "版本 $($pkg.Version)"
Ok "AUMID $aumid"

# 2. 复制图标到稳定位置
# WindowsApps 路径带版本号，应用一升级就变，所以必须复制出来
Say "准备图标"
$iconDir = Join-Path $env:LOCALAPPDATA 'CodexShortcut'
New-Item -ItemType Directory -Force -Path $iconDir | Out-Null
$dstIcon = Join-Path $iconDir 'codex.ico'

$srcIcon = Join-Path $pkg.InstallLocation 'app\resources\icon-chatgpt.ico'
if (Test-Path $srcIcon) {
    # 用字节流读写，避开 WindowsApps 的 EFS 属性导致的 Copy-Item 报错
    $bytes = [System.IO.File]::ReadAllBytes($srcIcon)
    [System.IO.File]::WriteAllBytes($dstIcon, $bytes)
    Ok "图标 $([math]::Round($bytes.Length/1KB,0)) KB -> $dstIcon"
} else {
    Warn2 "源图标不存在，快捷方式会用默认图标"
    $dstIcon = $null
}

# 3. 建快捷方式
Say "创建桌面快捷方式"
$desktop = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desktop "$Name.lnk"
if (Test-Path $lnkPath) { Remove-Item $lnkPath -Force }

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnkPath)
$sc.TargetPath = "$env:WINDIR\explorer.exe"
$sc.Arguments = "shell:AppsFolder\$aumid"
if ($dstIcon) { $sc.IconLocation = "$dstIcon,0" }
$sc.Description = 'OpenAI Codex'
$sc.WindowStyle = 1
$sc.Save()

if (-not (Test-Path $lnkPath)) { throw "快捷方式创建失败" }
Ok "$lnkPath"

# 4. 回读校验
Say "校验"
$check = $ws.CreateShortcut($lnkPath)
if ($check.Arguments -ne "shell:AppsFolder\$aumid") {
    throw "回读的 Arguments 不匹配: $($check.Arguments)"
}
Ok "TargetPath $($check.TargetPath)"
Ok "Arguments  $($check.Arguments)"
Ok "Icon       $($check.IconLocation)"

Write-Host ""
Write-Host "完成。双击桌面上的 $Name 即可启动。" -ForegroundColor Green
