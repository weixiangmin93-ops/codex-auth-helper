# click3.ps1 — 用 mouse_event 绝对坐标一次性完成移动+点击
# 不依赖 SetCursorPos（在子进程里不可靠）

param(
    [Parameter(Mandatory=$true)][int]$X,
    [Parameter(Mandatory=$true)][int]$Y,
    [ValidateSet('left','right','double')][string]$Button = 'left'
)

$sig = @'
using System;
using System.Runtime.InteropServices;

public class MEvt {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint data, IntPtr extra);

    const uint MOVE       = 0x0001;
    const uint LEFTDOWN   = 0x0002;
    const uint LEFTUP     = 0x0004;
    const uint RIGHTDOWN  = 0x0008;
    const uint RIGHTUP    = 0x0010;
    const uint ABSOLUTE   = 0x8000;

    public static void Click(int x, int y, bool right, bool dbl) {
        SetProcessDPIAware();
        int w = GetSystemMetrics(0);
        int h = GetSystemMetrics(1);
        // 归一化到 0..65535
        uint nx = (uint)(x * 65535 / Math.Max(1, w - 1));
        uint ny = (uint)(y * 65535 / Math.Max(1, h - 1));

        mouse_event(MOVE | ABSOLUTE, nx, ny, 0, IntPtr.Zero);
        System.Threading.Thread.Sleep(180);

        uint down = right ? RIGHTDOWN : LEFTDOWN;
        uint up   = right ? RIGHTUP   : LEFTUP;
        int times = dbl ? 2 : 1;
        for (int i = 0; i < times; i++) {
            mouse_event(down, 0, 0, 0, IntPtr.Zero);
            System.Threading.Thread.Sleep(80);
            mouse_event(up, 0, 0, 0, IntPtr.Zero);
            if (dbl) System.Threading.Thread.Sleep(60);
        }
    }
}
'@

if (-not ('MEvt' -as [type])) { Add-Type -TypeDefinition $sig -Language CSharp }
[MEvt]::Click($X, $Y, ($Button -eq 'right'), ($Button -eq 'double'))
Write-Host ("  clicked {0},{1} ({2})" -f $X, $Y, $Button) -ForegroundColor Green
