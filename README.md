# Chemy 化学竞赛题库 · 桌面版（离线本地版）核心代码

本仓库是 **Chemy 化学竞赛题库桌面离线版** 的核心代码公开发布，**不包含任何题库数据**（题目 JSON、题目图片、原卷 PDF、原始试卷等均不在本仓库中）。在线体验与完整题库发行：`https://chem.zzq4490.cc.cd`。

维护者：**ZZQ4490**（QQ 1514779070 / zzq4490@gmail.com）

## 一、这是什么

- **离线本地桌面版**：Electron 主进程在本机回环地址（127.0.0.1）托管离线前端；**没有用户系统、没有社区功能、无需联网 / API Key**。
- **本地独立 MCP**：零依赖 Node.js stdio MCP 服务器（13 个工具），与桌面主程序**共用同一份 `dist/` 题库数据**，且**不需要启动主程序**即可由 MCP 客户端直接拉起。
- **离线前端壳**：已移除 Firebase 登录/注册、社区组卷、在线 MCP / Skill 引导的静态页面与导出逻辑；查询、按「来源 → 卷名」目录浏览、搜索、本地索引 AI 组卷、PDF / Word 导出与打印均在本地完成。
- **离线 Skill**：`skill/chemy-library-engine/`（SKILL.md + 工具参考 + 零依赖 `chemy_local.py` 命令行助手）。

## 二、目录结构

```
desktop-electron/            Electron 主进程（main.js、package.json、config.json、图标）——已适配离线数据目录
local-mcp/                   本地独立 MCP：chemy-local-mcp.mjs、start-mcp.cmd、mcp-config.example.json
shell/                       离线前端壳：index.html、app.js、interface.css、styles.css、guide.css、
                             ext-pdf-render.js、pdf-worker.js、word-export.js、vendor/（pdf-lib、docx）、UI 水印与标志
skill/chemy-library-engine/  本地离线版 Skill（SKILL.md、references/、examples/、scripts/chemy_local.py）
tools/make_offline_dist.py   由社区在线版 dist 生成离线壳的转换脚本
NOTICE.md                    开源声明、原项目署名与联系方式（法律声明）
```

## 三、如何运行（需自备题库数据）

题库数据不在本仓库中。运行前请准备完整的题库数据目录 `dist/`，至少包含：
`questions.json`、`presentation.json`、`numbering.json`、`banks.json`、`uids.json`、`search-text.json`、`knowledge-index.json`、`papers.json`、`paper1-notes.json`、`assets/`（题目图片）、`downloads/`（原卷 PDF）；可选 `export-index/`。

1. 在仓库根目录新建 `dist/`，把 `shell/` 中的所有文件复制进去，再把上述题库数据放入同一个 `dist/`（`assets/` 与 UI 水印/标志文件可合并到同一 `assets/` 目录）。
2. 开发 / 本地运行：
   ```powershell
   cd desktop-electron
   npm install
   npm start            # 自动定位 ../dist；也可用 --dist-dir 指定
   npm run smoke        # 可选：无窗口冒烟自检
   ```
3. 本地独立 MCP（可不启动 Electron）：
   ```powershell
   local-mcp\start-mcp.cmd
   # 或：node local-mcp\chemy-local-mcp.mjs --root <含 dist 的目录>
   ```
   MCP 客户端配置示例见 `local-mcp/mcp-config.example.json`：
   ```json
   {"mcpServers":{"chemy-local":{"command":"cmd","args":["/c","D:\\path\\to\\Chemy-Desktop\\local-mcp\\start-mcp.cmd"]}}}
   ```
   数据目录解析顺序：`--root` / `--data` → 环境变量 `CHEMY_ROOT` / `CHEMY_DATA_DIR` → 脚本上级目录的 `dist/`。
   无 Node.js 的客户端可参考 Windows 便携版做法：使用 Electron 可执行文件自带的 Node 运行时（`ELECTRON_RUN_AS_NODE=1`）直接运行 `chemy-local-mcp.mjs`。

### 打包 Windows 绿色便携版

1. 组装：Electron 运行时 + `resources/app/`（`desktop-electron/main.js`、精简 `package.json`、`build/icon.ico`、`chemy-local-mcp.mjs`，或打包为 `resources/app.asar`）+ `resources/dist/`（离线壳 + 完整数据）+ `resources/config.json`（`{"distDir":"dist"}`）。
2. 在应用根目录放置 `chemy-mcp.cmd`：设置 `ELECTRON_RUN_AS_NODE=1` 与 `CHEMY_DATA_DIR=%~dp0resources\dist`，用应用自带运行时运行 `resources\app\chemy-local-mcp.mjs`。目标机器无需安装 Node.js / Python。

## 四、本地 MCP 工具（13 个）

`chemy_status`、`chemy_list_catalog`、`chemy_resolve_concept`、`chemy_list_concepts`、`chemy_search`、`chemy_read_questions`、`chemy_read_paper`、`chemy_candidates`、`chemy_select`、`chemy_replace`、`chemy_validate_selection`、`chemy_compose_paper`、`chemy_export_paper`。

只读题库、不编造或改写原题与答案；本地 MCP 导出 JSON / Markdown，PDF / Word 由桌面端前端生成。参数与返回字段见 `skill/chemy-library-engine/references/tools-api.md`。

## 五、版权许可、开源声明与鸣谢

完整声明见 [NOTICE.md](./NOTICE.md)，代码许可见 [LICENSE](./LICENSE)。要点：

- **代码许可（MIT License）**：本项目代码（网站前端、桌面离线版核心代码、离线版源码与相关脚本、工具）采用 **MIT 许可证**开源，任何人可在遵守 MIT 许可证（保留版权声明与许可声明）的前提下自由使用、复制、修改、合并、发布、分发、再许可及销售本项目代码副本。原项目未标注开源许可证，本项目在保留原项目作者署名与原项目地址的前提下按 MIT 协议开源发布。
- **原项目作者与原项目地址**：本项目前端架构与初版代码来自开源项目：https://github.com/BruceJLLpku/Chemy- 。我们在此明确引用原项目作者与原项目地址，并保留对原作者的完整署名与致谢。
- **本项目已开源**：原项目未标注开源许可证，且我们暂未联系上原作者；在此情况下，本项目在保留原项目作者署名与原项目地址的前提下，按开源方式发布。本项目成果以 **MCP 开源发行版、社区版、离线版源码与完整题库** 等形式提供；桌面版核心代码（不含题库）即本仓库：https://github.com/ZZQ4490/Chemy-Desktop 。
- **内容与代码许可区分**：MIT 许可证仅适用于本项目代码；题库中的试题、配图、原卷 PDF、参考答案及题库整理数据不属于 MIT 许可范围，其著作权归各原始权利人所有，仅供化学竞赛学习、备赛训练与学术交流，严禁任何形式的商业售卖或付费打包分发。如原作者或权利人提出异议，请通过下方方式联系，核实后及时更正、调整或下架。
- **开源版本下载（123 云盘）**：
  - [01-社区仓库版源码.zip](https://1829371889.share.123pan.cn/123pan/1miZjv-QQrK)
  - [02-离线本地版源码.zip](https://1829371889.share.123pan.cn/123pan/1miZjv-kQrK)
  - [03-本地Windows离线发行版.zip](https://1829371889.share.123pan.cn/123pan/1miZjv-9QLu)
  - [04-纯离线题库.zip](https://1829371889.share.123pan.cn/123pan/1miZjv-PJ2K)
- **联系与提供新题**：欢迎反馈问题或为本项目提供新题、试卷与校对支持：QQ **1514779070** 或邮箱 **zzq4490@gmail.com**。
