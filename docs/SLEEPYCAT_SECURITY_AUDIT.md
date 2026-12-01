# SleepyCat 安全审查报告与代码修改记录

> 基线：KuroCat `c98093c`（v5.1.8，MIT）→ 分支 `sleepycat`（SleepyCat v1.0.0）
> 目标平台：macOS Apple Silicon（aarch64-apple-darwin），macOS 11.0+
> 审查日期：2026-12-01

---

## 1. 审查范围

| 范围 | 内容 |
|---|---|
| Rust 后端 | `src-tauri/src/*.rs`（共 23 个模块，约 4.6 万行）、`build.rs`、`native/trackpad.c` |
| 前端 | `src/*.ts`、`index.html`、`menu.html`、`obs.html`（现为 `live.html`） |
| 构建配置 | `tauri.conf.json`、`capabilities/`、`Cargo.toml`、`package.json`、`vite*.config.ts`、`scripts/*`、`.github/workflows/release.yml` |
| 第三方依赖 | npm 86 个包（`package-lock.json`）；Rust 453 个 crate（`Cargo.lock`），其中 244 个链接进 macOS 二进制 |

未纳入运行审查：`android/`、`src-kylin/`、`website/`、Windows/Linux 专用代码路径。这些代码保持原样，没有在本机编译。

---

## 2. 审查发现

### 2.1 网络与外部接口（均已移除）

| # | 严重度 | 发现 | 位置（原始代码） | 处理 |
|---|---|---|---|---|
| N1 | 高 | **自动更新器**：启动后台线程定期请求 `kurocat.org`、`qianyi.one`、`api.github.com`；用 `/usr/bin/curl` 下载 `.app.tar.gz`，用 `xattr` 去除隔离属性，再通过 `/bin/sh` 替换自身并执行 `tccutil reset` | `updater.rs`（1459 行） | 整个模块删除 |
| N2 | 高 | **MCP HTTP 服务**：启动时**无条件**监听 `127.0.0.1:27420`（`/mcp`、`/hook`、`/agent/event`、`/health`），可远程修改设置、写入自定义猫皮肤；另有 `--mcp` stdio 模式 | `mcp.rs`（3500 行）、`main.rs` | 删除模块、`--mcp`/`--hook` 命令行入口及全部相关命令 |
| N3 | 高 | **写入其他 AI 工具配置**：启动时自动“修复”用户家目录下 Claude Code / Cursor / Copilot / Codex / Gemini 等工具的 hooks 配置文件，并生成 DeepSeek / OpenCode 插件 | `companion_hooks.rs`（976 行）、`mcp.rs` | 整个模块删除 |
| N4 | 中 | **OBS 浏览器源服务**：可选 HTTP+SSE 服务 `127.0.0.1:27421`，会**实时广播键盘/鼠标输入事件** | `obs.rs`（921 行）、`obsMain.ts` 中的 EventSource | 删除服务端与 SSE 客户端 |
| N5 | 中 | **CSP 为 `null`**：WebView 没有任何内容安全策略 | `tauri.conf.json` | 改为严格 CSP（见 §3.3） |
| N6 | 低 | **能力过宽**：capabilities 授予了 `core:default`（包括从 JS 创建 webview、操作托盘/菜单/路径等） | `capabilities/default.json` | 收紧为 3 项最小权限 |
| N7 | 低 | WebView 导航没有限制 | — | 新增导航守卫插件（见 §3.3） |

### 2.2 系统权限与持久化

| # | 严重度 | 发现 | 处理 |
|---|---|---|---|
| P1 | 中 | **首次运行默认开启自启**：`default_autostart() = true`，首次启动即写入 `~/Library/LaunchAgents/com.kurocat.pet.plist`，未征得用户同意 | 默认改为 `false`，只有用户在菜单中主动开启才写入 |
| P2 | 中 | **启动时静默执行 `tccutil reset`**：检测到签名变化时，自动重置本应用的辅助功能/输入监控 TCC 记录 | 移除自动执行；托盘中由用户手动点击的“重置旧权限”保留 |
| P3 | 信息 | 启动时调用 `AXIsProcessTrustedWithOptions(prompt)` / `CGRequestListenEventAccess()` | 第一轮保留；**第二轮改为只在用户点击“去开启”时调用**（见 3.5）。这些 API 只会弹出系统授权框，授权与否由用户决定 |
| P4 | 信息 | 获得辅助功能权限后，CGEventTap 优先使用 `kCGEventTapOptionDefault`（主动 tap） | **保留**。已核实回调原样返回事件，不修改、不吞掉输入。若改为 ListenOnly，在 macOS 15/26 和蓝牙键盘上可能丢失键盘事件，会影响键位联动 |
| P5 | 低 | 子进程 `open`、`osascript` 使用相对路径 | 改为 `/usr/bin/open`、`/usr/bin/osascript`，防止 PATH 劫持。`osascript` 对话框文本已正确转义 `\` 和 `"`，不存在注入 |
| P6 | 低 | LaunchAgent plist 拼接可执行文件路径时未做 XML 转义 | 增加 `& < >` 转义 |

### 2.3 键盘输入隐私

| 检查项 | 结论 |
|---|---|
| 键值是否落盘 | **否**。`settings.json` 只保存外观和配置（尾巴键 ID 是用户选择的配置，不是输入记录）；`localStorage` 只保存 UI 折叠状态和“提示已关闭”标记 |
| 键值是否外发 | 原版会经 OBS SSE 广播（N4），已删除。现在键值只通过进程内 Tauri IPC（`kuro-input` 事件）发送给本应用自己的 WebView |
| 日志 | `privacy.log` 仅在 `--privacy-debug` 时写入，且只含元数据；Rust 侧没有输出任何键值 |
| 密码保护 | **完整保留**。`privacy.rs` 检测到密码框或系统安全输入时，`input_hook.rs` 直接 `continue`，只发送不含内容的 `PrivacyTyping` 脉冲，**具体键值不会离开 Rust 层** |

### 2.4 第三方依赖

| 检查 | 结果 |
|---|---|
| npm 来源 / 完整性 | 86 个包全部来自 `registry.npmjs.org`，均有 `integrity` 哈希；`npm audit`：**0 个漏洞** |
| 打包进 App 的 JS 依赖 | 只有 `three@0.187.0`（MIT）和 `@tauri-apps/api@2.12.5`（Apache-2.0 OR MIT） |
| Crate 来源 | 244 个 macOS 链接 crate 全部来自 crates.io，没有 git/path 依赖 |
| `cargo audit`（RustSec） | 原有 1 个漏洞：`cookie 0.18.2`（RUSTSEC-2026-0594，中危）→ **已升级到 0.18.3**。剩余 3 条提示：`chrono`（不再维护）、`proc-macro-error`（不再维护，仅编译期）、`glib`（unsound，**仅 Linux**） |
| 构建脚本 | `build.rs` 只编译本地 `native/trackpad.c`；`scripts/macos-codesign.sh` 只在 `create-cert` 时下载 rcodesign，且固定了 SHA-256 |
| 许可证 | 全部为宽松许可（MIT/Apache/BSD/Zlib/Unicode）或弱 copyleft（MPL-2.0，5 个 crate）。清单见 `THIRD_PARTY_NOTICES.md` |

---

## 3. 代码修改记录

改动规模（不含 lockfile、语言包和生成的 schema）：**+211 / −9606 行**。

### 3.1 删除的文件

| 文件 | 行数 | 原因 |
|---|---|---|
| `src-tauri/src/updater.rs` | 1459 | 自动更新、遥测式版本检查 |
| `src-tauri/src/mcp.rs` | 3500 | MCP / Hook HTTP 服务（AI 接口） |
| `src-tauri/src/obs.rs` | 921 | OBS HTTP/SSE 服务 |
| `src-tauri/src/companion_hooks.rs` | 976 | 改写第三方 AI 工具配置 |
| `src/agentCompanion.ts` | 765 | AI 伴侣气泡（数据源已删除） |

### 3.2 Rust 后端

| 文件 | 修改 |
|---|---|
| `main.rs` | 删除 `--mcp`、`--hook` 入口；crate 改名为 `sleepycat_lib` |
| `lib.rs` | 新增 `BUNDLE_ID` 常量；删除命令 `get_mcp_config`、`get_agent_hooks_config`、`get_obs_url`、`get_cached_update_info`、`check_for_update`、`install_update`、`open_release_page`、`load_local_whale_avatar`；删除启动时的更新检查、hooks 修复、MCP 服务、OBS 事件转发；`AppState` 删除 `mcp_enabled`；`get_app_version` 改用 `CARGO_PKG_VERSION`；**新增 `navigation_guard_plugin` 和单元测试**；live 窗口改为加载 `live.html` |
| `config.rs` | 删除 `mcp_enabled`/`mcp_port`/`obs_enabled`/`obs_port`/`obs_hide_pet` 字段；**自启默认关闭**；数据目录改为 `~/Library/Application Support/sleepycat`；LaunchAgent 标签改为 `com.sleepycat.desktop`，路径增加 XML 转义 |
| `tray.rs` | 删除 MCP 开关、OBS 子菜单（开关 / 隐藏 / 浏览器预览）、“检查更新”；直播捕获窗归入新的“直播捕获窗”子菜单 |
| `input_hook.rs` | 删除 OBS 广播；**删除启动时自动执行 `tccutil reset`** 及其签名检测辅助函数；Bundle ID 改为引用常量；`open`/`osascript` 改为绝对路径 |
| `trackpad.rs` | 删除 OBS 广播 |
| `game_detect.rs`、`privacy.rs` | 自身进程排除列表加入 `sleepycat` |
| `Cargo.toml` | 包名 `sleepycat`、二进制名 `SleepyCat`、版本 1.0.0；删除仅更新器使用的 `Win32_Networking_WinHttp` 特性 |
| `Cargo.lock` | `cookie` 0.18.2 → 0.18.3 |

### 3.3 配置与网络加固

- **`tauri.conf.json`**：`productName` 改为 `SleepyCat`，`identifier` 改为 `com.sleepycat.desktop`，最低系统 `11.0`，启用 ad-hoc 签名（`signingIdentity: "-"`）和 Hardened Runtime。严格 CSP：
  `default-src 'self'; script-src 'self'; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; …`
  （`'self'` 用于加载本地 mp3 资源；dev 模式额外放行 `ws://localhost:1420`）
- **`capabilities/default.json`**：`core:default` 等 11 项 → 只保留 `core:event:default`、`core:window:allow-start-dragging`、`core:window:allow-close`
- **导航守卫**：所有 WebView 只能停留在 `tauri://localhost`（Windows 为 `http://tauri.localhost`；仅 debug 构建允许 `localhost:1420`）；`https://`、`file://`、`data:`、`javascript:` 一律拒绝

### 3.4 前端

| 文件 | 修改 |
|---|---|
| `src/main.ts` | 删除 AI 伴侣控制器、MCP/Hook 配置复制、更新检查/安装/发布页/忽略版本逻辑；气泡留白固定为 0（等同原版无 AI 会话的状态，布局不变）；toast 组件保留（锁定、Wayland、管理员提示仍在使用） |
| `src/menuMain.ts`、`menu.html` | 删除 MCP 卡片、OBS 卡片、检查更新按钮；页脚改为只显示版本号 |
| `index.html` | 删除 AI 气泡容器、“立即更新”/“打开发布页”按钮、MCP/Hook 菜单项、检查更新菜单项 |
| `obs.html` → `live.html`，`obsMain.ts` → `liveMain.ts` | 删除 EventSource/SSE 通道和 AI 气泡，只保留本地直播捕获窗（通过 Tauri IPC 接收数据，绿幕抠像用） |
| `locales/*.json` | 9 种语言各删除 29 个失效键，新增 `tray.live_menu`，界面中的 KuroCat 文案改为 SleepyCat |
| `vite.config.ts` | 构建入口 `obs` 改为 `live` |

### 3.5 功能调整（应用户要求）

| 改动 | 内容 |
|---|---|
| **新增 4 只狗狗角色** | 金毛、比熊、黑白边牧、八哥（`cats.rs::builtin_dogs`）。只组合了原渲染器已有的部件（垂耳/折耳、圆鼻头、吐舌、隐藏胡须、下垂眼角、双色/重点色花纹），没有改动 3D/2D 模型。新增单元测试，确认 4 只狗都通过原作者的皮肤校验函数，且参数在渲染器允许范围内 |
| 狗狗名牌 | 默认不带名字，由用户在控制面板里自行命名 |
| 狗狗品种名 | 只提供中文（简/繁）和英文，其余 7 种语言显示英文名 |
| **删除“大肥鱼”角色** | 删除 `dafeiyuRenderer.ts`（1447 行）、4 张 webp 素材及其 MIT 声明（素材不再分发）；把 `'dafeiyu'` 从角色类型中去掉后，按编译器报错逐处清理 2D 引擎（62 处）、`main.ts`、`menuMain.ts`、`liveMain.ts`、3D 引擎、名牌、键盘、Rust 后端和语言包中的相关分支，猫的分支逻辑保持不变；旧设置中的 `dafeiyu` 会自动迁移为小黑猫 |
| **新增“蓝白英短”** | 按用户照片制作：颜色从照片取样（灰 #4a4a50、耳内白、鼻 #dcab9f），“燕尾服”花纹 + 5 个白色斑点（额头倒 V、口鼻下巴、脖子一圈、上胸口），名牌留空 |
| 默认语言 | 新装默认简体中文（原为“跟随系统”），可在控制面板切换，含“跟随系统” |
| **权限引导** | 启动时不再弹出系统授权框：去掉启动时的显式请求，并在无权限时跳过必然失败、会触发系统弹窗的键盘 tap 尝试。改为猫旁提示“授权后小猫才能跟着你打字 [去授权]” |
| **权限检查入口** | 控制面板“系统”页顶部新增“键盘联动权限”卡片：两项权限状态、“去开启”（此时才请求并打开对应系统设置页）、每秒自动刷新、按键计数、需要时提供“重启 SleepyCat”；控制面板右上角盾牌图标直达该卡片，权限缺失时显示红点；托盘的“打开隐私设置”项也会先登记再打开 |
| 打包 | 新增 `scripts/package-macos.sh`（`CI=true` 跳过访达自动化，不申请任何权限）和 `docs/INSTALL_zh-CN.txt`，产物输出到 `release/`（已加入 `.gitignore`） |
| **狗狗专属动作** | 皮肤新增 `species` 字段，4 只狗标记为 `dog`，猫不受影响。2D 和 3D 都实现了：①开心（被摸、挠下巴、喂零食、快速打字）时狂摇尾巴；②吐舌哈气（兴奋时，或闲置时每 14～26 秒一阵）；③做表情时头顶冒“汪！”气泡（预留 `onDogBark` 回调，用于以后接狗叫音频）；④卡通版抬腿尿尿：身体侧倾、单只后爪抬起、黄色水流和水渍，结束时抖身体，水渍 9 秒后淡出。触发方式：⌥⇧+7、控制面板“互动”页的“🐶 抬腿”按钮（只对狗显示），以及闲置时随机触发（每 1.5～3.5 分钟最多一次，可用“狗狗偶尔随地小便”开关关闭） |
| 运行时诊断 | 新增 `report_frontend_error`：WebView 中未捕获的错误输出到进程 stderr（不写文件、不外发），便于排查渲染循环异常 |
| 蓝白英短二次调整 | 胸腹白色改为 4 块重叠的斑点，消除边缘的阶梯感，白色从脖子到肚子保持较宽 |

### 3.6 完整保留（未改动）

完全未改动的文件：`furShader3d.ts`、`keyboardLayout.ts`、`audio.ts`、`handoverStage.ts`、`siameseHandover.ts`、`trackpad.ts`、`petInteraction.ts`、`macos_window.rs`、`bubble_headroom.rs`、`handover_stage.rs`、`gamepad.rs`（`input_hook.rs` 只改了权限请求时机，见 3.5）。`catEngine.ts`、`catEngine3d.ts`、`keyboard3d.ts`、`catNameTag*.ts`、`catSkins.ts`、`cats.rs` 只删除了大肥鱼分支或新增了狗狗数据（见 3.5），猫咪相关代码没有改动。全部 3D 模型、材质、灯光、原有猫咪皮肤、动画、音频、键位联动、鼠标/滚轮联动、猫爪物理、透明窗口、拖拽、缩放、鼠标穿透逻辑都保留。`LICENSE` 原样保留（大肥鱼素材的 MIT 声明随素材一起移除，见 3.5）。

---

## 4. 验证结果

| 项目 | 结果 |
|---|---|
| Rust 单元测试 `cargo test` | **104 / 104 通过**（含新增的导航守卫测试） |
| JS 测试 `scripts/test-*.mjs` | **14 / 14 通过**（需要 `node --experimental-strip-types`） |
| TypeScript `tsc --noEmit` | 通过 |
| Release 构建 | `SleepyCat.app`，5.5 MB，`Mach-O 64-bit executable arm64` |
| 签名 | `Identifier=com.sleepycat.desktop`，`flags=adhoc,runtime`，`codesign --verify --deep --strict` 通过 |
| 二进制导入符号 | **没有** `socket`/`connect`/`bind`/`listen`/`accept`/`getaddrinfo` |
| 二进制字符串 | 不包含 `kurocat.org`、`qianyi`、`api.github`、`/mcp`、`/hook`、`/obs`、`27420`、`27421` |
| 前端产物 URL | 只有 `w3.org` SVG/XHTML 命名空间字符串 |
| 运行测试（约 80 秒） | 主进程正常；宠物窗口 420×440、置顶层级、显示在屏幕上；**进程没有任何 TCP/UDP socket**；27420/27421 无监听；没有创建 LaunchAgent；没有执行 TCC 重置；stderr 无错误；通过 AppleScript `quit` 正常退出 |

### 4.1 断网与敏感数据专项复查

| 检查项 | 方法 | 结果 |
|---|---|---|
| 源码网络 API | 扫描 Rust（`std::net`/HTTP 客户端/URL）和前端（`fetch`/XHR/WebSocket/EventSource/sendBeacon/`window.open`/跳转） | 只有 `audio.ts` 用同源 `fetch` 读取打包的 mp3，`dafeiyuRenderer.ts` 用 `new Image()` 加载打包的 webp |
| 依赖树 | `cargo tree`（aarch64-apple-darwin） | 没有 reqwest/hyper/ureq/rustls/native-tls/openssl/tungstenite/mio/tauri-plugin-*；tokio 没有启用 `net` 特性 |
| 链接框架 | `otool -L` | 没有 CFNetwork、Network.framework、SystemConfiguration |
| 导入符号 | `nm -u` | 没有 `socket/connect/bind/listen/accept/getaddrinfo/send/recv`，没有 `nw_*`/`CFSocket*`/`CFHTTP*`/`NSURLSession` |
| Entitlements / 权限声明 | `codesign -d --entitlements`、Info.plist | 无任何 entitlement；没有摄像头/麦克风/定位/通讯录等 `NS*UsageDescription` |
| **运行时 socket** | 启动 App，定位它的 3 个 WebKit 子进程（GPU / **Networking** / WebContent），每 2 秒执行一次 `lsof -i`，共 60 秒（已用其他进程验证检测方法有效） | **4 个进程均为 0 个 IPv4/IPv6 socket** |
| 运行时流量 | `nettop -P` | 没有任何 SleepyCat/WebKit 流量条目 |
| WebKit 存储 | 读取 `Cache.db`、`observations.db`、LocalStorage、NetworkCache | 缓存表为空、观测域名 0 条、LocalStorage 为空、NetworkCache 只有 salt；未创建 `~/Library/HTTPStorages/com.sleepycat.desktop` |
| 剪贴板 | 扫描 `clipboard.read*`/`NSPasteboard`/`pbpaste` | 只有用户点击触发的写入，**没有任何读取** |
| 摄像头/麦克风/屏幕录制/定位/钥匙串 | 扫描 `getUserMedia`/`getDisplayMedia`/`AVCapture`/`CGWindowListCreateImage`/ScreenCaptureKit/`SecItem`/`CLLocation` | 无 |
| 读取其他应用的信息 | 审查 `privacy.rs`、`game_detect.rs` | 密码检测只读焦点控件的 `AXRole/AXSubrole/AXTitle/AXDescription/AXPlaceholderValue`，**不读 `AXValue`（输入内容）**；游戏检测只读前台应用的 Bundle ID 和名称。两者只在内存中分类，不落盘、不外发 |
| 私有框架 | `native/trackpad.c` | 通过 `dlopen` 加载 Apple 私有框架 MultitouchSupport，只读取触点坐标；**默认关闭**（`trackpadEnabled=false`），用户开启后才会加载 |
| 日志与控制台 | 扫描 `println!/eprintln!/console.log` | 没有输出键值 |

### 4.2 第二轮加强复查

| 检查项 | 方法 | 结果 |
|---|---|---|
| 供应链配置 | 查找 `.npmrc`、`.cargo/config`、`rust-toolchain`、git hooks、npm 生命周期脚本、Cargo `[patch]`/git 依赖 | 均不存在；`Cargo.lock` 中 452 个 crate 全部来自 crates.io；带安装脚本的 esbuild/fsevents 只在开发期用到，且使用 `--ignore-scripts` 安装 |
| 前端隐藏资源 | HTML/CSS 中的 `<link>`/`@import`/`url()`/`href`/`src`，语言包中的 URL，`innerHTML` | 只有本地文件和内联 SVG；语言包里没有 URL；`innerHTML` 只用来清空元素 |
| 合成输入 / 控制其他应用 | `CGEventPost`、`SendInput`、`AXUIElementSetAttributeValue`、`AXUIElementPerformAction` | 无 |
| 读取其他窗口 | `CGWindowListCopyWindowInfo` 的用法 | 只读 PID、层级、透明度、边界（用于全屏检测），**不读窗口标题，不截图** |
| 本地 IPC | Unix socket、XPC、分布式通知、Mach port | 无 |
| 暴露给前端的 52 个命令 | 逐个检查副作用 | 只写 `settings.json`（应用自己的目录）；登录项只在用户手动开关时写入；在 macOS 上 `restart_as_admin` 和 `create_desktop_shortcut` 为空操作 |
| 自定义皮肤文件 | `cats.rs` 字段 | 没有 URL 或图片路径字段 |
| **运行时（加强版）** | 开启直播捕获窗、使用 `--demo` 注入模拟键鼠、3D 模式；每 0.5 秒对全部 6 个进程（主进程 + GPU + Networking + 3 个 WebContent）执行 `lsof -i`，持续 90 秒 | **180 次采样，socket 数为 0** |
| **统一日志**（可发现瞬时连接） | `/usr/bin/log show` 按 PID 过滤，共 8866 行 | 网络子系统只有 13 条初始化日志（Cookie 存储、读取 networkd 配置）；178 条加载记录全部为 `tauri://` 自定义协议的进程内加载；WebKit Networking 进程的 `NetworkResourceLoader` **为 0**；mDNSResponder 中没有来自这些 PID 的 DNS 查询 |
| 剪贴板（运行时） | 统一日志中的 CFPasteboard | **没有读取通用剪贴板**，读取只发生在系统输入法/键盘布局专用的内部 pasteboard。发现 6 次写入，均由真实的 ⌘C 按键经“编辑 → 拷贝”菜单触发（见 §5 第 7 条） |

### 4.3 狗狗动作的运行时验证

我加了一个临时测试开关：按时间顺序发出“开心 → 抬腿 → 挠下巴”事件，并从 SleepyCat 自己的画布导出 PNG（只读自身画面，不需要屏幕录制权限）。分别跑了 3D 金毛和 2D 八哥，测试结束后这些临时代码已全部删除。

- 诊断通道有效（故意制造的探测错误被捕获）；整个过程中**没有任何前端运行时错误**
- 截帧确认“汪！”气泡、吐舌头、身体侧倾、后爪抬起、水流和水渍都正常显示。水渍最初被键盘挡住，按截帧把位置调到了身体外侧、键盘上沿以上
- 同样用截帧检查了蓝白英短，并据此修正了胸前白色的阶梯状边缘

**未能自动验证的部分**：键盘和触控板的实时联动需要用户在“系统设置 → 隐私与安全性”中手动授予“辅助功能”和“输入监控”权限。本次没有、也不会替用户授权，因此键位联动需要你本人授权后肉眼确认。3D 渲染效果同理需要人工确认（读取屏幕内容需要屏幕录制权限，所以没有截图）。

---

## 5. 剩余风险与说明

1. **没有启用 App Sandbox**：启用后会导致基于 AX 的密码框检测（隐私保护）、全局键鼠监听和登录项失效，与“完整保留”的要求冲突。网络限制目前靠“代码中无网络实现 + CSP + 导航守卫 + 最小 capabilities”实现。WKWebView 的网络进程归 Apple 管理，如果需要系统级强制断网，建议配合 LuLu / Little Snitch 等防火墙对 `SleepyCat` 设置拒绝规则。
2. **`macOSPrivateApi: true`**：透明窗口需要用到，所以无法上架 Mac App Store。
3. **签名**：已改为固定的自签名证书（`scripts/package-macos.sh` 用 rcodesign 签名，全程不碰钥匙串，证书在仓库外的 `~/.sleepycat-signing/`）。指定要求为 `identifier "com.sleepycat.desktop" and certificate leaf = H"…"`，升级后授权不会失效，Hardened Runtime 保留。自签名证书没有经过 Apple 公证，第一次打开仍需在“隐私与安全性”里放行。
4. **非 macOS 平台**：Windows/Linux/麒麟代码只做了编译层面的引用清理，没有构建或测试。上游的 GitHub 发布流程 `release.yml`、`CODE_SIGNING_POLICY.md` 已删除，`SECURITY.md` 已改写为 SleepyCat 版本，上游的 README 移到了 `docs/upstream/`。
5. `website/`、`scripts/generate-kurocat-subpages.mjs`、`scripts/postbuild-kurocat-seo.mjs`、README 是上游官网和文档，包含外部链接，但不会打包进 App。
6. `cats.rs` 中原本供 MCP 调用的自定义皮肤写入函数现已无调用方（编译器提示为 dead code），运行时不可达。
7. **⌘C 会覆盖剪贴板（与原版行为相同，低危，不是泄露）**：SleepyCat 处于前台时（例如刚启动、或弹出授权框时），按 ⌘C 会被 Tauri 默认“编辑”菜单接收，把 SleepyCat 页面里（通常为空的）选区写进剪贴板，导致你原来复制的内容被清掉。程序不会读取剪贴板。保留“编辑”菜单是为了让菜单窗口里的名牌输入框能正常复制粘贴。

---

## 6. 本地开发环境

| 组件 | 版本 / 位置 |
|---|---|
| macOS | 26.7.3（arm64） |
| Xcode CLT / clang | `/Applications/Xcode.app`，Apple clang 17.0.0 |
| Node / npm | v22.14.0 / 10.9.2（nvm） |
| Rust | 1.100.1 stable（`rustup` minimal profile，`~/.cargo`），target `aarch64-apple-darwin` |
| 额外工具 | `cargo-audit`（本次安装，用于依赖漏洞扫描） |

```bash
source ~/.cargo/env
npm ci --ignore-scripts
npm run tauri:dev                       # 开发模式
npx tauri build --bundles app           # Release：src-tauri/target/release/bundle/macos/SleepyCat.app
(cd src-tauri && cargo test && cargo audit)
```
