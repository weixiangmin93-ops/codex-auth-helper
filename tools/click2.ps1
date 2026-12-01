# click2.ps1 — 用 SendInput 做真实鼠标点击（比 mouse_event 更底层可靠）
# 用法: .\click2.ps1 -X 1611 -Y 204

param(
    [Parameter(Mandatory=$true)][int]$X,
    [Parameter(Mandatory=$true)][int]$Y,
    [ValidateSet('left','right','double')][string]$Button = 'left',
    [int]$MoveDelayMs = 250,
    [int]$ClickDelayMs = 90
)

$sig = @'
using System;
using System.Runtime.InteropServices;

public class SendInputApi {
    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx, dy;
        public uint mouseData, dwFlags, time;
        public IntPtr dwExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public MOUSEINPUT mi;
    }
    [DllImport("user32.dll", SetLastError=true)]
    public static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    public struct POINT { public int X, Y; }

    const uint INPUT_MOUSE = 0;
    const uint MOUSEEVENTF_MOVE = 0x0001;
    const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;

    static INPUT Mk(uint flags) {
        INPUT i = new INPUT();
        i.type = INPUT_MOUSE;
        i.mi.dwFlags = flags;
        return i;
    }

    public static void Click(int x, int y, bool right, bool dbl) {
        SetProcessDPIAware();
        SetCursorPos(x, y);
        System.Threading.Thread.Sleep(200);
        uint down = right ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
        uint up   = right ? MOUSEEVENTF_RIGHTUP   : MOUSEEVENTF_LEFTUP;
        int times = dbl ? 2 : 1;
        for (int k = 0; k < times; k++) {
            SendInput(1, new INPUT[]{ Mk(down) }, Marshal.SizeOf(typeof(INPUT)));
            System.Threading.Thread.Sleep(90);
            SendInput(1, new INPUT[]{ Mk(up) }, Marshal.SizeOf(typeof(INPUT)));
            if (dbl) System.Threading.Thread.Sleep(70);
        }
    }

    public static int[] Where() {
        POINT p;
        GetCursorPos(out p);
        return new int[]{ p.X, p.Y };
    }
}
'@

if (-not ('SendInputApi' -as [type])) { Add-Type -TypeDefinition $sig -Language CSharp }

[SendInputApi]::Click($X, $Y, ($Button -eq 'right'), ($Button -eq 'double'))
Start-Sleep -Milliseconds $MoveDelayMs
$w = [SendInputApi]::Where()
Write-Host ("  点击 {0},{1} ({2})  光标现在: {3},{4}" -f $X, $Y, $Button, $w[0], $w[1]) -ForegroundColor Green
