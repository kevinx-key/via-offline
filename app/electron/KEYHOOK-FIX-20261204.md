# keyhook 修复说明（2026-12-04）

## 一、问题

Windows 上开启「全局拦截」后，连续按 Shift 会触发**系统粘滞键**（Sticky Keys），弹窗抢焦点，表现为「R Shift 检测不到」。

## 二、根因

`app/electron/keyhook.cs` 的 `WH_KEYBOARD_LL` 钩子回调里做了**阻塞式 IO**：

```csharp
private static void WriteLine(string line)
{
    lock (WriteLock)
    {
        Console.Out.WriteLine(line);
        Console.Out.Flush();     // ← 管道满时会阻塞
    }
}
```

Windows 对低层钩子有 **`LowLevelHooksTimeout`（默认 300 ms）**。回调超时后，**操作系统会静默跳过这个钩子，把该次按键原样交给系统**。

于是：

1. 连续按 Shift 时，只要有一次 stdout 管道写阻塞（父进程读得慢 / 缓冲区满 / 首次 JIT），超时
2. 该次 Shift **漏到系统**
3. 系统累计到 5 次 → **弹出粘滞键对话框**
4. 对话框抢焦点 → 后续按键都进对话框 → **看起来完全检测不到 R Shift**

## 三、修复

### 1. 钩子回调零阻塞

改成无锁队列 + 独立写线程：

```csharp
private static readonly ConcurrentQueue<string> _outQueue = new ConcurrentQueue<string>();
private static readonly AutoResetEvent _outSignal = new AutoResetEvent(false);

// 钩子回调里只入队（几微秒）
private static void Enqueue(string line)
{
    _outQueue.Enqueue(line);
    try { _outSignal.Set(); } catch { }
}
```

写 stdout 全部移到 `WriterLoop()` 线程，钩子只负责 `Enqueue` + `return (IntPtr)1`。

### 2. 捕获期间抑制粘滞键

即使真有一次漏过去，也不让系统把它累计成粘滞键：

```csharp
private const uint SPI_GETSTICKYKEYS = 0x003A;
private const uint SPI_SETSTICKYKEYS = 0x003B;
private const uint SKF_HOTKEYACTIVE  = 0x00000004;  // 五次 Shift 快捷键

private static void SuppressStickyKeys()
{
    // 用 SystemParametersInfo 读当前值 → 清掉 SKF_HOTKEYACTIVE 位
    // 不改注册表，退出时 RestoreStickyKeys() 原样写回
}
```

- 启动钩子成功后调用
- `Stop()` 里恢复原值
- **不写注册表**，只改运行时状态，退出即还原

### 3. 附带修正

- `--self-test` / `--probe` 路径改用直接写 stdout（不经过队列，因为此时 writer 线程还没起）
- `_stopping` 时 `Set()` 一次信号，让 writer 线程能退出

## 四、编译

### 方式 A：Windows 原生（推荐，1 条命令）

在 Windows 上，把 `keyhook.cs` 放到任意目录，用系统自带的 .NET Framework 编译器：

```cmd
%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:exe /out:keyhook.exe keyhook.cs
```

然后：

```cmd
copy /Y keyhook.exe keyhook.bin
```

两个文件都要放到 `app\electron\` 下（`keyhook.bin` 是主力，`global-capture.js` 会优先复制它并改名 `.exe` 到临时目录，避免杀软误删）。

### 方式 B：在 Mac 上交叉编译

```bash
brew install mono          # 约 600 MB
mcs -target:exe -out:keyhook.exe keyhook.cs
cp keyhook.exe keyhook.bin
```

## 五、验证清单

| # | 操作 | 预期 |
|---|---|---|
| 1 | 编译，无 error | 只有 warn 或不输出 |
| 2 | 复制到 `app\electron\`，替换 `keyhook.exe` 和 `keyhook.bin` | — |
| 3 | 打开 key tester，点「Enable global interception」 | 按钮变「Stop interception」，显示 ● CAPTURING |
| 4 | **连续快速按左 Shift 10 次** | **不弹粘滞键窗口** ✅ |
| 5 | **连续快速按右 Shift 10 次** | **不弹粘滞键窗口**，键盘图上 R Shift 每次都亮 ✅ |
| 6 | 按 A / S / D | 对应键亮 |
| 7 | 按 Ctrl+Alt+F12 | 立即释放，按钮变回「Enable global interception」 |
| 8 | 退出程序后再按 5 次 Shift | **粘滞键恢复正常**（证明没有永久改系统设置） |

**第 8 条很重要** —— 确认 `RestoreStickyKeys()` 生效，没有把用户的系统设置改坏。

## 六、改动文件

- `app/electron/keyhook.cs`（已改，12,542 字节）
- `app/electron/keyhook.cs.bak-20261204`（原件备份）
- 待产出：`keyhook.exe`、`keyhook.bin`

## 七、如果修完仍然弹粘滞键

说明钩子根本没生效（不是超时问题），检查：

1. 杀软是否拦截了 `keyhook.exe`（看 Windows 事件查看器）
2. 是否需要管理员权限（普通用户也能装 LL 钩子，但某些安全策略会阻止）
3. 系统是否已经因为之前的失败把 Sticky Keys 打开了 —— 去「设置 → 辅助功能 → 键盘 → 粘滞键」关掉，再重测
