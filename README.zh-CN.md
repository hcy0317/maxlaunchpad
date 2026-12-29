<div align="center">

[English](./README.md) | **简体中文**

<img src="./docs/assets/readme-banner.svg" alt="MaxLaunchpad 头图" width="100%" />

# MaxLaunchpad

**用肌肉记忆瞬间启动应用 —— 纯扁平极简可视化键盘启动器**

310 个单键直达槽位 · 跨屏跨 DPI 无单位比例自适应缩放 · 冷呼出性能优化 · Windows 管理员自动降权启动器 · **中英双语**界面 · 可移植 YAML 配置

![Electron](https://img.shields.io/badge/Electron-Forge%20%C2%B7%20Webpack-47848F?style=flat-square&logo=electron&logoColor=white) ![React](https://img.shields.io/badge/React-TypeScript-61DAFB?style=flat-square&logo=react&logoColor=111827) ![Node](https://img.shields.io/badge/Node.js-%3E%3D22.20-339933?style=flat-square&logo=node.js&logoColor=white) ![Version](https://img.shields.io/badge/Version-1.1.8-8B5CF6?style=flat-square) ![Platforms](https://img.shields.io/badge/OS-Windows%20%C2%B7%20macOS%20%C2%B7%20Ubuntu-3B82F6?style=flat-square) [![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-f59e0b?style=flat-square)](./LICENSE)

[本版核心改造](#本版核心改造) · [系统架构](#系统架构) · [安装与构建](#安装与构建) · [开发与测试](#开发与测试) · [完整文档](#完整文档)

</div>

---

<div align="center">
<img src="./docs/assets/screenshot.png" alt="MaxLaunchpad 界面截图" width="88%" />
</div>

## 本版核心改造

本项目基于 [AwesomeDog/maxlaunchpad](https://github.com/AwesomeDog/maxlaunchpad)（MIT）持续维护与深度重构（当前 `v1.1.8`），累计完成 **21 项自主工程升级**，聚焦极简界面、多屏缩放稳定性、呼出响应速度与 Windows 原生体验：

| 改造维度 | 工程落地细节 |
| :--- | :--- |
| **纯扁平极简界面重构** | 重构通栏分段标签栏与纯扁平视觉体系，优化键盘编辑交互，支持跨平台系统字体选择 |
| **跨屏 / 跨 DPI 无单位比例缩放** | 以 `windowSizeRatio` / `contentScaleRatio` 替代绝对像素尺寸；禁用最大化/全屏并隔离切屏与显示拓扑变化，仅在手动拖拽结束后持久化 |
| **冷呼出与进程优先级优化** | 消除缩放未变时的无效 Chromium zoom 刷新；Windows 启动自动恢复进程优先级为 `Normal`（配套 `scripts/repair-windows-startup.ps1`）；呼出追踪与 250ms 内存采样由 `MAXLAUNCHPAD_SHOW_DIAGNOSTICS=1` 按需开启 |
| **Windows 管理员自动降权启动** | 内置无窗口 C#（.NET Framework 4.x）辅助器 `scripts/win-deelevate-launcher/Program.cs`，通过桌面 Explorer COM（`IShellWindows` → `IShellDispatch2.ShellExecute`）在主程序提权运行时自动以普通权限启动目标应用 |
| **双语与托盘本地化加固** | 完善 `en` / `zh-CN` 界面与系统托盘文案，主进程、预加载层与渲染层全链路采用 `zod` 契约校验 |
| **图标批量提取与构建解耦** | 解除本地图标生成对外部二进制工具的硬依赖，并新增 Windows 批量图标提取管线（`src/main/iconService/winBatch.ts`） |

---

## 基础特性

- **单键零思考启动**：全局快捷键 <kbd>Alt</kbd> + <kbd>`</kbd>（可自定义）一键呼出，按下对应字母键即刻启动应用，无需输入检索。
- **310 个专属快捷键槽位**：10 组工作区标签页 × 30 个主键盘按键 + 10 个全局功能键。
- **拖拽绑定**：直接从资源管理器 / Finder 拖入可执行文件或快捷方式即可完成映射。
- **人类可读 YAML 配置**：配置纯文本持久化，方便 Git 版本管理、跨机同步与备份。

---

## 系统架构

```mermaid
flowchart LR
  User["全局快捷键 / 系统托盘"] --> Main["Electron 主进程<br/>src/main/"]
  subgraph MainModules["主进程核心服务"]
    Win["window.ts + windowPlacement.ts<br/>无单位比例多屏定位"]
    Cfg["configStore.ts<br/>YAML 配置 + Zod 校验"]
    Icon["iconService/<br/>Windows 批量图标提取与缓存"]
    Launch["launcher/<br/>权限检测 + Explorer COM 降权启动"]
  end
  Main --> MainModules
  Main <-->|contextBridge IPC| Preload["src/preload/index.ts"]
  Preload <--> Renderer["React + TypeScript 渲染层<br/>src/renderer/ · Context+Reducer · i18n"]
```

---

## 安装与构建

### 从源码构建（推荐获取本版最新改造）

- **环境要求**：Node.js `>= 22.20.0`，npm `>= 10`。

```bash
git clone https://github.com/hcy0317/maxlaunchpad.git
cd maxlaunchpad
npm install

# 开发模式热重载启动
npm start

# 使用 Electron Forge 构建各平台安装包
npm run make:win    # Windows 安装包
npm run make:mac    # macOS .app / .dmg
npm run make:linux  # Linux .deb 安装包
```

- **Windows 启动优先级修复**：若开机自启优先级被系统降为较低级别，运行 `./scripts/repair-windows-startup.ps1`。
- **性能诊断开关**：设置环境变量 `MAXLAUNCHPAD_SHOW_DIAGNOSTICS=1` 开启呼出耗时与 250ms 内存采样诊断。

---

## 开发与测试

```bash
npm test            # 运行 Jest 单元与渲染测试套件（ts-jest + jsdom）
npm run lint:fix    # 自动修复 ESLint 问题
```

<details>
<summary><strong>项目目录结构</strong></summary>

```text
maxlaunchpad/
├── src/
│   ├── main/                 # Electron 主进程（windowPlacement、showDiagnostics、hotkey、tray、configStore、iconService、launcher）
│   ├── preload/index.ts      # contextBridge 安全 IPC 桥接
│   ├── renderer/             # React + TypeScript 渲染层（components、hooks、state、i18n/{en,zh-CN}.json、styles）
│   └── shared/               # Zod Schema、IPC 通道契约、托盘双语、窗口行为规范
├── scripts/                  # 图标生成、Windows C# 降权辅助器构建、启动优先级修复脚本
├── docs/                     # 使用指南、FAQ、配置样例、产品规格、技术架构与国际化文档
├── forge.config.ts           # Electron Forge 打包、辅助器校验钩子与 Fuses
└── jest.config.js            # ts-jest + jsdom 测试配置
```

</details>

---

## 完整文档

- [使用指南](./docs/guide/index.md)
- [配置样例](./docs/examples/index.md)
- [常见问题](./docs/faq/index.md)
- [产品规格说明](./docs/product/product-specification.md)
- [技术架构文档](./docs/tech/technical-architecture.md)
- [国际化指南](./docs/tech/i18n.md)

---

## 致谢

- **[AwesomeDog/maxlaunchpad](https://github.com/AwesomeDog/maxlaunchpad)**（MIT License，`Copyright (c) 2025 AwesomeDog`）—— 原版极简键盘启动器的设计理念与核心代码实现，特此致谢。
- **开源技术栈** —— 感谢 **[Electron](https://www.electronjs.org/)**、**[Electron Forge](https://www.electronforge.io/)**、**[React](https://react.dev/)**、**[TypeScript](https://www.typescriptlang.org/)**、**[i18next](https://www.i18next.com/)**、**[Zod](https://zod.dev/)** 与 **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)**。

---

## 开源协议

本维护分支的改造代码、Windows 降权助手、跨屏缩放修复、双语文档与整体衍生分发采用 **MIT + NO CLAUDE License (MITNC-1.0)**（`LicenseRef-MITNC-1.0`），完整条款见 [`./LICENSE`](./LICENSE)。

| 适用范围 | 条款摘要 |
| :--- | :--- |
| **一般用户与组织（个人、学术、自托管与商业使用）** | 享有完整 MIT 风格自由，前提是保留版权声明及第 2 条排除与传递条款。 |
| **排除主体（Section 2）** | 针对 **Anthropic, PBC** 及其关联方、爬虫、训练管线与 Claude 系列模型产品保留全部权利，并包含明确的 **文本与数据挖掘（TDM）** 退出声明。 |
| **上游代码部分** | 来自 [AwesomeDog/maxlaunchpad](https://github.com/AwesomeDog/maxlaunchpad) 的上游原始部分在 [`./LICENSE`](./LICENSE) 底部完整保留原 **MIT License** 声明（`Copyright (c) 2025 AwesomeDog`）。 |
