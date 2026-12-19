# 典型场景配方（本地离线版）

以下命令均以 `python scripts/chemy_local.py` 为例（在技能目录下运行；在任意目录可用完整路径）。若当前会话已连接本地 MCP，把子命令换成同名工具即可（参数同名，驼峰命名如 `includeAnswers`）。

## 1. 按来源 → 卷名浏览整套题库

```powershell
# 查看全部来源概览（51 个来源、635 份试卷）
python scripts/chemy_local.py status
python scripts/chemy_local.py catalog --source icho

# 读取某套原卷（如 IChO 第57届理论试题、COBP 第58届、国初第38届）
python scripts/chemy_local.py read-paper --source icho --edition 57 --paper 57
python scripts/chemy_local.py read-paper --source cobp --edition 58 --paper 58 --include-bodies
python scripts/chemy_local.py read-paper --source guochu --edition 38 --paper 38
```

`catalog` 返回的每个 `paperKey` 可直接作为 `--paper`（例如 `cobp:58-58`）。`read-paper` 的 `--include-bodies` 会包含题干正文（Markdown）。

## 2. 按知识点组一套练习卷（含讲义）

```powershell
# 1) 解析知识点并确认题量
python scripts/chemy_local.py resolve "羟醛缩合"
# 2) 选题（seed 可复现）
python scripts/chemy_local.py select --concept "羟醛缩合" --count 5 --seed 42
# 3) 组卷（题目 ID 来自上一步 data.questionIds；知识点讲义放卷首，不剧透）
python scripts/chemy_local.py compose chemy39-1-1 chemy39-2-3 chemy39-5-4 --title "羟醛缩合专题训练" --lecture "@lecture.txt" --out paper.json
# 4) 导出 Markdown + JSON
python scripts/chemy_local.py export --manifest paper.json --out-dir "D:\Chemy-MCP-Output\aldol"
```

## 3. 分专题蓝图组卷（跨槽位自动去重）

```powershell
python scripts/chemy_local.py select --blueprint examples/blueprint-example.json --seed 42
```

蓝图文件是槽位数组，每项支持 `label`、`concept/concepts/conceptId/conceptIds`、`topic/topics`、`query`、`count`、`filters`、`minPoints/maxPoints` 等。示例见 `examples/blueprint-example.json`。若某槽位候选题不足，`slotResults[].shortfall` 与 `notices` 会如实说明（不重复凑题）。

## 4. 检索 + 防剧透读题 + 视觉读图

```powershell
# 关键词（多词 AND，化学式兼容）
python scripts/chemy_local.py search --query "硫酸铜 钠块" --limit 5
# 知识点 + 来源筛选
python scripts/chemy_local.py search --concept "电化学" --source chemy --limit 10
# 含答案检索（需要核对答案时）
python scripts/chemy_local.py search --query "王水" --include-answers --limit 5

# 防剧透读题（view=question）
python scripts/chemy_local.py read chemy39-1-1 有机化学:1 --view question --format markdown

# 题目含结构图/曲线时：读取返回的 data.questions[].images[].absPath（本机 assets/ 图片）交给视觉查看
python scripts/chemy_local.py read cobp-58-1 --view full --format markdown
```

- `view=question` 不会输出 `answer`，并且 `knowledge.links[].evidence` 中 `kind=answer` 的证据会被过滤。
- 需要答案时才使用 `view=full` 或 `view=answer`；答案册中的关联说明（annotation）与原始答案明确分开。

## 5. 当前卷换题

```powershell
# 为第 2 题找更难的替代题（自动排除当前卷全部题目）
python scripts/chemy_local.py replace --current chemy39-1-1,chemy39-2-3,chemy39-5-4 --target 2 --direction harder --limit 5
# 或指定题目 ID 与相近难度
python scripts/chemy_local.py replace --current chemy39-1-1,chemy39-2-3 --target chemy39-2-3 --direction similar
```

返回的 `inferredScope` 说明自动推断的查询范围（目标题知识点 → 回退到目标题专题）；可用 `concepts` / `topics` / `query` / `filters` 显式覆盖。

## 6. 通用 `call` 与直接 JSON-RPC

```powershell
python scripts/chemy_local.py call chemy_list_concepts --args '{"query":"醛","limit":10}'
python scripts/chemy_local.py call chemy_select --args '{"topics":["晶体化学"],"count":3,"seed":7,"balanceTopics":true}'
python scripts/chemy_local.py mcp-config       # 打印接入本地 MCP 的客户端配置
python scripts/chemy_local.py list-tools       # 列出 13 个工具
```

## 7. 数据与限制

- 数据与 Chemy 离线桌面版共用：已安装版 `%LOCALAPPDATA%\Programs\ChemyLibrary\resources\dist`；便携版 `03-本地Windows离线发行版\resources\dist`；离线源码版 `02-离线本地版源码\dist`。
- 本地 MCP 导出 JSON / Markdown；**PDF / Word 请在 Chemy 桌面端「下载题目 PDF / 导出 Word」中完成**。
- 没有 `edit_paper`、`generate_answer_sheet` 工具；需要增量改卷时重新 `select` / `replace` 后再次 `compose`。
- 所有检索范围与警告（`warnings`、`notices`、`shortfallNotice`、`coverage`）必须如实转述给用户。
