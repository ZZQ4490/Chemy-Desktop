# 本地离线 MCP 工具参考（13 个）

所有工具返回统一 JSON 信封：`{"ok": true, "tool": "<name>", "version": "1.0.0", "data": {...}, "warnings": [...]}`；失败时 `{"ok": false, "tool": "<name>", "version": "1.0.0", "error": {"code": "...", "message": "..."}}`。
数据来源：本地离线题库 `dist/`（与 Chemy 离线桌面版共用）；全程只读，不联网。

## 目录与状态

### `chemy_status`
- 参数：`source?`（来源 ID 或名称，如 `chemy`、`icho`、`cobp`）
- 返回：`totalQuestions`、`totalPapers`、`sources[]`（id/name/group/questionCount/paperCount/analyzedCount）、`topics[]`、`coverage{analyzed,total,complete,unanalyzedBySource}`、`conceptCount`、`numberingVersion`、`root`、`distDir`。

### `chemy_list_catalog`
- 参数：`source?`、`topic?`、`includePapers?`（默认：给定 source 时为 true）
- 返回：`filters`、`totalQuestions`、`totalPapers`、`sources[]{id,name,group,questionCount,paperCount,papers?[]}`；`papers[]` 含 `paperKey`（如 `cobp:58-58`、`1`）、`label`（卷名，如 `第58届 · 四队第七次联考`）、`shortLabel`、`questionCount`、`topics[]`、`questionIds[]`。
- 按「来源 → 卷名」两级浏览；未给 `source` 时仅返回各来源概览（除非 `includePapers:true`）。

## 知识点

### `chemy_resolve_concept`
- 参数：`query`（必填）、`filters?{source,topic,edition,paper}`
- 返回：`kind` = `exact` | `ambiguous` | `suggestions` | `unknown`，`concepts[]{id,name,aliases,questionCount}`（`questionCount` 在当前筛选范围内统计）。

### `chemy_list_concepts`
- 参数：`query?`、`filters?`、`limit?`(1–500，默认 50)、`offset?`
- 返回：`total`、`limit`、`offset`、`hasMore`、`concepts[]{id,name,aliases,questionCount}`（只列出当前范围内题数 > 0 的知识点）。

## 检索

### `chemy_search`
- 参数：
  - `query?`（空格多词 AND；含 8 位 UID 精确匹配；`includeAnswers:true` 才搜答案）
  - `concept?`（名称/别名，先解析；非 exact 返回空结果 + `conceptResolution` + `warnings`）、`conceptId?`
  - 筛选：`source?`、`topic?`、`edition?`（数字、`0`/`league`）、`paper?`（paperKey）、`minPoints?`、`maxPoints?`、`hasImages?`、`analyzedOnly?`、`topicNumbers?`（如 `"12,15-18"` 或整数数组）、`excludeIds?`
  - 知识点强度：`minStrength?`(1–3，默认 1)、`minConfidence?`(默认 0.8)
  - `sort?` = `relevance`(默认) | `strength` | `topic_number` | `edition_desc` | `points_desc` | `points_asc`；`limit?`(1–100，默认 20)、`offset?`
- 返回：`total`、`limit`、`offset`、`hasMore`、`filters`、`conceptResolution?`、`warnings[]`、`hits[]`（题目卡片：`id/uid/bank/publisher/topic/topicSlug/topicNumber/edition/editionLabel/paper/paperKey/paperLabel/originalNumber/source/title/points/percent/scoreText/hasImages/imageCount/analyzed/concepts[]/snippet/matchLocations/strength/matchedLinks?`）。

## 读题

### `chemy_read_questions`
- 参数：`refs`（字符串或数组，1–50 个；支持题目 ID `chemy39-1-1`、8 位 UID、`有机化学:12` / `organic:12`、`39-1-1`、`huayingshe:40-1-1`、`league-1-1`）
- `view?` = `question`(默认) | `answer` | `full` | `summary`（`question` 屏蔽答案与答案证据，防剧透）
- `format?` = `markdown`(默认) | `text` | `html`；`numbering?` = `topic`(默认) | `original`
- `includeImages?`(默认 true)、`includeKnowledge?`(默认 true)
- 返回：`count`、`questions[]`（含元信息、`body?`、`answer?`、`images{body[],answer[],totalCount,svgCount}`（每张图 `src/absPath/ext/alt` 指向本地文件）、`knowledge{analyzed,links[]}`、`excerpt?`）。

### `chemy_read_paper`
- 参数：`edition`（必填，数字或 `league`）、`paper`（必填，试卷号或 paperKey 如 `cobp:58-58`）、`source?`、`includeBodies?`、`format?`、`numbering?`(默认 `original`)
- 返回：`bank/publisher/edition/editionLabel/paper/paperKey/label/shortLabel/questionCount/totalPoints/hasUnscoredQuestions/topicDistribution/questions[]`（`includeBodies:true` 时含题干正文）。

## 候选池与选题

### `chemy_candidates`
- 参数：`concepts?[]`、`conceptIds?[]`、`topics?[]`、`query?`、`filters?{source,topic,edition,paper}`、`minStrength?`、`minConfidence?`、`minPoints?`、`maxPoints?`、`excludeIds?[]`、`limit?`(1–500，默认 100)
- 返回：`total`、`hasMore`、`conceptResolutions[]`、`warnings[]`、`candidates[]`（含 `strength`、`subquestionCount`、`imageCount`、`excerpt`、`knowledge[]`、`matchedLinks[]`）。

### `chemy_select`
- 参数：`count?`(1–50，默认 5)、`concepts?[]`/`conceptIds?[]`/`topics?[]`/`query?`/`filters?`、`blueprint?[]`（槽位：`{label?,concept?/concepts?/conceptId?/conceptIds?,topic?/topics?,query?,count?,filters?,minStrength?,minConfidence?,minPoints?,maxPoints?}`）、`minStrength?`、`minConfidence?`、`minPoints?`、`maxPoints?`、`targetPoints?`、`balanceTopics?`、`balanceEditions?`、`excludeIds?[]`、`seed?`
- 返回：`requestedCount`、`selectedCount`、`shortfall`、`poolSize`、`warnings[]`、`notices[]`、`totalPoints`、`topicDistribution`、`editionDistribution`、`publisherDistribution`、`questionIds[]`、`items[]`、`slotResults?[]`。不重复、不凑题；同 seed 结果可复现。

### `chemy_replace`
- 参数：`currentIds`（必填，1–50 个不重复题目 ID）、`target`（必填，1 起的题号或题目 ID）、`concepts?[]`/`conceptIds?[]`/`topics?[]`/`query?`/`filters?`、`direction?` = `harder` | `easier` | `similar`、`excludeIds?[]`、`limit?`(1–30，默认 5)
- 返回：`targetQuestion`、`inferredScope{mode,conceptIds?/topics?}`、`totalAvailable`、`candidates[]`、`warnings[]`、`shortfallNotice?`。候选自动排除 `currentIds` 全部题目；未指定范围时按目标题的知识点/专题推断。

### `chemy_validate_selection`
- 参数：`questionIds`（题目 ID/引用数组）
- 返回：`valid`、`errors[]`、`questionIds[]`、`count`、`totalPoints`、`topics`、`publisherDistribution`。

## 组卷与导出

### `chemy_compose_paper`
- 参数：`questionIds`（必填，引用数组）、`title?`、`subtitle?`、`preface?`、`lecture?`（知识点讲义文本）、`lectureTitle?`、`ordering?` = `keep`(默认) | `topic_number` | `points_asc` | `points_desc` | `edition_desc`、`paperId?`
- 返回：`schemaVersion:"chemy-paper-v1"`、`paperId`（`#` + 8 位数字）、`numberingVersion`、`createdAt`、`title`、`subtitle`、`preface`、`lecture`、`lectureBlocks`、`summary{questionCount,totalPoints,unscoredCount,topicDistribution,editionDistribution,publisherDistribution,conceptCoverage}`、`items[]`（`position/id/uid/bank/publisher/topic/topicSlug/topicNumber/edition/editionLabel/paper/paperKey/paperLabel/originalNumber/source/title/points/percent/scoreText/knowledgeLinks/annotation`）。

### `chemy_export_paper`
- 参数：`manifest?`（`chemy-paper-v1` 清单）或 `questionIds?[]` + `title?`/`subtitle?`；`formats?[]`（默认 `["json","markdown"]`；请求中含 `pdf`/`docx` 时会自动提示并仍导出 JSON/Markdown）；`outputDir?`（默认 `%USERPROFILE%\Chemy-MCP-Output` 或 `CHEMY_MCP_OUTPUT_DIR`）；`basename?`
- 返回：`paperId`、`title`、`questionCount`、`outputDir`、`files[]{format,kind,path}`、`note`。
- 写出：`paper.json`（清单）、`questions-<id>.md`（题目册）、`answers-<id>.md`（答案册，含关联说明）。**PDF / Word 请在 Chemy 桌面端导出窗口生成。**
