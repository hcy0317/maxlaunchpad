<div align="center">

**English** | [简体中文](./README.zh-CN.md)

<img src="./docs/assets/readme-banner.svg" alt="MaxLaunchpad Banner" width="100%" />

# MaxLaunchpad

**Launch Apps with Muscle Memory — Pure Flat Minimalist Visual Keyboard Launcher**

310 single-keystroke shortcuts · Dimensionless multi-monitor / multi-DPI ratio scaling · Instant summon latency · Windows automatic de-elevation helper · Bilingual **EN / 简体中文** UI · Portable YAML profiles

![Electron](https://img.shields.io/badge/Electron-Forge%20%C2%B7%20Webpack-47848F?style=flat-square&logo=electron&logoColor=white) ![React](https://img.shields.io/badge/React-TypeScript-61DAFB?style=flat-square&logo=react&logoColor=111827) ![Node](https://img.shields.io/badge/Node.js-%3E%3D22.20-339933?style=flat-square&logo=node.js&logoColor=white) ![Version](https://img.shields.io/badge/Version-1.1.8-8B5CF6?style=flat-square) ![Platforms](https://img.shields.io/badge/OS-Windows%20%C2%B7%20macOS%20%C2%B7%20Ubuntu-3B82F6?style=flat-square) [![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-f59e0b?style=flat-square)](./LICENSE)

[Enhancements](#key-enhancements-in-this-edition) · [Architecture](#architecture) · [Installation & Usage](#installation--usage) · [Development](#development) · [Documentation](#documentation)

</div>

---

<div align="center">
<img src="./docs/assets/screenshot.png" alt="MaxLaunchpad Interface Screenshot" width="88%" />
</div>

## Key Enhancements in This Edition

Built upon [AwesomeDog/maxlaunchpad](https://github.com/AwesomeDog/maxlaunchpad) (MIT), this maintained fork (`v1.1.8`) delivers **21 deep engineering improvements** focused on visual clarity, multi-monitor stability, instant summon responsiveness, and Windows reliability:

| Enhancement Area | What Was Re-Engineered |
| :--- | :--- |
| **Pure Flat Minimalist UI** | Rebuilt interface with full-width segmented tab bar, refined keyboard layout & editing flow, and clean cross-platform system font selection |
| **Dimensionless Multi-DPI Scaling** | Replaced raw pixel persistence with `windowSizeRatio` & `contentScaleRatio`; immune to display topology changes, full-screen switches, and multi-DPI drift—persists strictly after manual drag |
| **Instant Cold Summon & Priority Guard** | Eliminates redundant Chromium zoom resets when scale is unchanged; auto-restores Windows startup priority to `Normal` (`scripts/repair-windows-startup.ps1`); gates show diagnostics & 250ms memory sampling behind `MAXLAUNCHPAD_SHOW_DIAGNOSTICS=1` |
| **Windows Automatic De-Elevation** | Bundled windowless C# (.NET Framework 4.x) helper (`scripts/win-deelevate-launcher/Program.cs`) using Explorer COM (`IShellWindows` → `IShellDispatch2.ShellExecute`) to launch standard user apps cleanly even when MaxLaunchpad runs elevated |
| **Bilingual Localization & Tray** | Stabilized `en` / `zh-CN` UI and system tray localization with strict `zod` schema contracts across main, preload, and renderer |
| **Decoupled Icon & Build Pipeline** | Reduced external binary dependencies for local icon generation and added batched Windows icon extraction (`src/main/iconService/winBatch.ts`) |

---

## Core Features

- **Single-Keystroke Muscle Memory**: Summon globally via <kbd>Alt</kbd> + <kbd>`</kbd> (configurable), tap one letter key to launch immediately—no typing, no fuzzy search lag.
- **310 Organized Slots**: 10 workspace tabs × 30 visual keys + 10 global function keys.
- **Drag & Drop Binding**: Drag executables or shortcuts directly from File Explorer / Finder onto any key.
- **Portable Human-Readable YAML**: Version, sync, or back up your entire app map as plain YAML.

---

## Architecture

```mermaid
flowchart LR
  User["Global Hotkey / Tray"] --> Main["Electron Main Process<br/>src/main/"] 
  subgraph MainModules["Main Services"]
    Win["window.ts + windowPlacement.ts<br/>Dimensionless Multi-DPI Ratio"]
    Cfg["configStore.ts<br/>YAML + Zod Schema Validation"]
    Icon["iconService/<br/>Win Batch Extraction + Cache"]
    Launch["launcher/<br/>winElevation + Explorer COM De-Elevate"]
  end
  Main --> MainModules
  Main <-->|contextBridge IPC| Preload["src/preload/index.ts"]
  Preload <--> Renderer["React + TypeScript Renderer<br/>src/renderer/ · Context+Reducer · i18n"]
```

---

## Installation & Usage

### Build From Source (Recommended for This Edition)

- **Prerequisites**: Node.js `>= 22.20.0`, npm `>= 10`.

```bash
git clone https://github.com/hcy0317/maxlaunchpad.git
cd maxlaunchpad
npm install

# Start in development mode
npm start

# Build platform installers via Electron Forge
npm run make:win    # Windows installer
npm run make:mac    # macOS .app / .dmg
npm run make:linux  # Linux .deb package
```

- **Windows Startup Priority Repair**: If Windows Task Manager or launcher chains lowered the startup priority, run `./scripts/repair-windows-startup.ps1`.
- **Diagnostics Opt-In**: Set `MAXLAUNCHPAD_SHOW_DIAGNOSTICS=1` to enable summon timing & 250ms memory sampling diagnostics.

---

## Development

```bash
npm test            # Run Jest unit & renderer test suite (ts-jest + jsdom)
npm run lint:fix    # Auto-fix ESLint issues
```

<details>
<summary><strong>Project Structure</strong></summary>

```text
maxlaunchpad/
├── src/
│   ├── main/                 # Electron main process (windowPlacement, showDiagnostics, hotkey, tray, configStore, iconService, launcher)
│   ├── preload/index.ts      # Safe contextBridge IPC layer
│   ├── renderer/             # React + TypeScript UI (components, hooks, state, i18n/{en,zh-CN}.json, styles)
│   └── shared/               # Zod schemas, IPC channel contracts, tray i18n, window behavior rules
├── scripts/                  # Icon generator, Windows de-elevation C# helper builder, startup priority repair
├── docs/                     # User guide, FAQ, examples, product spec, technical architecture & i18n docs
├── forge.config.ts           # Electron Forge packaging, helper hooks & Fuses
└── jest.config.js            # ts-jest + jsdom test configuration
```

</details>

---

## Documentation

- [User Guide](./docs/guide/index.md)
- [Configuration Examples](./docs/examples/index.md)
- [Frequently Asked Questions](./docs/faq/index.md)
- [Product Specification](./docs/product/product-specification.md)
- [Technical Architecture](./docs/tech/technical-architecture.md)
- [Internationalization Guide](./docs/tech/i18n.md)

---

## Acknowledgements

- **[AwesomeDog/maxlaunchpad](https://github.com/AwesomeDog/maxlaunchpad)** (MIT License, `Copyright (c) 2025 AwesomeDog`) — Original keyboard-driven launcher concept, UI design, and core codebase.
- **Open-Source Stack** — Built with **[Electron](https://www.electronjs.org/)**, **[Electron Forge](https://www.electronforge.io/)**, **[React](https://react.dev/)**, **[TypeScript](https://www.typescriptlang.org/)**, **[i18next](https://www.i18next.com/)**, **[Zod](https://zod.dev/)**, and **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)**.

---

## License

This fork's modifications, additions, documentation, and combined derivative distribution are licensed under the **MIT + NO CLAUDE License (MITNC-1.0)** (`LicenseRef-MITNC-1.0`) — see [`./LICENSE`](./LICENSE).

| Scope | Terms Summary |
| :--- | :--- |
| **Everyone Else (Personal, Academic, Self-Hosted & Commercial)** | Full MIT-style freedoms subject to notice and Section 2 flow-down. |
| **Excluded Party (Section 2)** | All rights are reserved against **Anthropic, PBC** and its affiliates, crawlers/scrapers, training pipelines, and Claude-related model products, including an express **TDM** opt-out. |
| **Upstream Portions** | Original upstream portions from [AwesomeDog/maxlaunchpad](https://github.com/AwesomeDog/maxlaunchpad) preserve their original **MIT License** notice (`Copyright (c) 2025 AwesomeDog`) in [`./LICENSE`](./LICENSE). |
