---
name: chemy-library-engine
description: >-
  Use this skill whenever the user asks to search, read, inspect diagrams of,
  select, replace, validate, assemble, or export Chemistry Olympiad questions and
  exam papers from the local Chemy question bank (Chemy / 化英社 / IChO / 国初 /
  国决 / COBP 等 51 个来源). This is the local offline edition: powered by a local
  standalone MCP server that shares data with the Chemy desktop app, works without
  internet/API key, and can be launched without starting the desktop app.
---

# Chemy 化学竞赛题库 · 本地离线版 Skill

本 Skill 面向**本地离线题库**（无用户系统、无社区、无在线 MCP、无需联网/API Key）。题库数据与 Chemy 离线桌面版共用同一份 `dist/`（当前规模以 `status` 实时输出为准：6611 道完整大题、635 份试卷、51 个来源题库、9 大专题、1227 个规范知识点）。

## 两种等价调用方式（优先方式 A）

### A · 本地独立 MCP 工具（推荐，若当前会话已连接本地 MCP）

本地独立 MCP 为 stdio JSON-RPC 2.0 服务，数据与 Electron 主程序互通，但**不需要启动主程序**。若会话工具列表中存在以下任一工具（名称前缀可能是 `mcp__chemy__` 或 `mcp__chemy-local__`），直接调用：

`chemy_status`、`chemy_list_catalog`、`chemy_resolve_concept`、`chemy_list_concepts`、`chemy_search`、`chemy_read_questions`、`chemy_read_paper`、`chemy_candidates`、`chemy_select`、`chemy_replace`、`chemy_validate_selection`、`chemy_compose_paper`、`chemy_export_paper`。

如果客户端尚未接入，在 MCP 客户端配置中加入（路径为本机离线版实际安装位置）：

```json
{
  "mcpServers": {
    "chemy-local": {
      "command": "cmd",
      "args": ["/c", "C:\\Users\\Lenovo\\AppData\\Local\\Programs\\ChemyLibrary\\chemy-mcp.cmd"]
    }
  }
}
```

### B · 技能内置脚本 `scripts/chemy_local.py`（零第三方依赖）

无需 MCP 客户端也能使用：脚本会按顺序查找本地 MCP 启动器（`--cmd` → 环境变量 `CHEMY_MCP_CMD` → 便携版/源码目录 → 已安装桌面版 `%LOCALAPPDATA%\Programs\ChemyLibrary\chemy-mcp.cmd`），自动完成 `initialize` + `tools/call`，输出统一 JSON 信封：

```powershell
python scripts/chemy_local.py status
python scripts/chemy_local.py --help
```

可用子命令：`status` `catalog` `resolve` `concepts` `search` `read` `read-paper` `candidates` `select` `replace` `validate` `compose` `export` `call` `mcp-config` `list-tools`。所有工具都只读题库；不修改、不编造、不改写任何原题、原图与参考答案。

## 必须遵守的题库铁律

1. **只读题库，严禁改写源数据**：不修改题库目录中的 `questions.json`、`presentation.json`、`numbering.json`、`banks.json`、`assets/`、`downloads/` 等文件。生成物（Manifest、Markdown、导出文件）写入本机输出目录（默认 `%USERPROFILE%\Chemy-MCP-Output`，可用 `--out-dir` / `CHEMY_MCP_OUTPUT_DIR` 覆盖）。
2. **零编题、零篡改、不编造答案**：入卷题目、题干、原图与参考答案 100% 来自题库；AI 写的知识点讲义只放题目册卷首且不得包含答案或考点剧透，考点关联说明（`annotation` / `knowledgeLinks`）只出现在答案册。
3. **诚实汇报检索范围**：调用知识点检索前先看 `chemy_status` 的 `coverage` / `warnings`；按知识点筛选只覆盖已索引题目，关键词检索才覆盖全库。不得把局部/带条件的检索宣称为全库完备结果。遇到 `ambiguous` / `suggestions` 先确认规范知识点再检索，不静默替换。
4. **防剧透**：只做题/出题目卷时使用 `view=question`（或 `summary`），不要读取或展示答案；只有需要答案册时才用 `view=answer` 或 `view=full`。
5. **来源与卷名分类**：严格按「来源 → 卷名」两级组织（`chemy_list_catalog`）；`edition=0` 表示 Chemy 联赛，展示写作「第N届综合模拟联赛」，绝不能出现「第0届」。51 个来源包括综合模拟题库（`chemy`）、化英社（`huayingshe`）、国初（`guochu`）、国决（`guojue`）、IChO（`icho`）、IChO（实验）（`icho-exp`）、清北营（`qingbeiying`）、XeChem（`xechem`）及 COBP、Apr2 等社区题库。
6. **不重复、不凑题**：`chemy_select` / `chemy_replace` 自动去重；候选不足时按实际可用题量返回并在 `notices` / `warnings` / `shortfallNotice` 中说明，绝不重复凑题。
7. **多模态读图**：题干/答案中的有机结构式、电化学曲线、晶体图等只存在于本地图片（`images[].absPath` 指向本机 `assets/` 真实文件）。需要判断结构或图像细节时，直接用文件读取工具打开 `absPath`。
8. **导出边界**：本地 MCP 导出 JSON / Markdown（`chemy_export_paper`）；**PDF / Word 请在 Chemy 桌面端导出窗口**用同一批题目生成（本 Skill 不提供 `edit_paper` / 答题卡工具）。

## 标准五步工作流

### 1. 探测规模与解析知识点（Discover）

```powershell
python scripts/chemy_local.py status
python scripts/chemy_local.py catalog --source icho
python scripts/chemy_local.py resolve "羟醛缩合"
python scripts/chemy_local.py concepts --topic 有机化学 --limit 30
```

- `resolve` 的 `kind` 为 `exact` / `ambiguous` / `suggestions` / `unknown`；只有 `exact` 才能拿到 `concepts[0].id`（`questionCount > 0` 才适合选题）。

### 2. 搜索与候选池（Search & Pool）

```powershell
# 关键词（空格多词 AND；默认搜标题+题干，--include-answers 才搜答案）
python scripts/chemy_local.py search --query "CuSO4 钠块" --limit 10
python scripts/chemy_local.py search --concept "羟醛缩合" --source chemy --limit 10
python scripts/chemy_local.py search --query "电化学" --edition 39 --has-images --limit 10

# 多知识点/多专题候选池
python scripts/chemy_local.py candidates --concept "羟醛缩合" --concept "Michael 加成" --limit 50
```

### 3. 精准读题与视觉读图（Read）

```powershell
# 防剧透读题
python scripts/chemy_local.py read chemy39-1-1 有机化学:1 --view question --format markdown

# 需要答案时再读
python scripts/chemy_local.py read chemy39-1-3 --view full --format markdown

# 按来源+卷读整套原卷（如 COBP 第58届四队第七次联考）
python scripts/chemy_local.py catalog --source cobp
python scripts/chemy_local.py read-paper --source cobp --edition 58 --paper 58

# 通用调用：任意本地 MCP 工具 + JSON 参数
python scripts/chemy_local.py call chemy_search --args '{"query":"硫酸铜 钠块","limit":5}'
```

### 4. 选题、换题与校验（Select / Replace / Validate）

```powershell
# 按知识点/专题选题（不重复、seed 可复现；可加目标总分与均衡）
python scripts/chemy_local.py select --concept "羟醛缩合" --count 5 --seed 42
python scripts/chemy_local.py select --topic 晶体化学 --topic 电化学 --count 4 --seed 7 --balance-topics

# 分专题蓝图选题（跨槽位自动去重；示例见 examples/blueprint-example.json）
python scripts/chemy_local.py select --blueprint examples/blueprint-example.json --seed 42

# 为当前卷第 2 题推荐更难的替代原题（自动排除当前卷内全部题目）
python scripts/chemy_local.py replace --current chemy39-1-1,chemy39-2-3,chemy39-5-4 --target 2 --direction harder --limit 5

# 校验选题
python scripts/chemy_local.py validate chemy39-1-1 chemy39-2-3
```

### 5. 组卷与导出（Compose & Export）

```powershell
# 组装 chemy-paper-v1 试卷清单（自动生成 #8 位纯数字卷子 ID）
python scripts/chemy_local.py compose chemy39-1-1 chemy39-2-3 --title "有机合成专题训练" --lecture "@lecture.txt" --out paper.json

# 导出 Markdown（题目册 + 答案册）与 paper.json 到本机目录
python scripts/chemy_local.py export --manifest paper.json --out-dir "D:\Chemy-MCP-Output\organic-paper"
python scripts/chemy_local.py export chemy39-1-1 chemy39-2-3 --title "有机合成专题训练" --out-dir "D:\Chemy-MCP-Output\organic-paper"
```

## 错误与警告处理

- 客户端错误（启动器缺失、参数错误）：退出码非 0，输出 `{"ok": false, "error": {"code": "...", "message": "..."}}`。
- 工具业务错误：信封 `ok:false`，常见 code：`INVALID_ARGUMENT`、`QUESTION_NOT_FOUND`、`CONCEPT_NOT_FOUND`、`PAPER_NOT_FOUND`、`INVALID_SOURCE`、`INVALID_TOPIC`、`INVALID_EDITION`、`UNKNOWN_TOOL`；按 `error.message` 修正参数重试。
- 务必阅读并转述 `warnings` / `notices` / `shortfallNotice`（知识点未精确命中、候选题不足、未索引范围等）。

## 详细参考

- 13 个工具的参数、返回字段与限制：[references/tools-api.md](./references/tools-api.md)
- 典型场景配方（按来源浏览、专题卷、蓝图组卷、多轮换题、离线导出）：[references/exam-workflows.md](./references/exam-workflows.md)
- 蓝图示例：[examples/blueprint-example.json](./examples/blueprint-example.json)
- MCP 客户端配置示例：[references/mcp-config.example.json](./references/mcp-config.example.json)
