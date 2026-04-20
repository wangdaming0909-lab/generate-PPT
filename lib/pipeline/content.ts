import { z } from "zod";
import { generateStructuredText } from "../ai/client";
import {
  formatModelFailureMessage,
  isNonRetryableProviderFailure,
  isProviderFailure,
} from "../ai/failure";
import { getModelProfile } from "../ai/models";
import { AppError, errorCodes } from "../errors";
import { parseAndRepairJson } from "../json/repair";
import { TaskLogger } from "../logger";
import { buildContentSystemPrompt, buildContentUserPrompt } from "../prompts/content";
import { buildFallbackContentBlocks } from "./teaching";
import {
  ConflictRecord,
  GenerationConfig,
  LessonPlanContext,
  ProviderCredentials,
  SceneContent,
  SceneContentBlock,
  SceneElement,
  SceneOutline,
  TemplateId,
  TeachingSelection,
  sceneContentSchema,
} from "../types";

const looseSceneContentSchema = z.object({
  sceneId: z.string().optional(),
  order: z.number().int().positive().optional(),
  title: z.string().optional(),
  sceneType: z.string().optional(),
  scenePedagogy: z.string().optional(),
  narration: z.array(z.string()).optional(),
  visualSpec: z.string().optional(),
  contentBlocks: z.array(z.any()).optional(),
  elements: z.array(z.any()).optional(),
  evidenceIds: z.array(z.string()).optional(),
  data: z
    .object({
      templateId: z.string().optional(),
      layoutWarnings: z.array(z.string()).optional(),
    })
    .partial()
    .optional(),
  trace: z
    .object({
      sources: z.array(z.any()).optional(),
      priorityDecision: z.string().optional(),
    })
    .partial()
    .optional(),
});

function buildTraceSources(outline: SceneOutline, lessonPlanContext: LessonPlanContext) {
  return outline.evidenceIds.length > 0
    ? outline.evidenceIds.map((id) => ({
        refType: "lessonPlan" as const,
        refId: id,
        snippet: lessonPlanContext.evidenceChunks.find((chunk) => chunk.id === id)?.summary ?? "Lesson plan evidence",
      }))
    : lessonPlanContext.evidenceChunks.slice(0, 2).map((chunk) => ({
        refType: "lessonPlan" as const,
        refId: chunk.id,
        snippet: chunk.summary,
      }));
}

const VALID_TEMPLATE_IDS = new Set<TemplateId>([
  "introQuestion",
  "objectiveGrid",
  "conceptFocus",
  "exampleWorked",
  "exampleWorkedSteps",
  "practiceTask",
  "summaryReview",
  "guideHeroDoubleVisual",
  "thinkGoalGrid",
  "thinkKnowledgeFocus",
  "thinkTaskBoard",
  "discussQuestionBoard",
  "presentShowcase",
  "evaluateCriteria",
  "checkQuiz",
]);

function coerceTemplateId(value: string | undefined): TemplateId {
  if (value && VALID_TEMPLATE_IDS.has(value as TemplateId)) {
    return value as TemplateId;
  }
  return "conceptFocus";
}

function sanitizeTitle(title: string, fallback: string) {
  const value = String(title ?? "").replace(/\s+/g, " ").trim();
  return value || fallback;
}

function sanitizeNarration(lines: string[] | undefined, outline: SceneOutline) {
  const values = (lines ?? []).map((item) => String(item ?? "").trim()).filter(Boolean);
  if (values.length) {
    return values.slice(0, 4);
  }
  return [`围绕“${outline.title}”进行讲解，先说结论，再补充依据。`];
}

function sanitizeShortLines(values: string[], fallback: string, limit: number) {
  const items = values.map((item) => String(item ?? "").trim()).filter(Boolean).slice(0, limit);
  return items.length ? items : [fallback];
}

function uniqueLines(values: string[], limit: number) {
  return Array.from(
    new Set(
      values
        .map((item) => String(item ?? "").trim())
        .filter(Boolean),
    ),
  ).slice(0, limit);
}

function createElement(
  id: string,
  type: SceneElement["type"],
  role: string,
  content: string,
  x: number,
  y: number,
  w: number,
  h: number,
  style: SceneElement["style"] = {},
  data: SceneElement["data"] = {},
): SceneElement {
  return {
    id,
    type,
    role,
    content,
    x,
    y,
    w,
    h,
    style,
    data,
  };
}

function buildVisualKeywords(outline: SceneOutline, lessonPlanContext: LessonPlanContext) {
  return Array.from(
    new Set(
      [
        outline.title,
        outline.recommendedVisual,
        ...outline.suggestedAssets,
        ...outline.keyPoints,
        ...lessonPlanContext.subjectHints,
      ]
        .map((item) => String(item ?? "").trim())
        .filter(Boolean),
    ),
  );
}

function extractVisibleLinesFromBlocks(blocks: SceneContentBlock[]) {
  const lines: string[] = [];

  for (const block of blocks) {
    switch (block.kind) {
      case "questionPrompt":
        lines.push(block.context, block.question, block.task);
        break;
      case "objectiveList":
        lines.push(...block.items, ...block.successCriteria.map((item) => `达成：${item}`));
        break;
      case "conceptGroup":
        lines.push(...block.points, block.emphasis);
        break;
      case "processSteps":
        lines.push(...block.steps, block.note);
        break;
      case "workedExample":
        lines.push(block.problem, ...block.steps, block.answer, block.keyReminder);
        break;
      case "practiceSet":
        lines.push(block.instructions, ...block.tasks, block.hint);
        break;
      case "summaryGrid":
        lines.push(
          ...block.knowledge.map((item) => `知识：${item}`),
          ...block.methods.map((item) => `方法：${item}`),
          ...block.pitfalls.map((item) => `易错：${item}`),
        );
        break;
      case "visualNote":
        lines.push(block.title, block.description, ...block.items);
        break;
    }
  }

  return uniqueLines(lines, 8);
}

function hasMeaningfulOverlap(outline: SceneOutline, lines: string[]) {
  const keywordPool = Array.from(
    new Set(
      [...outline.mustInclude, ...outline.keyPoints]
        .flatMap((item) => String(item ?? "").split(/[，。、；：:（）()、“”"'\s]/))
        .map((item) => item.trim())
        .filter((item) => item.length >= 2),
    ),
  );

  if (!keywordPool.length || !lines.length) {
    return true;
  }

  return lines.some((line) => keywordPool.some((keyword) => line.includes(keyword)));
}

function buildIntroElements(content: SceneContent, outline: SceneOutline, lessonPlanContext: LessonPlanContext) {
  const question = sanitizeShortLines(outline.mustInclude, outline.pageIntent || outline.title, 1)[0]!;
  const context = sanitizeShortLines(outline.keyPoints, lessonPlanContext.summary || outline.title, 2).join(" / ");
  const visualKeywords = buildVisualKeywords(outline, lessonPlanContext);

  return [
    createElement(`${outline.sceneId}_title`, "text", "title", content.title, 0.07, 0.08, 0.84, 0.1, {
      fontSize: 24,
      bold: true,
      color: "#1F2A35",
    }),
    createElement(
      `${outline.sceneId}_image`,
      "image",
      "illustration",
      `${outline.title} ${visualKeywords.join(" ")}`.trim(),
      0.08,
      0.22,
      0.38,
      0.42,
      {},
      {
        keywords: visualKeywords,
        visualIntent: outline.visualSpec,
        cardTitle: content.title,
        cardDescription: context,
      },
    ),
    createElement(`${outline.sceneId}_question`, "text", "question", question, 0.52, 0.24, 0.35, 0.16, {
      fontSize: 20,
      bold: true,
      color: "#A54E2C",
    }),
    createElement(`${outline.sceneId}_context`, "text", "body", context, 0.52, 0.45, 0.35, 0.18, {
      fontSize: 15,
      color: "#36485A",
    }),
    createElement(
      `${outline.sceneId}_task`,
      "shape",
      "task",
      sanitizeShortLines(outline.mustInclude, "先观察现象，再结合本课知识解释原因。", 2).join("\n"),
      0.52,
      0.66,
      0.35,
      0.16,
      {
        fill: "#FFF2E7",
        borderColor: "#D6A177",
        borderWidth: 1,
        fontSize: 14,
        color: "#1F2A35",
      },
      {
        cardLabel: "课堂任务",
      },
    ),
  ];
}

function expandTeachingPoints(outline: SceneOutline, lessonPlanContext: LessonPlanContext, minimum: number) {
  const pool = [
    ...outline.keyPoints,
    ...outline.mustInclude,
    ...lessonPlanContext.keyPoints,
    ...lessonPlanContext.difficultPoints,
    ...lessonPlanContext.teachingObjectives,
    ...lessonPlanContext.examplesAndExercises,
    ...lessonPlanContext.classroomQuestions,
  ]
    .map((item) => String(item ?? "").trim())
    .filter(Boolean);

  const unique = Array.from(new Set(pool));
  if (unique.length >= minimum) {
    return unique.slice(0, Math.max(minimum, 5));
  }

  return [
    ...unique,
    `${outline.title} 的核心结论是什么`,
    `${outline.title} 与本课重点有什么关系`,
    "请结合教案内容说明判断依据",
  ].slice(0, Math.max(minimum, 5));
}

function buildGenericElements(content: SceneContent, outline: SceneOutline, lessonPlanContext: LessonPlanContext) {
  const blockLines = extractVisibleLinesFromBlocks(content.contentBlocks);
  const bulletSource =
    blockLines.length > 0
      ? blockLines
      : expandTeachingPoints(outline, lessonPlanContext, outline.sceneType === "example" ? 4 : 5);
  const visualKeywords = buildVisualKeywords(outline, lessonPlanContext);
  const elements: SceneElement[] = [
    createElement(`${outline.sceneId}_title`, "text", "title", content.title, 0.07, 0.08, 0.84, 0.1, {
      fontSize: 24,
      bold: true,
      color: "#1F2A35",
    }),
    createElement(
      `${outline.sceneId}_body`,
      "text",
      "body",
      bulletSource.map((item) => `• ${item}`).join("\n"),
      0.08,
      0.22,
      outline.visualSpec === "none" ? 0.80 : 0.46,
      0.52,
      {
        fontSize: 17,
        color: "#243444",
      },
    ),
  ];

  if (outline.visualSpec !== "none") {
    elements.push(
      createElement(
        `${outline.sceneId}_image`,
        "image",
        "illustration",
        `${outline.title} ${visualKeywords.join(" ")}`.trim(),
        0.60,
        0.24,
        0.28,
        0.34,
        {},
        {
          keywords: visualKeywords,
          visualIntent: outline.visualSpec,
          cardTitle: content.title,
          cardDescription: sanitizeShortLines(outline.mustInclude, outline.pageIntent || outline.title, 2).join(" / "),
        },
      ),
    );
  }

  if (outline.sceneType === "example") {
    elements.push(
      createElement(
        `${outline.sceneId}_summary`,
        "shape",
        "summary",
        sanitizeShortLines(outline.mustInclude, "按步骤分析，再写出结论和依据。", 3).join("\n"),
        0.60,
        0.62,
        0.28,
        0.17,
        {
          fill: "#FFF8EB",
          borderColor: "#D6A177",
          borderWidth: 1,
          fontSize: 13,
          color: "#1F2A35",
        },
        {
          cardLabel: "解题提示",
        },
      ),
    );
  }

  if (outline.sceneType === "practice" || outline.scenePedagogy === "practice") {
    elements.push(
      createElement(
        `${outline.sceneId}_exercise`,
        "shape",
        "exercise",
        expandTeachingPoints(outline, lessonPlanContext, 4)
          .slice(0, 4)
          .map((item, index) => `${index + 1}. ${item}`)
          .join("\n"),
        outline.visualSpec === "none" ? 0.56 : 0.60,
        0.60,
        outline.visualSpec === "none" ? 0.32 : 0.28,
        0.20,
        {
          fill: "#F6EBDD",
          borderColor: "#D6A177",
          borderWidth: 1,
          fontSize: 13,
          color: "#1F2A35",
        },
        {
          cardLabel: "课堂任务",
        },
      ),
    );
  }

  return elements;
}

function ensureElements(content: SceneContent, outline: SceneOutline, lessonPlanContext: LessonPlanContext) {
  const parsedElements = Array.isArray(content.elements)
    ? content.elements
        .map((element) => ({
          ...element,
          content: String(element.content ?? ""),
          role: String(element.role ?? "body"),
          style: element.style ?? {},
          data: element.data ?? {},
        }))
        .filter((element) => Boolean(element.type && element.id))
    : [];

  if (parsedElements.length > 0) {
    return parsedElements;
  }

  if (outline.scenePedagogy === "intro" || outline.sceneType === "cover") {
    return buildIntroElements(content, outline, lessonPlanContext);
  }

  return buildGenericElements(content, outline, lessonPlanContext);
}

function buildFallbackSceneContent(params: { outline: SceneOutline; lessonPlanContext: LessonPlanContext }): SceneContent {
  const fallback = buildFallbackContentBlocks(params.outline, params.lessonPlanContext);
  const base: SceneContent = {
    sceneId: params.outline.sceneId,
    order: params.outline.order,
    title: sanitizeTitle(params.outline.title, `第 ${params.outline.order} 页`),
    sceneType: params.outline.sceneType,
    scenePedagogy: params.outline.scenePedagogy,
    narration: sanitizeNarration(fallback.narration, params.outline),
    visualSpec: fallback.visualSpec,
    contentBlocks: fallback.contentBlocks,
    elements: [],
    evidenceIds: params.outline.evidenceIds,
    data: {
      templateId: "conceptFocus",
      layoutMode: "freeform",
      layoutProfile: "default",
      stageKey: params.outline.stageKey,
      stageSubtype: params.outline.stageSubtype,
      layoutWarnings: [],
    },
    trace: {
      sources: buildTraceSources(params.outline, params.lessonPlanContext),
      priorityDecision: "lessonPlan",
    },
  };

  return {
    ...base,
    elements: ensureElements(base, params.outline, params.lessonPlanContext),
  };
}

function keywordTokens(value: string) {
  return Array.from(
    new Set(
      String(value ?? "")
        .split(/[，。；：、！？（）()\[\]\s"'“”‘’/\\|]+/)
        .map((item) => item.trim())
        .filter(
          (item) =>
            item.length >= 2 &&
            !/^(请|说明|完成|根据|结合|小组|同学|老师|展示|讨论|判断|任务|内容|要求|组织|全班|交流|答案)$/u.test(item),
        ),
    ),
  );
}

function countReferenceCoverage(references: string[], candidates: string[]) {
  const candidateText = candidates.join(" ");
  const candidateTokens = new Set(keywordTokens(candidateText));

  return references.filter((reference) => {
    const normalizedReference = String(reference ?? "").trim();
    if (!normalizedReference) {
      return false;
    }

    const strongFragment = normalizedReference.length > 18 ? normalizedReference.slice(0, 18) : normalizedReference;
    if (candidateText.includes(strongFragment)) {
      return true;
    }

    const sharedTokenCount = keywordTokens(normalizedReference).filter((token) => candidateTokens.has(token)).length;
    return sharedTokenCount >= 2 || (sharedTokenCount >= 1 && keywordTokens(normalizedReference).length <= 2);
  }).length;
}

function countCandidateCoverage(references: string[], candidates: string[]) {
  return candidates.filter((candidate) => countReferenceCoverage(references, [candidate]) > 0).length;
}

function shouldForceLessonPlanFallback(content: SceneContent, outline: SceneOutline, lessonPlanContext: LessonPlanContext) {
  const fallback = buildFallbackContentBlocks(outline, lessonPlanContext);

  if (outline.stageKey === "present") {
    const currentProcess = content.contentBlocks.find(
      (block): block is Extract<SceneContentBlock, { kind: "processSteps" }> => block.kind === "processSteps",
    );
    const fallbackProcess = fallback.contentBlocks.find(
      (block): block is Extract<SceneContentBlock, { kind: "processSteps" }> => block.kind === "processSteps",
    );
    const currentSteps = currentProcess?.steps ?? [];
    const referenceSteps = fallbackProcess?.steps?.length ? fallbackProcess.steps : outline.mustInclude;
    const requiredCoverage = Math.min(2, Math.max(1, referenceSteps.length));

    if (!currentProcess || currentSteps.length < requiredCoverage) {
      return true;
    }

    if (countReferenceCoverage(referenceSteps, currentSteps) < requiredCoverage) {
      return true;
    }

    if (!hasMeaningfulOverlap(outline, currentSteps)) {
      return true;
    }
  }

  if (outline.stageKey === "think" && outline.stageSubtype === "thinkTask") {
    const currentPractice = content.contentBlocks.find(
      (block): block is Extract<SceneContentBlock, { kind: "practiceSet" }> => block.kind === "practiceSet",
    );
    const fallbackPractice = fallback.contentBlocks.find(
      (block): block is Extract<SceneContentBlock, { kind: "practiceSet" }> => block.kind === "practiceSet",
    );
    const currentTasks = currentPractice?.tasks ?? [];
    const referenceTasks = fallbackPractice?.tasks?.length ? fallbackPractice.tasks : outline.mustInclude;
    const requiredCoverage = Math.min(2, Math.max(1, referenceTasks.length));

    if (!currentPractice || currentTasks.length < requiredCoverage) {
      return true;
    }

    if (countReferenceCoverage(referenceTasks, currentTasks) < requiredCoverage) {
      return true;
    }

    if (referenceTasks.length >= 2 && countCandidateCoverage(referenceTasks, currentTasks) < 2) {
      return true;
    }

    if (currentTasks.some((item) => /根据.*填写|结合.*完成|小组内交流答案|按照教案要求/u.test(item))) {
      return true;
    }
  }

  return false;
}

function normalizeParsedContent(parsed: SceneContent, outline: SceneOutline, lessonPlanContext: LessonPlanContext): SceneContent {
  const normalized: SceneContent = {
    sceneId: parsed.sceneId || outline.sceneId,
    order: parsed.order || outline.order,
    title: sanitizeTitle(parsed.title, outline.title),
    sceneType: parsed.sceneType || outline.sceneType,
    scenePedagogy: parsed.scenePedagogy || outline.scenePedagogy,
    narration: sanitizeNarration(parsed.narration, outline),
    visualSpec: parsed.visualSpec || outline.visualSpec,
    contentBlocks: Array.isArray(parsed.contentBlocks) ? parsed.contentBlocks : [],
    elements: Array.isArray(parsed.elements) ? parsed.elements : [],
    evidenceIds: parsed.evidenceIds?.length ? parsed.evidenceIds : outline.evidenceIds,
    data: {
      templateId: coerceTemplateId(parsed.data?.templateId),
      layoutMode: "freeform",
      layoutProfile: "default",
      stageKey: outline.stageKey,
      stageSubtype: outline.stageSubtype,
      layoutWarnings: Array.isArray(parsed.data?.layoutWarnings) ? parsed.data.layoutWarnings : [],
    },
    trace: {
      sources: parsed.trace?.sources?.length ? parsed.trace.sources : buildTraceSources(outline, lessonPlanContext),
      priorityDecision: parsed.trace?.priorityDecision ?? "lessonPlan",
    },
  };

  const withElements = {
    ...normalized,
    elements: ensureElements(normalized, outline, lessonPlanContext),
  };

  if (outline.stageKey === "think") {
    const visibleLines = extractVisibleLinesFromBlocks(withElements.contentBlocks);
    if (!hasMeaningfulOverlap(outline, visibleLines)) {
      return buildFallbackSceneContent({ outline, lessonPlanContext });
    }
  }

  if (shouldForceLessonPlanFallback(withElements, outline, lessonPlanContext)) {
    return buildFallbackSceneContent({ outline, lessonPlanContext });
  }

  return withElements;
}

function normalizeLooseContent(
  parsed: z.infer<typeof looseSceneContentSchema>,
  outline: SceneOutline,
  lessonPlanContext: LessonPlanContext,
): SceneContent {
  const normalized: SceneContent = {
    sceneId: parsed.sceneId || outline.sceneId,
    order: parsed.order || outline.order,
    title: sanitizeTitle(parsed.title ?? "", outline.title),
    sceneType: outline.sceneType,
    scenePedagogy: outline.scenePedagogy,
    narration: sanitizeNarration(parsed.narration, outline),
    visualSpec: outline.visualSpec,
    contentBlocks: [],
    elements: Array.isArray(parsed.elements) ? (parsed.elements as SceneElement[]) : [],
    evidenceIds: parsed.evidenceIds?.length ? parsed.evidenceIds : outline.evidenceIds,
    data: {
      templateId: coerceTemplateId(parsed.data?.templateId),
      layoutMode: "freeform",
      layoutProfile: "default",
      stageKey: outline.stageKey,
      stageSubtype: outline.stageSubtype,
      layoutWarnings: Array.isArray(parsed.data?.layoutWarnings) ? parsed.data.layoutWarnings : ["looseContentRecovery"],
    },
    trace: {
      sources: buildTraceSources(outline, lessonPlanContext),
      priorityDecision: "lessonPlan",
    },
  };

  const withElements = {
    ...normalized,
    elements: ensureElements(normalized, outline, lessonPlanContext),
  };

  if (outline.stageKey === "think") {
    const visibleLines = extractVisibleLinesFromBlocks(withElements.contentBlocks);
    if (!hasMeaningfulOverlap(outline, visibleLines)) {
      return buildFallbackSceneContent({ outline, lessonPlanContext });
    }
  }

  if (shouldForceLessonPlanFallback(withElements, outline, lessonPlanContext)) {
    return buildFallbackSceneContent({ outline, lessonPlanContext });
  }

  return withElements;
}

function classifyContentError(error: unknown, model: string) {
  const profile = getModelProfile(model);
  const message = error instanceof Error ? error.message : String(error);

  if (/current user api does not support http call/i.test(message)) {
    return "unsupported_interface";
  }

  if (isProviderFailure(error)) {
    return "provider_failed";
  }

  if (error instanceof AppError && error.code === errorCodes.invalidModelJson) {
    return profile.requiresStreaming ? "stream_adapter_parse_failed" : "invalid_model_json";
  }

  return "invalid_or_incomplete_content";
}

export async function generateSceneContent(params: {
  outline: SceneOutline;
  selection: TeachingSelection;
  lessonPlanContext: LessonPlanContext;
  conflicts: ConflictRecord[];
  generationConfig: GenerationConfig;
  providerCredentials?: ProviderCredentials;
  logger: TaskLogger;
}) {
  const systemPrompt = buildContentSystemPrompt();
  const userPrompt = buildContentUserPrompt({
    selection: params.selection,
    lessonPlanContext: params.lessonPlanContext,
    conflicts: params.conflicts,
    outline: params.outline,
  });
  const profile = getModelProfile(params.generationConfig.contentModel);

  let parsed: SceneContent | null = null;
  let lastError: unknown;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const raw = await generateStructuredText({
        stage: "content",
        model: params.generationConfig.contentModel,
        systemPrompt,
        userPrompt,
        providerCredentials: params.providerCredentials,
        logger: params.logger,
      });

      try {
        const repaired = parseAndRepairJson(raw, sceneContentSchema, "content") as SceneContent;
        parsed = normalizeParsedContent(repaired, params.outline, params.lessonPlanContext);
      } catch {
        const repairedLoose = parseAndRepairJson(raw, looseSceneContentSchema, "content-loose");
        parsed = normalizeLooseContent(repairedLoose, params.outline, params.lessonPlanContext);
      }
      break;
    } catch (error) {
      lastError = error;
      const errorKind = classifyContentError(error, params.generationConfig.contentModel);

      if (!isNonRetryableProviderFailure(error) && attempt < 3) {
        params.logger.warn("content", `第 ${params.outline.order} 页内容生成失败，准备重试`, {
          sceneId: params.outline.sceneId,
          attempt,
          error: error instanceof Error ? error.message : String(error),
          errorKind,
          model: params.generationConfig.contentModel,
          interfaceMode: profile.interfaceMode,
          modelMode: profile.mode,
        });
      }

      if (isNonRetryableProviderFailure(error)) {
        break;
      }
    }
  }

  if (!parsed) {
    const errorKind = classifyContentError(lastError, params.generationConfig.contentModel);

    if (isProviderFailure(lastError)) {
      params.logger.error("content", `第 ${params.outline.order} 页内容生成失败`, {
        sceneId: params.outline.sceneId,
        error: lastError instanceof Error ? lastError.message : String(lastError),
        model: params.generationConfig.contentModel,
        errorKind,
        interfaceMode: profile.interfaceMode,
        modelMode: profile.mode,
      });
      throw new AppError(
        errorCodes.aiGenerationFailed,
        formatModelFailureMessage({
          stageLabel: `第 ${params.outline.order} 页内容`,
          model: params.generationConfig.contentModel,
          error: lastError,
        }),
        502,
      );
    }

    params.logger.warn("content", `第 ${params.outline.order} 页内容回退为直接版式`, {
      sceneId: params.outline.sceneId,
      error: lastError instanceof Error ? lastError.message : String(lastError),
      errorKind,
      model: params.generationConfig.contentModel,
      interfaceMode: profile.interfaceMode,
      modelMode: profile.mode,
    });
    parsed = buildFallbackSceneContent({
      outline: params.outline,
      lessonPlanContext: params.lessonPlanContext,
    });
  }

  params.logger.info("content", "页面内容生成完成", {
    sceneId: parsed.sceneId,
    elementCount: parsed.elements.length,
    blockCount: parsed.contentBlocks.length,
    model: params.generationConfig.contentModel,
    interfaceMode: profile.interfaceMode,
    modelMode: profile.mode,
  });
  return parsed;
}
