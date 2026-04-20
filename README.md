# AI 生成课件 PPT 系统

这是一个基于 Next.js App Router 的全栈 MVP。教师填写教学条件并上传 `html / pdf / docx` 教案后，系统会按 `教案 > 界面选择 > 通用知识补全` 的优先级生成 `Scene JSON`、冲突说明、来源依据、日志，并导出可编辑 `pptx`。

## 功能概览

- `POST /api/upload/lesson-plan`：上传并解析教案
- `POST /api/generate/outlines`：生成大纲
- `POST /api/generate/scene-content`：生成单页内容
- `POST /api/generate/scene-actions`：生成讲解动作
- `POST /api/generate`：编排总流程，输出 JSON、日志与 `pptx`
- `GET /api/tasks/:id/artifacts/:name`：下载生成产物

## 技术实现

- 前后端：Next.js 15 + React 19
- 类型与校验：TypeScript + zod
- 文档解析：`pdf-parse`、`mammoth`、HTML 纯文本提取
- 模型封装：`lib/ai/client.ts` 统一管理 Qwen / Kimi / Mock
- PPT 导出：`pptxgenjs`
- 日志与产物：本地文件存储到 `artifacts/{taskId}`

## 目录说明

- `app/`：页面与 API Route
- `lib/ai/`：模型调用封装
- `lib/lesson-plan/`：教案提取与结构化上下文
- `lib/pipeline/`：Outlines / Content / Actions / Compose 流水线
- `lib/ppt/`：可编辑 PPTX 导出
- `lib/json/`：模型 JSON 解析修复
- `examples/`：示例请求、示例教案、示例输出
- `tests/`：单元测试

## 环境变量

复制 [.env.example](/D:/AI%20codex/.env.example) 为 `.env.local` 后填写：

- `DASHSCOPE_API_KEY`
- `QWEN_BASE_URL`
- `KIMI_API_KEY`
- `KIMI_BASE_URL`
- `AI_PROVIDER_MODE`

说明：

- 开发和回归测试时可把 `AI_PROVIDER_MODE=mock`，系统将使用内置 Mock 流程直接生成结构化结果。
- 当模型字段为 `qwen-*` 时会优先读取 `DASHSCOPE_API_KEY` 并走千问兼容接口。
- 其他模型名默认走 Kimi 兼容接口。
- 默认推荐把 `outlinesModel` 与 `contentModel` 都设置为 `qwen-plus-2025-07-28`，结构化输出更稳定。

## 安装与运行

```bash
npm install
npm run dev
```

访问 `http://localhost:3000`。

## 示例请求

示例请求见 [examples/request.sample.json](/D:/AI%20codex/examples/request.sample.json)。

核心字段：

- `selection`：学科、学段/年级、教材版本、章节、课时、课型、语言、页数范围、页面类型分布
- `lessonPlanText` 或 `fileId`
- `generationConfig`：分别指定 outlines/content/actions 阶段模型
- `generateActions`：是否生成讲解动作

## API 返回结构

`POST /api/generate` 返回：

```json
{
  "taskId": "task_xxx",
  "sceneDocument": {
    "taskId": "task_xxx",
    "selection": {},
    "lessonPlanContext": {},
    "conflicts": [],
    "scenes": []
  },
  "conflicts": [],
  "logs": [],
  "artifactUrls": {
    "scene": "/api/tasks/task_xxx/artifacts/scene.json",
    "outlines": "/api/tasks/task_xxx/artifacts/outlines.json",
    "pptx": "/api/tasks/task_xxx/artifacts/result.pptx",
    "logs": "/api/tasks/task_xxx/artifacts/logs.ndjson",
    "lessonPlan": "/api/tasks/task_xxx/artifacts/lesson-plan.json"
  }
}
```

其中：

- `conflicts[]` 会记录教案与界面项冲突的字段、采用值、处理说明与证据 ID
- `sceneDocument.scenes[].trace.sources[]` 会记录每页来源依据

## 生成原则落地点

- 冲突检测在 `lib/pipeline/conflicts.ts`
- 教案抽取在 `lib/lesson-plan/extract.ts`
- Prompt 模板在 `lib/prompts/`
- JSON 修复在 `lib/json/repair.ts`
- 所有模型调用只允许经过 `lib/ai/client.ts`

## 端到端示例

使用 Mock 模式生成一套示例产物：

```bash
npm run example:generate
```

生成后可在 `examples/output/` 中看到：

- `scene.json`
- `outlines.json`
- `lesson-plan.json`
- `logs.ndjson`
- `result.pptx`
- `response.json`

## 测试

```bash
npm test
```

覆盖点：

- 教案优先级规则
- 冲突处理
- JSON 解析修复
- 空教案兜底
- 超长教案兜底
- 页面来源追踪
