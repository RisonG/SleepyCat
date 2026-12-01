# SleepyCat 🐈

一只陪你打字的桌面小猫（也有小狗）。这是个人自用的二次开发版本，基于开源项目 [KuroCat](https://github.com/qianyiai/KuroCat)，重点做了**隐私与安全加固**：完全离线运行，不联网、不自动更新、不上传任何数据。

> 当前版本：**v1.0.0** · 平台：macOS（Apple 芯片，macOS 11+）

## 特点

- **完全离线**：去掉了自动更新、遥测、MCP、OBS 和 AI 服务接口；严格的内容安全策略 + 页面导航拦截 + 最小权限
- **隐私友好**：不保存、不上传键盘输入；在密码框里打字时小猫会闭眼，不显示按键
- **不擅自要权限**：启动时不弹系统授权框，由你在控制面板的“键盘联动权限”卡片里自己决定
- **完整保留原版体验**：Three.js 3D 小猫（也可切换 2D）、键位实时联动、鼠标与滚轮联动、猫爪动画、透明窗口、拖拽缩放、鼠标穿透
- **新角色**：蓝白英短，以及金毛、比熊、黑白边牧、八哥 4 只狗狗（会狂摇尾巴、吐舌头、“汪！”、抬腿……）
- **默认简体中文**，可切换 9 种语言

## 安装

从 Releases 下载 `SleepyCat_x.x.x_aarch64.dmg`，拖进“应用程序”。第一次打开的放行步骤和权限设置见 [安装说明](docs/INSTALL_zh-CN.txt)。

## 从源码构建

需要：Xcode Command Line Tools、Node.js 22+、Rust（stable）。

```bash
npm ci --ignore-scripts
npm run tauri:dev                 # 开发模式
scripts/package-macos.sh          # 打包：输出到 release/
(cd src-tauri && cargo test)      # 单元测试
```

## 文档

- [安全审查报告与修改记录](docs/SLEEPYCAT_SECURITY_AUDIT.md)
- [开发清单 / 后续计划](docs/ROADMAP.md)
- [安全说明](SECURITY.md)
- [第三方声明](THIRD_PARTY_NOTICES.md)
- 上游原版说明：[docs/upstream/](docs/upstream/)

## 致谢与许可证

SleepyCat 基于 [KuroCat](https://github.com/qianyiai/KuroCat)（MIT License，Copyright (c) 2026 KuroCat Contributors）。原版的 3D/2D 渲染、键位联动和交互逻辑都来自 KuroCat 作者与贡献者，感谢他们的开源。

本项目沿用 [MIT License](LICENSE)。第三方依赖的许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
