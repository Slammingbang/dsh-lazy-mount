# ============================================================
# DSH 启动耗时测量器
#
# 用途：自动关闭 DSH → 重新启动 → 精确计时 → 报告结果
#
# 计时口径（两个）：
#   1. 进程启动跨度：第一个进程出现 → 最后一个进程出现
#   2. 端口就绪耗时：点击启动 → Web 服务开始监听（更接近"能用"的体感）
#
# 用法：双击 启动计时.bat
# ============================================================

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$DSH_EXE   = 'D:\tool\dpseek\DeepSeek Harness.exe'
$DSH_WORK  = 'D:\tool\dpseek'
$PROFILE   = 'D:\aitools\dsh\home\profiles\desktop'
$LOG       = Join-Path $PROFILE '.startup-timing.log'
$TARGET_SEC = 120

function Log($m) {
    $line = "[$(Get-Date -Format 'HH:mm:ss')] $m"
    Add-Content -Path $LOG -Value $line -Encoding UTF8
    Write-Host $line
}

function Get-DshProcs {
    @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
}

function Get-DshPorts {
    # 找 DSH 进程占用的 LISTENING 端口
    # 优先用 Get-NetTCPConnection（不依赖 netstat 子进程）
    $pids = (Get-DshProcs).Id
    if (-not $pids -or $pids.Count -eq 0) { return @() }
    try {
        $conns = Get-NetTCPConnection -State Listen -ErrorAction Stop |
                 Where-Object { $pids -contains $_.OwningProcess }
        return @($conns.LocalPort | Sort-Object -Unique)
    } catch {}
    # 回退：netstat
    $ports = @()
    try {
        $netstat = & netstat -ano 2>$null | Select-String 'LISTENING'
        foreach ($line in $netstat) {
            $parts = ($line.Line -split '\s+') | Where-Object { $_ -ne '' }
            if ($parts.Count -ge 5) {
                $procId = $parts[-1]
                $local = $parts[1]
                if ($pids -contains [int]$procId) {
                    $port = ($local -split ':')[-1]
                    if ($port -match '^\d+$') { $ports += [int]$port }
                }
            }
        }
    } catch {}
    return @($ports | Sort-Object -Unique)
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor White
Write-Host '  DSH 启动耗时测量器' -ForegroundColor White
Write-Host '============================================================' -ForegroundColor White
Write-Host ''

# ---------- 显示当前配置 ----------
try {
    $pkg = Get-Content (Join-Path $PROFILE 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $bundles = @($pkg.dsh.profile.bundles)
    Write-Host ('当前插件数: ' + $bundles.Count) -ForegroundColor Cyan
    foreach ($b in $bundles) { Write-Host ('  - ' + $b) -ForegroundColor Gray }
    Write-Host ''
} catch {
    Write-Host '读取配置失败，继续...' -ForegroundColor Yellow
}

# ---------- 阶段 1：关闭 DSH ----------
Write-Host '阶段 1：关闭 DSH' -ForegroundColor Cyan
$procs = Get-DshProcs
if ($procs.Count -gt 0) {
    Write-Host ('  发现 ' + $procs.Count + ' 个进程，正在关闭...') -ForegroundColor Yellow
    $procs | ForEach-Object {
        try { $_.CloseMainWindow() | Out-Null } catch {}
    }
    Start-Sleep -Seconds 3

    # 强制结束残留
    $left = Get-DshProcs
    if ($left.Count -gt 0) {
        Write-Host ('  还有 ' + $left.Count + ' 个，强制结束...') -ForegroundColor Yellow
        $left | ForEach-Object { try { $_.Kill() } catch {} }
    }

    # 等待完全退出
    $w = 0
    while ((Get-DshProcs).Count -gt 0 -and $w -lt 30) {
        Start-Sleep -Milliseconds 500
        $w++
    }
    $remain = (Get-DshProcs).Count
    if ($remain -gt 0) {
        Write-Host ('  警告：仍有 ' + $remain + ' 个进程未退出') -ForegroundColor Red
    } else {
        Write-Host '  DSH 已完全关闭' -ForegroundColor Green
    }
} else {
    Write-Host '  DSH 未运行，跳过' -ForegroundColor Gray
}
Start-Sleep -Seconds 2

# ---------- 阶段 2：启动并计时 ----------
Write-Host ''
Write-Host '阶段 2：启动 DSH 并计时' -ForegroundColor Cyan
Write-Host '  （最多等待 ' + $TARGET_SEC + ' 秒）' -ForegroundColor Gray

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$t0 = Get-Date
$bootSec = [int]([Environment]::TickCount64 / 1000)

Start-Process -FilePath $DSH_EXE -WorkingDirectory $DSH_WORK

# 等第一个进程
$firstProcSec = $null
while ($sw.Elapsed.TotalSeconds -lt $TARGET_SEC) {
    if ((Get-DshProcs).Count -ge 1) {
        $firstProcSec = [math]::Round($sw.Elapsed.TotalSeconds, 2)
        break
    }
    Start-Sleep -Milliseconds 100
}

# 等端口就绪（更接近"能用"的时刻）
$portReadySec = $null
$readyPorts = @()
$portProbeWorks = $true
while ($sw.Elapsed.TotalSeconds -lt $TARGET_SEC) {
    $ports = Get-DshPorts
    if ($ports.Count -gt 0) {
        $portReadySec = [math]::Round($sw.Elapsed.TotalSeconds, 2)
        $readyPorts = $ports
        break
    }
    # 连续 5 秒查不到端口 → 认为端口探测不可用，改用进程数判定
    if ($sw.Elapsed.TotalSeconds -gt 5 -and $portReadySec -eq $null) {
        $cnt = (Get-DshProcs).Count
        if ($cnt -ge 2) {
            # 进程数够了，再等 2 秒确认稳定
            Start-Sleep -Seconds 2
            if ((Get-DshProcs).Count -ge $cnt) {
                $portProbeWorks = $false
                $portReadySec = [math]::Round($sw.Elapsed.TotalSeconds, 2)
                break
            }
        }
    }
    Start-Sleep -Milliseconds 200
}

# 等窗口可见（用户真正"看到界面"的时刻）
$windowSec = $null
$windowTitle = $null
$winProbe = @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WinProbe {
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    public static string FindVisibleWindow(int[] pids) {
        string found = null;
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h)) return true;
            int len = GetWindowTextLength(h);
            if (len == 0) return true;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            bool match = false;
            foreach (int p in pids) { if ((uint)p == pid) { match = true; break; } }
            if (!match) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(h, sb, sb.Capacity);
            string t = sb.ToString();
            if (t.Length > 0) { found = t; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
'@

$winProbeOk = $true
try {
    if (-not ('WinProbe' -as [type])) { Add-Type -TypeDefinition $winProbe -ErrorAction Stop }
} catch {
    $winProbeOk = $false
}

if ($winProbeOk) {
    while ($sw.Elapsed.TotalSeconds -lt $TARGET_SEC) {
        $pids = @((Get-DshProcs).Id)
        if ($pids.Count -gt 0) {
            try {
                $title = [WinProbe]::FindVisibleWindow($pids)
                if ($title) {
                    $windowSec = [math]::Round($sw.Elapsed.TotalSeconds, 2)
                    $windowTitle = $title
                    break
                }
            } catch { $winProbeOk = $false; break }
        }
        Start-Sleep -Milliseconds 150
    }
}

# 等进程数量稳定
Start-Sleep -Seconds 3
$sw.Stop()
$allProcs = Get-DshProcs
$procCount = $allProcs.Count

# 进程启动跨度
$spanSec = $null
if ($allProcs.Count -ge 2) {
    $sorted = $allProcs | Sort-Object StartTime
    $spanSec = [math]::Round(($sorted[-1].StartTime - $sorted[0].StartTime).TotalSeconds, 1)
}

# ---------- 结果 ----------
Write-Host ''
Write-Host '============================================================' -ForegroundColor White
Write-Host '  测量结果' -ForegroundColor White
Write-Host '============================================================' -ForegroundColor White
Write-Host ''
Write-Host ('  进程首次出现:   ' + $(if ($firstProcSec) { $firstProcSec.ToString() + ' 秒' } else { '超时' })) -ForegroundColor Cyan
$readyLabel = if ($portProbeWorks) { '端口就绪:       ' } else { '进程就绪:       ' }
Write-Host ('  ' + $readyLabel + $(if ($portReadySec) { $portReadySec.ToString() + ' 秒' } else { '超时' })) -ForegroundColor Cyan
if ($winProbeOk) {
    Write-Host ('  窗口可见:       ' + $(if ($windowSec) { $windowSec.ToString() + ' 秒' } else { '未检测到' })) -ForegroundColor Yellow
    if ($windowTitle) { Write-Host ('    窗口标题: ' + $windowTitle) -ForegroundColor Gray }
}
Write-Host ('  进程启动跨度:   ' + $(if ($spanSec -ne $null) { $spanSec.ToString() + ' 秒' } else { 'N/A' })) -ForegroundColor Cyan
Write-Host ('  进程数:         ' + $procCount) -ForegroundColor Cyan
if ($readyPorts.Count -gt 0) {
    Write-Host ('  监听端口:       ' + ($readyPorts -join ', ')) -ForegroundColor Gray
} elseif (-not $portProbeWorks) {
    Write-Host ('  监听端口:       (端口探测不可用，已改用进程数判定)') -ForegroundColor Gray
}
Write-Host ''

# 判定（优先用窗口可见时间，因为那才是用户真正"看到界面"的时刻）
$keyTime = if ($windowSec) { $windowSec } elseif ($portReadySec) { $portReadySec } else { $firstProcSec }
if ($keyTime -ne $null) {
    if ($keyTime -lt 5) {
        Write-Host '  >>> 很快（< 5 秒）' -ForegroundColor Green
    } elseif ($keyTime -lt 12) {
        Write-Host '  >>> 一般（5-12 秒）' -ForegroundColor Yellow
    } else {
        Write-Host '  >>> 慢（> 12 秒）' -ForegroundColor Red
    }
}

# 写日志
$bundlesStr = if ($bundles) { $bundles.Count.ToString() + ' 个插件' } else { '未知' }
Log ("测量完成: 开机后=$bootSec s, 首进程=$firstProcSec s, 端口就绪=$portReadySec s, 窗口可见=$windowSec s, 跨度=$spanSec s, 插件=$bundlesStr")

Write-Host ''
Write-Host '  结果已追加到 .startup-timing.log' -ForegroundColor Gray
Write-Host ''
Read-Host '按 Enter 关闭'
