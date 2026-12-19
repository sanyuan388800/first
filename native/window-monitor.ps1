param(
  [string]$Processes = "",
  [string]$ExcludePids = "",
  [int]$IntervalMs = 500,
  [switch]$Once
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$code = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class VisibleWindowProbe
{
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
        public POINT(int x, int y) { this.X = x; this.Y = y; }
    }

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(POINT Point);
    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int nIndex);

    private const uint GA_ROOT = 2;
    private const int DWMWA_CLOAKED = 14;
    private const int SM_XVIRTUALSCREEN = 76;
    private const int SM_YVIRTUALSCREEN = 77;
    private const int SM_CXVIRTUALSCREEN = 78;
    private const int SM_CYVIRTUALSCREEN = 79;

    public static string Probe(string[] names, uint[] excludedPids)
    {
        HashSet<string> wanted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        HashSet<uint> excluded = new HashSet<uint>();
        if (excludedPids != null) { foreach (uint p in excludedPids) excluded.Add(p); }
        foreach (string n in names)
        {
            if (!string.IsNullOrWhiteSpace(n)) wanted.Add(n.Trim());
        }
        if (wanted.Count == 0) return "0\t\t";

        bool active = false;
        string foundProc = "";
        string foundTitle = "";

        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            if (!IsWindowVisible(hWnd)) return true;
            if (IsIconic(hWnd)) return true;

            int cloaked = 0;
            try
            {
                if (DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0) return true;
            }
            catch { }

            RECT r;
            if (!GetWindowRect(hWnd, out r)) return true;
            if (r.Right - r.Left < 8 || r.Bottom - r.Top < 8) return true;

            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == 0) return true;
            if (excluded.Contains(pid)) return true;

            string procName;
            try { procName = Process.GetProcessById((int)pid).ProcessName + ".exe"; }
            catch { return true; }
            if (!wanted.Contains(procName)) return true;
            if (!IsUncovered(hWnd, r)) return true;

            active = true;
            foundProc = procName;
            foundTitle = WindowTitle(hWnd);
            return false;
        }, IntPtr.Zero);

        if (active) return "1\t" + Sanitize(foundProc) + "\t" + Sanitize(foundTitle);
        return "0\t\t";
    }

    private static bool IsUncovered(IntPtr hWnd, RECT r)
    {
        int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        int vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        int vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if (vw <= 0 || vh <= 0) return false;
        if (r.Right - r.Left < 8 || r.Bottom - r.Top < 8) return false;

        const int GRID = 15;
        int left = r.Left + 3;
        int top = r.Top + 3;
        int width = r.Right - r.Left - 6;
        int height = r.Bottom - r.Top - 6;

        for (int i = 0; i < GRID; i++)
        {
            for (int j = 0; j < GRID; j++)
            {
                int x = left + (int)(width * i / (double)(GRID - 1));
                int y = top + (int)(height * j / (double)(GRID - 1));
                if (x < vx || x >= vx + vw || y < vy || y >= vy + vh) continue;
                IntPtr hit = WindowFromPoint(new POINT(x, y));
                if (hit == IntPtr.Zero) continue;
                if (GetAncestor(hit, GA_ROOT) == hWnd) return true;
            }
        }
        return false;
    }

    private static string WindowTitle(IntPtr hWnd)
    {
        StringBuilder sb = new StringBuilder(512);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    private static string Sanitize(string value)
    {
        if (value == null) return "";
        return value.Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' ');
    }
}
'@

Add-Type -TypeDefinition $code -Language CSharp
$names = @($Processes -split ',' | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ -ne "" })
$excluded = @($ExcludePids -split ',' | ForEach-Object { $v = 0; if ([uint32]::TryParse($_.Trim(), [ref]$v)) { $v } })

if ($Once) {
    $line = [VisibleWindowProbe]::Probe([string[]]$names, [uint32[]]$excluded)
    [Console]::Out.WriteLine("STATE`t" + $line)
    exit 0
}

while ($true) {
    try {
        $line = [VisibleWindowProbe]::Probe([string[]]$names, [uint32[]]$excluded)
        [Console]::Out.WriteLine("STATE`t" + $line)
        [Console]::Out.Flush()
    } catch {
        [Console]::Out.WriteLine("STATE`t0`t`t")
        [Console]::Out.Flush()
    }
    Start-Sleep -Milliseconds $IntervalMs
}
