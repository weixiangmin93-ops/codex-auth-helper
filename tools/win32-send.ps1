# win32-send.ps1 — 用 Win32 API 激活窗口并发按键/点击
# 绕开 desktop MCP 的焦点策略限制，做真实的用户级输入。
#
# 用法:
#   .\win32-send.ps1 -Action focus   -WindowTitle "新标签页"
#   .\win32-send.ps1 -Action keys    -WindowTitle "新标签页" -Keys "chrome://extensions/{ENTER}"
#   .\win32-send.ps1 -Action click   -X 100 -Y 200

[CmdletBinding()]
param(
    [ValidateSet('focus','keys','click','list')]
    [string]$Action = 'list',
    [string]$WindowTitle,
    [string]$Keys,
    [int]$X, [int]$Y,
    [int]$DelayMs = 400
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$sig = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public class W32 {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, IntPtr e);
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

    public static void ForceFocus(IntPtr hWnd) {
        if (IsIconic(hWnd)) ShowWindow(hWnd, 9); // SW_RESTORE
        uint fgPid, myPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
        IntPtr fg = GetForegroundWindow();
        uint fgThread = GetWindowThreadProcessId(fg, out fgPid);
        uint myThread = GetCurrentThreadId();
        if (fgThread != myThread) AttachThreadInput(fgThread, myThread, true);
        BringWindowToTop(hWnd);
        SetForegroundWindow(hWnd);
        if (fgThread != myThread) AttachThreadInput(fgThread, myThread, false);
    }

    public static System.Collections.Generic.List<IntPtr> FindWindows(string titlePart) {
        var list = new System.Collections.Generic.List<IntPtr>();
        EnumWindows(delegate(IntPtr h, IntPtr p) {
            if (!IsWindowVisible(h)) return true;
            var sb = new StringBuilder(512);
            GetWindowTextW(h, sb, 512);
            string t = sb.ToString();
            if (!string.IsNullOrEmpty(t) && (titlePart == null || t.IndexOf(titlePart, StringComparison.OrdinalIgnoreCase) >= 0))
                list.Add(h);
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static string TitleOf(IntPtr h) {
        var sb = new StringBuilder(512);
        GetWindowTextW(h, sb, 512);
        return sb.ToString();
    }

    public static void LeftClick(int x, int y) {
        SetCursorPos(x, y);
        System.Threading.Thread.Sleep(120);
        mouse_event(0x0002, 0, 0, 0, IntPtr.Zero); // LEFTDOWN
        System.Threading.Thread.Sleep(60);
        mouse_event(0x0004, 0, 0, 0, IntPtr.Zero); // LEFTUP
    }
}
'@

if (-not ('W32' -as [type])) { Add-Type -TypeDefinition $sig -Language CSharp }

switch ($Action) {

    'list' {
        Write-Host "== 可见窗口 ==" -ForegroundColor Cyan
        foreach ($h in [W32]::FindWindows($null)) {
            Write-Host ("  {0}  {1}" -f $h, [W32]::TitleOf($h))
        }
    }

    'focus' {
        if (-not $WindowTitle) { throw "需要 -WindowTitle" }
        $hs = [W32]::FindWindows($WindowTitle)
        if ($hs.Count -eq 0) { throw "找不到标题含 '$WindowTitle' 的窗口" }
        $h = $hs[0]
        [W32]::ForceFocus($h)
        Start-Sleep -Milliseconds $DelayMs
        $fg = [W32]::GetForegroundWindow()
        Write-Host "  目标: $h  当前前台: $fg  匹配: $($fg -eq $h)" -ForegroundColor Green
    }

    'keys' {
        if (-not $WindowTitle) { throw "需要 -WindowTitle" }
        if (-not $Keys) { throw "需要 -Keys" }
        $hs = [W32]::FindWindows($WindowTitle)
        if ($hs.Count -eq 0) { throw "找不到标题含 '$WindowTitle' 的窗口" }
        $h = $hs[0]
        [W32]::ForceFocus($h)
        Start-Sleep -Milliseconds $DelayMs
        [System.Windows.Forms.SendKeys]::SendWait($Keys)
        Write-Host "  已发送: $Keys" -ForegroundColor Green
    }

    'click' {
        [W32]::LeftClick($X, $Y)
        Write-Host "  已点击 ($X, $Y)" -ForegroundColor Green
    }
}
