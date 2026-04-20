import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildModelMessages, resolveProviderConfig } from "../lib/ai/client";
import { classifyModelFailure, formatModelFailureMessage } from "../lib/ai/failure";
import { getModelProfile, getModelWarnings } from "../lib/ai/models";
import { AppError, errorCodes } from "../lib/errors";
import { parseAndRepairJson } from "../lib/json/repair";
import { extractLessonPlanContext } from "../lib/lesson-plan/extract";
import { TaskLogger } from "../lib/logger";
import { buildRichTextSvgDataUri, containsInlineMath, splitInlineMath } from "../lib/ppt/math";
import { pruneMissingOverrideParts } from "../lib/ppt/package";
import { applyPriorityPolicy, detectConflicts } from "../lib/pipeline/conflicts";
import { composeSceneDocument } from "../lib/pipeline/compose";
import { buildConceptFallbackDescription, shouldSearchForRealPhoto } from "../lib/pipeline/images";
import { applyFixedTemplateLayout } from "../lib/pipeline/layout";
import { generateOutlines } from "../lib/pipeline/outlines";
import {
  buildDeterministicOutlines,
  buildFallbackContentBlocks,
  outlineQualityIssues,
  sanitizeContentBlocksWithReport,
  sceneSemanticIssues,
} from "../lib/pipeline/teaching";
import { normalizeSceneDocumentForTeaching } from "../lib/pipeline/quality";
import {
  generateRequestSchema,
  sceneContentSchema,
  type LessonPlanContext,
  type SceneContent,
  type SceneOutline,
  type TeachingSelection,
} from "../lib/types";

async function run(name: string, execute: () => Promise<void> | void) {
  try {
    await execute();
    console.log(`PASS ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

function createSelection(overrides: Partial<TeachingSelection> = {}): TeachingSelection {
  return {
    subject: "化学",
    gradeStage: "高中一年级",
    textbookVersion: "人教版",
    chapter: "化学反应与热能",
    lessonHours: "第1课时",
    lessonType: "新授课",
    language: "zh-CN",
    pageRange: { min: 8, max: 12 },
    pageTypeDistribution: { lecture: 4, example: 2, practice: 2, summary: 1 },
    ...overrides,
  };
}

function createLessonPlanContext(overrides: Partial<LessonPlanContext> = {}): LessonPlanContext {
  return {
    sourceType: "text",
    lessonTitle: "化学反应与热能",
    rawText: "课题：化学反应与热能",
    normalizedText: "课题：化学反应与热能",
    summary: "课题：化学反应与热能",
    lessonFlowMode: "generic",
    subjectHints: ["化学"],
    teachingObjectives: ["认识放热反应和吸热反应", "会结合生活现象解释能量变化"],
    keyPoints: ["放热反应", "吸热反应", "宏观现象与微观解释"],
    difficultPoints: ["从微观和宏观两个角度理解能量变化"],
    teachingFlow: ["导入：展示自热米饭和冷敷袋", "新授：比较放热与吸热", "例题：分析生活情境", "练习：判断题", "总结：回顾知识结构"],
    teachingStages: ["导入", "新授", "例题", "练习", "总结"],
    stageSections: [],
    blackboardDesign: [],
    examplesAndExercises: ["例题：自热米饭加水后为什么会升温？", "练习：判断下列变化属于放热还是吸热"],
    classroomQuestions: ["为什么自热米饭能够持续放热？"],
    teacherTips: ["备课提示：先让学生观察现象再归纳结论"],
    evidenceChunks: [
      {
        id: "lp_001",
        heading: "课题",
        content: "课题：化学反应与热能",
        summary: "课题：化学反应与热能",
        keywords: ["化学", "热能"],
      },
      {
        id: "lp_002",
        heading: "导入",
        content: "导入：展示自热米饭和冷敷袋，引导学生思考为什么温度会变化。",
        summary: "展示自热米饭和冷敷袋，引导学生思考温度变化。",
        keywords: ["导入", "自热米饭", "冷敷袋"],
      },
      {
        id: "lp_003",
        heading: "例题",
        content: "例题：自热米饭加水后为什么会升温？",
        summary: "例题：自热米饭加水后为什么会升温？",
        keywords: ["例题", "自热米饭", "升温"],
      },
    ],
    ...overrides,
  };
}

function createSceneData(templateId: SceneContent["data"]["templateId"], layoutProfile: "default" | "referencePptLike" = "default") {
  return {
    templateId,
    layoutMode: "fixedTemplate" as const,
    layoutProfile,
    layoutWarnings: [],
  };
}

async function main() {
  await run("lesson-plan extraction keeps questions exercises and teacher tips separate", async () => {
    const context = await extractLessonPlanContext({
      lessonPlanText: `课题：化学反应与热能
教学目标：认识放热反应和吸热反应。导入：展示自热米饭和化学冷敷袋。问题：为什么自热米饭能够持续放热？
练习：判断下列变化属于放热还是吸热。备课提示：先让学生观察现象再归纳结论。`,
    });

    assert.equal(context.lessonTitle, "化学反应与热能");
    assert.ok(context.classroomQuestions.some((item) => item.includes("自热米饭")));
    assert.ok(context.examplesAndExercises.some((item) => item.includes("放热还是吸热")));
    assert.ok(context.teacherTips.some((item) => item.includes("观察现象")));
  });

  await run("lesson-plan extraction drops label-only paragraphs from student-facing lists", async () => {
    const context = await extractLessonPlanContext({
      lessonPlanText: `课题：分数的意义
教学目标：
1. 理解单位“1”的含义。
示例/习题：
例1：把一张纸平均分成4份，取其中1份，写作1/4。
练习：把6个苹果平均分给2个小朋友，每人得到几个？用分数如何表示？
一、导入：展示分蛋糕情境，引导学生思考“每人分得多少”。`,
    });

    assert.equal(context.teachingObjectives.includes("课题：分数的意义"), false);
    assert.equal(context.teachingObjectives.includes("教学目标："), false);
    assert.equal(context.examplesAndExercises.includes("示例/习题："), false);
    assert.equal(context.examplesAndExercises.some((item) => item.includes("把6个苹果平均分给2个小朋友")), true);
    assert.equal(context.teachingStages.some((item) => item.includes("把6个苹果平均分给2个小朋友")), false);
  });

  await run("lesson-plan extraction detects 6+1 stages and preserves stage sections", async () => {
    const context = await extractLessonPlanContext({
      lessonPlanText: `“6+1”课程“导”环节说明
导入：展示实验现象并提出问题。
“6+1”课程“思”环节说明
学习目标：认识不同价态含硫物质之间的转化关系。
重难点：理解含硫物质价态变化与转化条件。
基础感知：完成导学任务并标记疑惑。
“6+1”课程“议”环节说明
讨论内容：围绕转化路径进行小组讨论。
“6+1”课程“展”环节说明
展示任务：展示小组结论并说明依据。
“6+1”课程“评”环节说明
评价标准：从结论、依据、表达三个方面评价。
“6+1”课程“检”环节说明
当堂检测：完成检测题并核对答案。`,
    });

    assert.equal(context.lessonFlowMode, "6plus1");
    assert.deepEqual(
      context.stageSections.map((item) => item.stageKey),
      ["guide", "think", "discuss", "present", "evaluate", "check"],
    );
    assert.ok(context.stageSections.find((item) => item.stageKey === "think")?.subsections.some((item) => item.label.includes("学习目标")));
  });

  await run("6+1 extraction keeps repeated think content under explicit subsection labels", async () => {
    const context = await extractLessonPlanContext({
      lessonPlanText: `“6+1”课程“思”环节说明
阅读指引：阅读教材实验并勾画现象。
基础感知：说明试管外壁的温度变化。
本质初探：从断键与成键角度解释能量变化。
“6+1”课程“导”环节说明
导入：展示生活情境并提出问题。
“6+1”课程“议”环节说明
讨论内容：围绕能量变化路径展开讨论。
“6+1”课程“展”环节说明
展示任务：展示结论并说明依据。
“6+1”课程“评”环节说明
评价标准：从结论和依据两个角度评价。`,
    });

    const think = context.stageSections.find((item) => item.stageKey === "think");
    assert.ok(think);
    assert.ok(think?.subsections.some((item) => item.label.includes("基础感知")));
    assert.ok(think?.subsections.some((item) => item.label.includes("本质初探")));
  });

  await run("6+1 extraction prefers think-stage objectives and focus when no overview preface exists", async () => {
    const context = await extractLessonPlanContext({
      lessonPlanText: `“6+1”课程“思”环节说明
学习目标：认识原电池的构成条件。
重点难点：掌握电极判断与电子流向分析。
基础感知：观察锌铜原电池装置。
“6+1”课程“导”环节说明
导入：从生活中的电池设备引入。
“6+1”课程“议”环节说明
讨论内容：比较不同装置能否形成原电池。
“6+1”课程“展”环节说明
展示任务：展示判断依据与结论。
“6+1”课程“评”环节说明
评价标准：从结论、依据、表达三个方面评价。
“6+1”课程“检”环节说明
当堂检测：完成基础检测题。
归纳1：不应进入概览页。`,
    });

    assert.ok(context.teachingObjectives.some((item) => item.includes("原电池的构成条件")));
    assert.ok(context.keyPoints.some((item) => item.includes("电极判断")));
    assert.equal(context.keyPoints.some((item) => item.includes("归纳1")), false);
    assert.equal(context.keyPoints.some((item) => item.includes("评价标准")), false);
  });

  await run("overview outline filters out evaluation-like focus labels", () => {
    const outlines = buildDeterministicOutlines(
      createSelection(),
      createLessonPlanContext({
        lessonFlowMode: "6plus1",
        teachingObjectives: ["认识放热反应和吸热反应"],
        keyPoints: ["重点：理解能量变化", "归纳1：不应出现在概览页", "评价标准：不应出现在概览页"],
        difficultPoints: ["难点：从微观和宏观解释能量变化"],
        stageSections: [
          { stageKey: "guide", stageLabel: "导", order: 1, summary: "导入", evidenceIds: ["lp_002"], subsections: [{ label: "导", summary: "导入", items: ["为什么自热米饭会放热？"], evidenceIds: ["lp_002"] }] },
          { stageKey: "think", stageLabel: "思", order: 2, summary: "思考", evidenceIds: ["lp_003"], subsections: [{ label: "基础感知", summary: "基础感知", items: ["说明实验现象。"], evidenceIds: ["lp_003"] }] },
          { stageKey: "discuss", stageLabel: "议", order: 3, summary: "讨论", evidenceIds: ["lp_003"], subsections: [{ label: "讨论内容", summary: "讨论内容", items: ["讨论原因。"], evidenceIds: ["lp_003"] }] },
          { stageKey: "present", stageLabel: "展", order: 4, summary: "展示", evidenceIds: ["lp_003"], subsections: [{ label: "展示任务", summary: "展示任务", items: ["展示结论。"], evidenceIds: ["lp_003"] }] },
          { stageKey: "evaluate", stageLabel: "评", order: 5, summary: "评价", evidenceIds: ["lp_003"], subsections: [{ label: "评价标准", summary: "评价标准", items: ["依据是否充分。"], evidenceIds: ["lp_003"] }] },
          { stageKey: "check", stageLabel: "检", order: 6, summary: "检测", evidenceIds: ["lp_003"], subsections: [{ label: "当堂检测", summary: "当堂检测", items: ["完成检测。"], evidenceIds: ["lp_003"] }] },
        ],
      }),
    );

    const overview = outlines[0]!;
    assert.equal(overview.mustInclude.some((item) => item.includes("归纳1")), false);
    assert.equal(overview.mustInclude.some((item) => item.includes("评价标准")), false);
  });

  await run("lesson plan overrides conflicting selection values", async () => {
    const lessonPlanContext = await extractLessonPlanContext({
      lessonPlanText: `课题：分数的意义
学科：数学 适用年级：小学五年级
教材版本：人教版
教学目标：理解分数的意义。`,
    });

    const conflicts = detectConflicts(
      createSelection({
        subject: "英语",
        gradeStage: "初中七年级",
        textbookVersion: "外研版",
        chapter: "Unit 1",
      }),
      lessonPlanContext,
    );

    assert.ok(conflicts.length >= 3);
    const effectiveSelection = applyPriorityPolicy(createSelection(), conflicts);
    assert.equal(effectiveSelection.subject, "数学");
  });

  await run("invalid json gets repaired and parsed with semantic content", () => {
    const value = parseAndRepairJson(
      '{sceneId:"scene_1",order:1,title:"问题导入",sceneType:"cover",scenePedagogy:"intro",narration:["a"],visualSpec:"realPhoto",contentBlocks:[{kind:"questionPrompt",context:"生活情境",question:"为什么会升温？",task:"先观察"}],elements:[],evidenceIds:["lp_001"],data:{templateId:"introQuestion",layoutMode:"fixedTemplate",layoutWarnings:[]},trace:{sources:[],priorityDecision:"lessonPlan",},}',
      sceneContentSchema,
      "content",
    ) as SceneContent;

    assert.equal(value.scenePedagogy, "intro");
    assert.equal(value.contentBlocks[0]?.kind, "questionPrompt");
  });

  await run("invalid latex-style backslashes inside json strings are repaired", () => {
    const raw =
      '{"sceneId":"scene_1","order":1,"title":"例题","sceneType":"example","scenePedagogy":"exampleWorked","narration":["讲解"],"visualSpec":"diagram","contentBlocks":[{"kind":"workedExample","problem":"已知拆开 $1\\\\text{ mol } H-H$ 键吸收 $436\\\\text{ kJ}$","steps":["先判断断键与成键"],"answer":"放热反应","keyReminder":"注意 \\\\cdot 与下标"}],"elements":[],"evidenceIds":["lp_001"],"data":{"templateId":"exampleWorkedSteps","layoutMode":"fixedTemplate","layoutWarnings":[]},"trace":{"sources":[],"priorityDecision":"lessonPlan"}}'
        .replaceAll("\\\\text", "\\text")
        .replaceAll("\\\\cdot", "\\cdot");
    const value = parseAndRepairJson(
      raw,
      sceneContentSchema,
      "content",
    ) as SceneContent;

    const block = value.contentBlocks[0];
    assert.equal(block?.kind, "workedExample");
    assert.match(block?.problem ?? "", /\\text\{ mol \}/);
    assert.match(block?.keyReminder ?? "", /\\cdot/);
  });

  await run("generate request still accepts image provider config", () => {
    const value = generateRequestSchema.parse({
      selection: createSelection(),
      lessonPlanText: "课题：化学反应与热能",
      generateActions: true,
      generateImages: true,
      generationConfig: {
        outlinesModel: "qwen-plus",
        contentModel: "qwen-plus",
        actionsModel: "moonshot-v1-8k",
        imageProvider: "pexels",
      },
    });

    assert.equal(value.generateImages, true);
    assert.equal(value.generationConfig.imageProvider, "pexels");
  });

  await run("generation config defaults now prefer the recommended text models", () => {
    const value = generateRequestSchema.parse({
      selection: createSelection(),
      lessonPlanText: "课题：化学反应与热能",
      generationConfig: {},
    });

    assert.equal(value.generationConfig.outlinesModel, "qwen-plus-2025-07-28");
    assert.equal(value.generationConfig.contentModel, "qwen-plus-2025-07-28");
    assert.equal(value.generationConfig.actionsModel, "qwen-plus-2025-07-28");
  });

  await run("generate request accepts page-level provider credentials", () => {
    const value = generateRequestSchema.parse({
      selection: createSelection(),
      lessonPlanText: "课题：化学反应与热能",
      generationConfig: {},
      providerCredentials: {
        dashscopeApiKey: "dashscope-test-key",
        kimiApiKey: "kimi-test-key",
      },
    });

    assert.equal(value.providerCredentials?.dashscopeApiKey, "dashscope-test-key");
    assert.equal(value.providerCredentials?.kimiApiKey, "kimi-test-key");
  });

  await run("provider quota errors are classified as hard model failures", () => {
    const error = new AppError(errorCodes.aiGenerationFailed, "403 The free tier of the model has been exhausted", 500);

    assert.equal(classifyModelFailure(error), "nonRetryableProvider");
    assert.match(
      formatModelFailureMessage({
        stageLabel: "大纲",
        model: "qwen-plus-2025-07-28",
        error,
      }),
      /未使用兜底 PPT/,
    );
  });

  await run("invalid model json stays eligible for content fallback", () => {
    const error = new AppError(errorCodes.invalidModelJson, "Stage content produced invalid JSON that could not be repaired.", 500);
    assert.equal(classifyModelFailure(error), "other");
  });

  await run("stable qwen models keep the JSON-compatible main path", () => {
    const profile = getModelProfile("qwen-max");

    assert.equal(profile.mode, "stable");
    assert.equal(profile.requiresStreaming, false);
    assert.equal(profile.supportsSystemPrompt, true);
    assert.equal(profile.supportsJsonObject, true);
    assert.equal(profile.interfaceMode, "openai-json");
    assert.equal(profile.recommendedForMainGeneration, true);
  });

  await run("newly recommended qwen models are also treated as stable main-generation options", () => {
    const plusProfile = getModelProfile("qwen-plus-2025-07-28");
    const turboProfile = getModelProfile("qwen-turbo");
    const previewProfile = getModelProfile("qwen3-max-preview");

    assert.equal(plusProfile.mode, "stable");
    assert.equal(plusProfile.recommendedForMainGeneration, true);
    assert.equal(turboProfile.mode, "stable");
    assert.equal(turboProfile.recommendedForMainGeneration, true);
    assert.equal(previewProfile.mode, "stable");
    assert.equal(previewProfile.recommendedForMainGeneration, true);
  });

  await run("experimental qvq models are routed to the streaming adapter path", () => {
    const profile = getModelProfile("qvq-max-2025-03-25");

    assert.equal(profile.mode, "experimental");
    assert.equal(profile.requiresStreaming, true);
    assert.equal(profile.supportsSystemPrompt, false);
    assert.equal(profile.supportsJsonObject, false);
    assert.equal(profile.interfaceMode, "openai-stream-adapter");
    assert.equal(profile.recommendedForMainGeneration, false);
  });

  await run("page-level API keys override environment variables", () => {
    const originalDashscope = process.env.DASHSCOPE_API_KEY;
    const originalKimi = process.env.KIMI_API_KEY;

    process.env.DASHSCOPE_API_KEY = "env-dashscope-key";
    process.env.KIMI_API_KEY = "env-kimi-key";

    try {
      const qwenConfig = resolveProviderConfig("qwen-plus-2025-07-28", {
        dashscopeApiKey: "request-dashscope-key",
      });
      const kimiConfig = resolveProviderConfig("moonshot-v1-8k", {
        kimiApiKey: "request-kimi-key",
      });

      assert.equal(qwenConfig.apiKey, "request-dashscope-key");
      assert.equal(qwenConfig.apiKeySource, "request.dashscopeApiKey");
      assert.equal(kimiConfig.apiKey, "request-kimi-key");
      assert.equal(kimiConfig.apiKeySource, "request.kimiApiKey");
    } finally {
      process.env.DASHSCOPE_API_KEY = originalDashscope;
      process.env.KIMI_API_KEY = originalKimi;
    }
  });

  await run("stream adapter merges system rules into user prompt when needed", () => {
    const profile = getModelProfile("qwen-vl-plus-2025-05-07");
    const result = buildModelMessages(profile, "SYSTEM", "USER");

    assert.equal(result.mergedSystemPrompt, true);
    assert.equal(result.messages.length, 1);
    assert.match(String(result.messages[0]?.content), /\[SYSTEM RULES\]/);
    assert.match(String(result.messages[0]?.content), /\[USER TASK\]/);
  });

  await run("experimental models surface UI warnings", () => {
    const warnings = getModelWarnings(["qwen-max", "qwen-vl-plus-2025-05-07", "qvq-max-2025-03-25"]);

    assert.equal(warnings.length, 2);
    assert.ok(warnings.every((warning) => warning.includes("实验兼容")));
  });

  await run("inline math text can be split and rendered into svg data", () => {
    const segments = splitInlineMath("请计算生成 $2\\text{ mol } HCl$ 时的热量");
    assert.equal(segments.some((segment) => segment.type === "math"), true);
    assert.equal(containsInlineMath("请计算生成 $2\\text{ mol } HCl$ 时的热量"), true);

    const dataUri = buildRichTextSvgDataUri("请计算生成 $2\\text{ mol } HCl$ 时的热量", {
      width: 640,
      height: 140,
      fontSize: 24,
      color: "#1F2A35",
      align: "left",
    });

    assert.match(dataUri, /^data:image\/svg\+xml;base64,/);
  });

  await run("ppt package repair prunes content type overrides for missing slide masters", () => {
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>`;
    const repaired = pruneMissingOverrideParts(
      contentTypes,
      new Set([
        "[Content_Types].xml",
        "ppt/slideMasters/slideMaster1.xml",
        "ppt/slides/slide1.xml",
        "ppt/slides/slide2.xml",
      ]),
    );

    assert.match(repaired, /slideMaster1\.xml/);
    assert.equal(repaired.includes("slideMaster2.xml"), false);
    assert.match(repaired, /slide2\.xml/);
  });

  await run("deterministic outlines build a teaching deck skeleton", () => {
    const outlines = buildDeterministicOutlines(createSelection(), createLessonPlanContext());
    assert.equal(outlines[0]?.scenePedagogy, "intro");
    assert.equal(outlines[1]?.scenePedagogy, "objective");
    assert.ok(outlines.some((item) => item.scenePedagogy === "exampleWorked"));
    assert.ok(outlines.some((item) => item.scenePedagogy === "practice"));
    assert.equal(outlines[outlines.length - 1]?.scenePedagogy, "summary");
  });

  await run("deterministic outlines avoid duplicate example and practice titles when source items are sparse", () => {
    const sparseContext = createLessonPlanContext({
      examplesAndExercises: ["例题：自热米饭加水后为什么会升温？"],
      classroomQuestions: ["为什么自热米饭能够持续放热？"],
    });
    const outlines = buildDeterministicOutlines(createSelection(), sparseContext);
    const exampleTitles = outlines.filter((item) => item.scenePedagogy === "exampleWorked").map((item) => item.title);
    const practiceTitles = outlines.filter((item) => item.scenePedagogy === "practice").map((item) => item.title);

    assert.equal(new Set(exampleTitles).size, exampleTitles.length);
    assert.equal(new Set(practiceTitles).size, practiceTitles.length);
  });

  await run("deterministic outlines preserve 6+1 stage order and avoid generic example pages", () => {
    const outlines = buildDeterministicOutlines(
      createSelection(),
      createLessonPlanContext({
        lessonFlowMode: "6plus1",
        stageSections: [
          { stageKey: "guide", stageLabel: "导", order: 1, summary: "展示情境并提出问题", evidenceIds: ["lp_001"], subsections: [] },
          {
            stageKey: "think",
            stageLabel: "思",
            order: 2,
            summary: "围绕目标与任务展开思考",
            evidenceIds: ["lp_002"],
            subsections: [
              { label: "学习目标", summary: "认识核心概念", items: ["认识核心概念", "明确学习任务"], evidenceIds: ["lp_002"] },
              { label: "重难点", summary: "抓住重难点", items: ["理解价态变化", "掌握转化条件"], evidenceIds: ["lp_002"] },
              { label: "基础感知", summary: "完成导学任务", items: ["完成导学任务", "标记疑惑"], evidenceIds: ["lp_002"] },
            ],
          },
          { stageKey: "discuss", stageLabel: "议", order: 3, summary: "合作讨论", evidenceIds: ["lp_003"], subsections: [] },
          { stageKey: "present", stageLabel: "展", order: 4, summary: "展示结论", evidenceIds: ["lp_003"], subsections: [] },
          { stageKey: "evaluate", stageLabel: "评", order: 5, summary: "评价反馈", evidenceIds: ["lp_003"], subsections: [] },
          { stageKey: "check", stageLabel: "检", order: 6, summary: "当堂检测", evidenceIds: ["lp_003"], subsections: [] },
        ],
      }),
    );

    assert.deepEqual(
      Array.from(new Set(outlines.map((item) => item.stageKey).filter(Boolean))),
      ["guide", "think", "discuss", "present", "evaluate", "check"],
    );
    assert.equal(outlines.some((item) => item.scenePedagogy === "exampleWorked"), false);
    const firstStageOutline = outlines.find((item) => item.stageKey === "guide");
    assert.equal(firstStageOutline?.layoutHint, "guideHeroDoubleVisual");
  });

  await run("6+1 deterministic outlines add lesson-plan overview before stage pages", () => {
    const outlines = buildDeterministicOutlines(
      createSelection(),
      createLessonPlanContext({
        lessonFlowMode: "6plus1",
        teachingObjectives: ["认识原电池原理", "能说出电子转移方向"],
        keyPoints: ["原电池构成条件", "电极反应判断"],
        difficultPoints: ["电子流向与电流方向区分"],
        stageSections: [
          { stageKey: "guide", stageLabel: "导", order: 1, summary: "创设情境并提出问题", evidenceIds: ["lp_001"], subsections: [] },
          {
            stageKey: "think",
            stageLabel: "思",
            order: 2,
            summary: "围绕原理与任务展开思考",
            evidenceIds: ["lp_002"],
            subsections: [
              { label: "学习目标", summary: "认识原电池原理", items: ["认识原电池原理", "能说出电子转移方向"], evidenceIds: ["lp_002"] },
              { label: "重点难点", summary: "抓住重点难点", items: ["原电池构成条件", "电极反应判断", "电子流向与电流方向区分"], evidenceIds: ["lp_002"] },
              { label: "课堂任务", summary: "完成思考任务", items: ["分析装置工作过程", "判断电子流向"], evidenceIds: ["lp_002"] },
            ],
          },
          { stageKey: "discuss", stageLabel: "议", order: 3, summary: "讨论装置特点", evidenceIds: ["lp_003"], subsections: [] },
          { stageKey: "present", stageLabel: "展", order: 4, summary: "展示结论", evidenceIds: ["lp_004"], subsections: [] },
          { stageKey: "evaluate", stageLabel: "评", order: 5, summary: "评价纠错", evidenceIds: ["lp_005"], subsections: [] },
          { stageKey: "check", stageLabel: "检", order: 6, summary: "当堂检测", evidenceIds: ["lp_006"], subsections: [] },
        ],
      }),
    );

    assert.equal(outlines[0]?.scenePedagogy, "objective");
    assert.equal(outlines[0]?.title.includes("教学目标"), true);
    assert.equal(outlines.some((item) => item.title === "思：学习目标"), false);
    assert.equal(outlines.some((item) => item.title === "思：重点难点与转化抓手"), false);
    assert.equal(outlines.some((item) => item.stageKey === "guide"), true);
  });

  await run("outline quality gate rejects dirty or duplicate AI outlines", () => {
    const issues = outlineQualityIssues(
      [
        {
          sceneId: "scene_1",
          order: 1,
          title: "学习目标：",
          sceneType: "cover",
          scenePedagogy: "intro",
          stageLabel: "",
          stageOrder: 1,
          stageSubtype: "",
          sourceStrictness: "normal",
          teachingGoal: "",
          pageIntent: "",
          keyPoints: ["课题：分数的意义"],
          mustInclude: ["学习目标："],
          suggestedAssets: [],
          recommendedVisual: "none",
          layoutHint: "introQuestion",
          evidenceIds: ["lp_001"],
          mustShowProblem: true,
          mustShowWorkedSteps: false,
          visualSpec: "none",
        },
        {
          sceneId: "scene_2",
          order: 2,
          title: "学习目标：",
          sceneType: "summary",
          scenePedagogy: "summary",
          stageLabel: "",
          stageOrder: 1,
          stageSubtype: "",
          sourceStrictness: "normal",
          teachingGoal: "",
          pageIntent: "",
          keyPoints: ["重点：理解分数的意义"],
          mustInclude: ["重点：理解分数的意义"],
          suggestedAssets: [],
          recommendedVisual: "none",
          layoutHint: "summaryReview",
          evidenceIds: ["lp_002"],
          mustShowProblem: false,
          mustShowWorkedSteps: false,
          visualSpec: "none",
        },
      ] as SceneOutline[],
      createSelection(),
    );

    assert.ok(issues.some((item) => item.includes("dirty_outline_text")));
    assert.ok(issues.some((item) => item.includes("duplicate_or_invalid_title")));
  });

  await run("6+1 outline generation always stays deterministic and stage-driven", async () => {
    const lessonPlanContext = createLessonPlanContext({
      lessonFlowMode: "6plus1",
      stageSections: [
        { stageKey: "guide", stageLabel: "导", order: 1, summary: "展示实验现象并提出问题", evidenceIds: ["lp_001"], subsections: [] },
        {
          stageKey: "think",
          stageLabel: "思",
          order: 2,
          summary: "围绕目标与任务展开思考",
          evidenceIds: ["lp_002"],
          subsections: [
            { label: "学习目标", summary: "认识核心概念", items: ["认识核心概念", "明确学习任务"], evidenceIds: ["lp_002"] },
            { label: "重难点", summary: "抓住重难点", items: ["理解价态变化", "掌握转化条件"], evidenceIds: ["lp_002"] },
          ],
        },
        { stageKey: "discuss", stageLabel: "议", order: 3, summary: "围绕转化路径进行小组讨论", evidenceIds: ["lp_003"], subsections: [] },
        { stageKey: "present", stageLabel: "展", order: 4, summary: "展示小组结论并说明依据", evidenceIds: ["lp_003"], subsections: [] },
        { stageKey: "evaluate", stageLabel: "评", order: 5, summary: "从结论与依据两个方面评价", evidenceIds: ["lp_003"], subsections: [] },
        { stageKey: "check", stageLabel: "检", order: 6, summary: "完成检测并回扣重点", evidenceIds: ["lp_003"], subsections: [] },
      ],
    });

    const outlines = await generateOutlines({
      selection: createSelection(),
      lessonPlanContext,
      conflicts: [],
      generationConfig: {
        outlinesModel: "qwen-plus-2025-07-28",
        contentModel: "qwen-plus-2025-07-28",
        actionsModel: "qwen-plus-2025-07-28",
        imageProvider: "pexels",
        lessonFlowMode: "auto",
        layoutProfile: "referencePptLike",
      },
      logger: new TaskLogger(),
    });

    assert.deepEqual(
      Array.from(new Set(outlines.map((item) => item.stageKey).filter(Boolean))),
      ["guide", "think", "discuss", "present", "evaluate", "check"],
    );
    assert.equal(outlines.some((item) => item.sceneType === "transition"), false);
    assert.equal(
      outlines.filter((item) => item.stageKey).some((item) => !item.title.startsWith(`${item.stageLabel}：`)),
      false,
    );
  });

  await run("fallback content for worked example includes problem steps and answer", () => {
    const outline = buildDeterministicOutlines(createSelection(), createLessonPlanContext()).find(
      (item) => item.scenePedagogy === "exampleWorked",
    )!;
    const fallback = buildFallbackContentBlocks(outline, createLessonPlanContext());
    const issues = sceneSemanticIssues({ scenePedagogy: outline.scenePedagogy, contentBlocks: fallback.contentBlocks });
    const worked = fallback.contentBlocks.find((item) => item.kind === "workedExample");

    assert.equal(issues.length, 0);
    assert.ok(worked && worked.steps.length >= 2);
    assert.ok(worked && worked.answer.length > 0);
  });

  await run("content sanitization removes dirty labels and trims long blocks", () => {
    const result = sanitizeContentBlocksWithReport([
      {
        kind: "objectiveList",
        title: "学习目标：",
        items: ["课题：分数的意义", "理解单位“1”的含义，能结合具体情境认识分数，并能解释平均分后的结果。"],
        successCriteria: ["教学目标：", "能说清什么是单位“1”，并能用分数表示平均分后的结果。"],
      },
      {
        kind: "workedExample",
        problem: "练习：把6个苹果平均分给2个小朋友，每人得到几个？用分数如何表示？请完整写出你的判断依据和每一步的推理过程。",
        steps: ["步骤一：先把题目中的所有条件完整抄写下来并逐字解释含义。", "步骤二：结合本课全部知识点进行非常详细的分析说明。", "步骤三：写出最终答案并解释理由。", "步骤四：补充更多说明。"],
        answer: "答案：每份是 3，也可以从平均分的角度继续说明。",
        keyReminder: "教师提示：这里要注意整体和单位“1”的关系。",
      },
    ]);

    const objective = result.blocks[0];
    const worked = result.blocks[1];

    assert.equal(objective.kind, "objectiveList");
    assert.equal(objective.items.length, 1);
    assert.ok(objective.items[0]!.includes("理解单位“1”的含义"));
    assert.ok(objective.items[0]!.length <= 54);
    assert.equal(worked.kind, "workedExample");
    assert.equal(worked.steps.length, 3);
    assert.ok(worked.problem.includes("把6个苹果平均分给2个小朋友"));
    assert.ok(worked.problem.length <= 180);
    assert.equal(worked.keyReminder, "");
    assert.ok(result.report.trimmedBlockCount > 0);
    assert.ok(result.report.dirtyLabelHits > 0);
  });

  await run("scene document keeps semantic blocks and trace sources on every page", () => {
    const lessonPlanContext = createLessonPlanContext();
    const content: SceneContent = {
      sceneId: "scene_1",
      order: 1,
      title: "问题导入：化学反应与热能",
      sceneType: "cover",
      scenePedagogy: "intro",
      narration: ["先导入问题"],
      visualSpec: "realPhoto",
      contentBlocks: [
        {
          kind: "questionPrompt",
          context: "展示自热米饭和冷敷袋",
          question: "为什么自热米饭能够持续放热？",
          task: "先观察，再说猜想",
        },
      ],
      elements: [],
      evidenceIds: ["lp_001"],
      data: createSceneData("introQuestion"),
      trace: {
        sources: [{ refType: "lessonPlan", refId: "lp_001", snippet: "课题：化学反应与热能" }],
        priorityDecision: "lessonPlan",
      },
    };

    const document = composeSceneDocument({
      taskId: "task_test",
      selection: createSelection(),
      lessonPlanContext,
      conflicts: [],
      sceneContents: [content],
      sceneActions: [],
    });

    assert.equal(document.scenes[0]?.trace.sources.length, 1);
    assert.equal(document.scenes[0]?.scenePedagogy, "intro");
    assert.equal(document.scenes[0]?.contentBlocks[0]?.kind, "questionPrompt");
  });

  await run("quality pass repairs incomplete example slide semantics", () => {
    const { sceneDocument, report } = normalizeSceneDocumentForTeaching({
      taskId: "task_quality",
      selection: createSelection(),
      lessonPlanContext: createLessonPlanContext(),
      conflicts: [],
      scenes: [
        {
          sceneId: "scene_4",
          order: 4,
          title: "例题讲解",
          sceneType: "example",
          scenePedagogy: "exampleWorked",
          narration: [],
          visualSpec: "boardStyle",
          contentBlocks: [
            {
              kind: "workedExample",
              problem: "",
              steps: ["只有一步"],
              answer: "",
              keyReminder: "",
            },
          ],
          actions: [],
          data: createSceneData("exampleWorked"),
          trace: {
            priorityDecision: "lessonPlan",
            sources: [{ refType: "lessonPlan", refId: "lp_003", snippet: "例题：自热米饭加水后为什么会升温？" }],
          },
          elements: [],
        },
      ],
    });

    const block = sceneDocument.scenes[0]?.contentBlocks.find((item) => item.kind === "workedExample");
    assert.ok(block && block.problem.length > 0);
    assert.ok(block && block.steps.length >= 2);
    assert.ok(report.items.some((item) => item.action === "replaced_with_pedagogy_fallback"));
  });

  await run("layout pass builds question-driven intro instead of decorative cover", () => {
    const introContent: SceneContent = {
      sceneId: "scene_1",
      order: 1,
      title: "问题导入：化学反应与热能",
      sceneType: "cover",
      scenePedagogy: "intro",
      narration: [],
      visualSpec: "realPhoto",
      contentBlocks: [
        {
          kind: "questionPrompt",
          context: "展示自热米饭和冷敷袋",
          question: "为什么自热米饭能够持续放热？",
          task: "先观察，再说猜想",
        },
      ],
      elements: [],
      evidenceIds: ["lp_002"],
      data: createSceneData("introQuestion"),
      trace: {
        priorityDecision: "lessonPlan",
        sources: [{ refType: "lessonPlan", refId: "lp_002", snippet: "展示自热米饭和冷敷袋" }],
      },
    };

    const { sceneDocument } = applyFixedTemplateLayout({
      taskId: "task_layout_intro",
      selection: createSelection(),
      lessonPlanContext: createLessonPlanContext(),
      conflicts: [],
      scenes: [
        {
          ...introContent,
          actions: [],
        },
      ],
    });

    const scene = sceneDocument.scenes[0]!;
    assert.equal(scene.data.templateId, "introQuestion");
    assert.equal(scene.elements.some((element) => element.role === "question"), true);
    assert.equal(scene.elements.filter((element) => element.type === "image").length, 2);
    assert.equal(scene.elements.some((element) => element.role === "task" || element.data.cardLabel === "课堂任务"), false);
    assert.equal(scene.elements.some((element) => element.role === "support" && element.content.includes("展示")), false);
  });

  await run("layout pass builds worked example with problem steps and answer blocks", () => {
    const outline = buildDeterministicOutlines(createSelection(), createLessonPlanContext()).find(
      (item) => item.scenePedagogy === "exampleWorked",
    )!;
    const fallback = buildFallbackContentBlocks(outline, createLessonPlanContext());
    const { sceneDocument } = applyFixedTemplateLayout({
      taskId: "task_layout_example",
      selection: createSelection(),
      lessonPlanContext: createLessonPlanContext(),
      conflicts: [],
      scenes: [
        {
          sceneId: outline.sceneId,
          order: outline.order,
          title: outline.title,
          sceneType: outline.sceneType,
          scenePedagogy: outline.scenePedagogy,
          narration: fallback.narration,
          visualSpec: fallback.visualSpec as SceneContent["visualSpec"],
          contentBlocks: fallback.contentBlocks,
          elements: [],
          actions: [],
          data: createSceneData("exampleWorked"),
          trace: { priorityDecision: "lessonPlan", sources: [{ refType: "lessonPlan", refId: "lp_003", snippet: "例题" }] },
        },
      ],
    });

    const roles = sceneDocument.scenes[0]!.elements.map((element) => element.role);
    assert.ok(roles.includes("problem"));
    assert.ok(roles.includes("step"));
    assert.ok(roles.includes("answer"));
  });

  await run("layout pass uses reference-style stage template for 6+1 discuss pages", () => {
    const { sceneDocument } = applyFixedTemplateLayout({
      taskId: "task_6plus1_layout",
      selection: createSelection(),
      lessonPlanContext: createLessonPlanContext({ lessonFlowMode: "6plus1" }),
      conflicts: [],
      scenes: [
        {
          sceneId: "scene_discuss",
          order: 4,
          title: "合作讨论",
          sceneType: "practice",
          scenePedagogy: "practice",
          narration: [],
          visualSpec: "boardStyle",
          contentBlocks: [
            {
              kind: "practiceSet",
              title: "合作讨论",
              instructions: "先审题，再交流。",
              tasks: ["讨论转化路径", "说出判断依据"],
              hint: "围绕教案核心问题展开。",
            },
          ],
          elements: [],
          data: { ...createSceneData("discussQuestionBoard", "referencePptLike"), stageKey: "discuss" },
          actions: [],
          trace: { sources: [{ refType: "lessonPlan", refId: "lp_003", snippet: "讨论内容" }], priorityDecision: "lessonPlan" },
        },
      ],
    });

    const roles = sceneDocument.scenes[0]!.elements.map((item) => item.role);
    assert.ok(roles.includes("worksheet"));
    assert.ok(roles.includes("board"));
    assert.equal(roles.includes("summary"), false);
  });

  await run("layout pass uses dedicated check template for 6+1 quiz pages", () => {
    const { sceneDocument } = applyFixedTemplateLayout({
      taskId: "task_6plus1_check_layout",
      selection: createSelection(),
      lessonPlanContext: createLessonPlanContext({ lessonFlowMode: "6plus1" }),
      conflicts: [],
      scenes: [
        {
          sceneId: "scene_check",
          order: 9,
          title: "当堂检测",
          sceneType: "practice",
          scenePedagogy: "practice",
          narration: [],
          visualSpec: "boardStyle",
          contentBlocks: [
            {
              kind: "practiceSet",
              title: "当堂检测",
              instructions: "独立完成后再核对依据。",
              tasks: ["判断反应类型", "说明判断依据"],
              hint: "回扣本节课重点再作答。",
            },
          ],
          elements: [],
          data: { ...createSceneData("checkQuiz", "referencePptLike"), stageKey: "check" },
          actions: [],
          trace: { sources: [{ refType: "lessonPlan", refId: "lp_081", snippet: "当堂检测" }], priorityDecision: "lessonPlan" },
        },
      ],
    });

    const roles = sceneDocument.scenes[0]!.elements.map((item) => item.role);
    assert.ok(roles.includes("worksheet"));
    assert.ok(roles.includes("hintPanel"));
    assert.ok(roles.includes("board"));
  });

  await run("6+1 outlines keep guide questions inside guide stage and keep think stage classroom-compact", () => {
    const outlines = buildDeterministicOutlines(
      createSelection(),
      createLessonPlanContext({
        lessonFlowMode: "6plus1",
        keyPoints: ["归纳1：不要出现在概览页", "重点：理解能量变化"],
        stageSections: [
          {
            stageKey: "guide",
            stageLabel: "导",
            order: 1,
            summary: "展示自热米饭和冷敷袋并提问。",
            evidenceIds: ["lp_002"],
            subsections: [
              {
                label: "导",
                summary: "为什么自热米饭能够持续放热？",
                items: ["为什么自热米饭能够持续放热？"],
                evidenceIds: ["lp_002"],
              },
            ],
          },
          {
            stageKey: "think",
            stageLabel: "思",
            order: 2,
            summary: "阅读实验、说明现象、解释本质。",
            evidenceIds: ["lp_003"],
            subsections: [
              {
                label: "思",
                summary: "阅读实验、说明现象、解释本质。",
                items: ["阅读教材实验并勾画现象。", "说明试管外壁温度变化。", "从断键与成键解释能量变化。"],
                evidenceIds: ["lp_003"],
              },
            ],
          },
          {
            stageKey: "discuss",
            stageLabel: "议",
            order: 3,
            summary: "讨论内容",
            evidenceIds: ["lp_003"],
            subsections: [{ label: "讨论内容", summary: "讨论内容", items: ["围绕路径展开讨论。"], evidenceIds: ["lp_003"] }],
          },
          {
            stageKey: "present",
            stageLabel: "展",
            order: 4,
            summary: "展示任务",
            evidenceIds: ["lp_003"],
            subsections: [{ label: "展示任务", summary: "展示任务", items: ["展示结论并说明依据。"], evidenceIds: ["lp_003"] }],
          },
          {
            stageKey: "evaluate",
            stageLabel: "评",
            order: 5,
            summary: "评价标准",
            evidenceIds: ["lp_003"],
            subsections: [{ label: "评价标准", summary: "评价标准", items: ["结论是否准确。", "依据是否充分。", "表达是否规范。"], evidenceIds: ["lp_003"] }],
          },
          {
            stageKey: "check",
            stageLabel: "检",
            order: 6,
            summary: "当堂检测",
            evidenceIds: ["lp_003"],
            subsections: [{ label: "当堂检测", summary: "当堂检测", items: ["完成检测题并核对依据。"], evidenceIds: ["lp_003"] }],
          },
        ],
      }),
    );

    const guide = outlines.find((item) => item.stageKey === "guide");
    assert.ok(guide?.mustInclude.some((item) => item.includes("自热米饭")));

    const overview = outlines[0];
    assert.ok(overview);
    assert.equal(overview.mustInclude.some((item) => item.includes("归纳1")), false);

    const thinkTitles = outlines.filter((item) => item.stageKey === "think").map((item) => item.title);
    assert.ok(thinkTitles.length <= 2);
    assert.ok(thinkTitles.some((title) => title.includes("观察任务") || title.includes("基础感知")));
    assert.ok(thinkTitles.some((title) => title.includes("本质理解") || title.includes("核心知识") || title.includes("本质")));
  });

  await run("overview outline prefers think-stage objectives and focus over global polluted points", () => {
    const outlines = buildDeterministicOutlines(
      createSelection(),
      createLessonPlanContext({
        lessonFlowMode: "6plus1",
        teachingObjectives: ["全局目标"],
        keyPoints: ["归纳1：全局脏数据", "评价标准：全局脏数据"],
        difficultPoints: ["全局难点"],
        stageSections: [
          { stageKey: "guide", stageLabel: "导", order: 1, summary: "导入", evidenceIds: ["lp_002"], subsections: [{ label: "导", summary: "导入", items: ["为什么会放热？"], evidenceIds: ["lp_002"] }] },
          {
            stageKey: "think",
            stageLabel: "思",
            order: 2,
            summary: "思考",
            evidenceIds: ["lp_003"],
            subsections: [
              { label: "学习目标", summary: "学习目标", items: ["认识放热反应和吸热反应"], evidenceIds: ["lp_003"] },
              { label: "重点难点", summary: "重点难点", items: ["重点：理解能量变化", "难点：建立宏微联系"], evidenceIds: ["lp_003"] },
            ],
          },
          { stageKey: "discuss", stageLabel: "议", order: 3, summary: "讨论", evidenceIds: ["lp_003"], subsections: [{ label: "讨论内容", summary: "讨论内容", items: ["讨论判断依据。"], evidenceIds: ["lp_003"] }] },
          { stageKey: "present", stageLabel: "展", order: 4, summary: "展示", evidenceIds: ["lp_003"], subsections: [{ label: "展示任务", summary: "展示任务", items: ["展示结论。"], evidenceIds: ["lp_003"] }] },
          { stageKey: "evaluate", stageLabel: "评", order: 5, summary: "评价", evidenceIds: ["lp_003"], subsections: [{ label: "评价标准", summary: "评价标准", items: ["依据是否充分。"], evidenceIds: ["lp_003"] }] },
          { stageKey: "check", stageLabel: "检", order: 6, summary: "检测", evidenceIds: ["lp_003"], subsections: [{ label: "当堂检测", summary: "当堂检测", items: ["完成检测。"], evidenceIds: ["lp_003"] }] },
        ],
      }),
    );

    const overview = outlines[0]!;
    assert.ok(overview.keyPoints.some((item) => item.includes("认识放热反应")));
    assert.equal(overview.mustInclude.some((item) => item.includes("评价标准")), false);
    assert.equal(overview.mustInclude.some((item) => item.includes("归纳1")), false);
  });

  await run("present and check fallback content stay stage-local", () => {
    const presentFallback = buildFallbackContentBlocks(
      {
        sceneId: "scene_present",
        order: 5,
        title: "展：展示任务",
        sceneType: "lecture",
        scenePedagogy: "concept",
        stageKey: "present",
        stageLabel: "展",
        stageOrder: 4,
        stageSubtype: "presentTask",
        sourceStrictness: "lessonPlanOnly",
        teachingGoal: "",
        pageIntent: "",
        keyPoints: ["展示结论", "说明依据"],
        mustInclude: ["展示结论", "说明依据"],
        suggestedAssets: [],
        recommendedVisual: "process",
        layoutHint: "presentShowcase",
        evidenceIds: ["lp_003"],
        mustShowProblem: false,
        mustShowWorkedSteps: false,
        visualSpec: "process",
      },
      createLessonPlanContext({
        teachingFlow: ["全局流程1", "全局流程2"],
      }),
    );

    const process = presentFallback.contentBlocks[0];
    assert.equal(process?.kind, "processSteps");
    assert.equal(process?.steps?.includes("全局流程1"), false);

    const checkFallback = buildFallbackContentBlocks(
      {
        sceneId: "scene_check_local",
        order: 6,
        title: "检：当堂检测",
        sceneType: "practice",
        scenePedagogy: "practice",
        stageKey: "check",
        stageLabel: "检",
        stageOrder: 6,
        stageSubtype: "checkQuiz",
        sourceStrictness: "lessonPlanOnly",
        teachingGoal: "",
        pageIntent: "",
        keyPoints: ["检测提示"],
        mustInclude: ["判断反应类型", "说明判断依据"],
        suggestedAssets: [],
        recommendedVisual: "boardStyle",
        layoutHint: "checkQuiz",
        evidenceIds: ["lp_003"],
        mustShowProblem: true,
        mustShowWorkedSteps: false,
        visualSpec: "boardStyle",
      },
      createLessonPlanContext({
        examplesAndExercises: ["全局例题"],
        classroomQuestions: ["全局问题"],
      }),
    );

    const practice = checkFallback.contentBlocks[0];
    assert.equal(practice?.kind, "practiceSet");
    assert.equal(practice?.tasks?.includes("全局例题"), false);
    assert.ok(practice?.tasks?.includes("判断反应类型"));
  });

  await run("evaluate fallback keeps structured summary buckets for dense stage pages", () => {
    const fallback = buildFallbackContentBlocks(
      {
        sceneId: "scene_eval",
        order: 7,
        title: "评：课堂评价",
        sceneType: "summary",
        scenePedagogy: "summary",
        stageKey: "evaluate",
        stageLabel: "评",
        stageOrder: 5,
        stageSubtype: "evaluateSummary",
        sourceStrictness: "lessonPlanOnly",
        teachingGoal: "",
        pageIntent: "",
        keyPoints: ["评价标准", "方法依据", "常见错误"],
        mustInclude: ["结论要准确", "依据要充分", "表达要规范"],
        suggestedAssets: [],
        recommendedVisual: "comparisonTable",
        layoutHint: "evaluateCriteria",
        evidenceIds: ["lp_053"],
        mustShowProblem: false,
        mustShowWorkedSteps: false,
        visualSpec: "comparisonTable",
      },
      createLessonPlanContext({
        keyPoints: ["放热反应特征", "吸热反应特征", "宏观与微观结合"],
        difficultPoints: ["避免把条件和反应热混淆", "注意依据完整"],
        teacherTips: ["评价时先看结论再看依据"],
      }),
    );

    const block = fallback.contentBlocks.find((item) => item.kind === "summaryGrid");
    assert.ok(block && block.knowledge.length > 0);
    assert.ok(block && block.methods.length > 0);
    assert.ok(block && block.pitfalls.length > 0);
  });

  await run("image search stays disabled for abstract teaching visuals", () => {
    const scene = {
      sceneId: "scene_8",
      order: 8,
      title: "课堂练习：绘制能量变化示意图",
      sceneType: "practice" as const,
      scenePedagogy: "practice" as const,
      elements: [
        {
          id: "el_coordinate_blank",
          type: "image" as const,
          role: "worksheet",
          content: "blank_coordinate_template.png",
          x: 0.1,
          y: 0.2,
          w: 0.4,
          h: 0.4,
          style: {},
          data: {},
        },
      ],
      narration: [],
      visualSpec: "boardStyle" as const,
      contentBlocks: [],
      actions: [],
      data: createSceneData("practiceTask"),
      trace: {
        sources: [],
        priorityDecision: "lessonPlan" as const,
      },
    };

    assert.equal(shouldSearchForRealPhoto(scene, scene.elements[0]!), false);
    assert.match(buildConceptFallbackDescription(scene, scene.elements[0]!), /步骤|依据|结论/);
  });

  await run("image search stays enabled for concrete intro visuals", () => {
    const scene = {
      sceneId: "scene_1",
      order: 1,
      title: "问题导入：生活中的能量变化",
      sceneType: "cover" as const,
      scenePedagogy: "intro" as const,
      elements: [
        {
          id: "el_image_heating_rice",
          type: "image" as const,
          role: "illustration",
          content: "自热米饭 加热包 生活情境",
          x: 0.1,
          y: 0.2,
          w: 0.4,
          h: 0.4,
          style: {},
          data: {},
        },
      ],
      narration: [],
      visualSpec: "realPhoto" as const,
      contentBlocks: [],
      actions: [],
      data: createSceneData("introQuestion"),
      trace: {
        sources: [],
        priorityDecision: "lessonPlan" as const,
      },
    };

    assert.equal(shouldSearchForRealPhoto(scene, scene.elements[0]!), true);
    assert.match(buildConceptFallbackDescription(scene, scene.elements[0]!), /生活现象|能量变化/);
  });

  await run("html extraction removes comments and scripts while preserving question text", async () => {
    const filePath = path.join(process.cwd(), ".codex-build", "tmp-lesson-plan.html");
    await writeFile(
      filePath,
      "<!-- hidden --><style>.a{color:red;}</style><script>console.log(1)</script><h1>课题：化学反应与热能</h1><p>问题：为什么反应会放热？</p>",
      "utf8",
    );
    const context = await extractLessonPlanContext({ filePath, fileName: "tmp-lesson-plan.html" });
    await rm(filePath, { force: true });

    assert.equal(context.rawText.includes("hidden"), false);
    assert.equal(context.rawText.includes("console.log"), false);
    assert.ok(context.classroomQuestions.some((item) => item.includes("为什么反应会放热")));
  });

  console.log("All tests passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
