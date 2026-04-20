import { z } from "zod";
import { generateStructuredText } from "../ai/client";
import { formatModelFailureMessage, isProviderFailure } from "../ai/failure";
import { getModelProfile } from "../ai/models";
import { AppError, errorCodes } from "../errors";
import { parseAndRepairJson } from "../json/repair";
import { TaskLogger } from "../logger";
import { buildOutlinesSystemPrompt, buildOutlinesUserPrompt } from "../prompts/outlines";
import { buildDeterministicOutlines, outlineQualityIssues, resolveTemplateId, sanitizeSceneTitle } from "./teaching";
import {
  ConflictRecord,
  GenerationConfig,
  LessonPlanContext,
  ProviderCredentials,
  SceneOutline,
  TeachingSelection,
  sceneOutlineSchema,
} from "../types";

const outlinesResponseSchema = z.object({
  outlines: z.array(sceneOutlineSchema),
});

function normalizeOutline(outline: SceneOutline, index: number, lessonPlanContext: LessonPlanContext): SceneOutline {
  const fallback = buildDeterministicOutlines(
    {
      subject: lessonPlanContext.subjectHints[0] ?? "通用课程",
      gradeStage: "通用年级",
      textbookVersion: "通用版本",
      chapter: lessonPlanContext.lessonTitle || lessonPlanContext.summary,
      lessonHours: "第1课时",
      lessonType: "新授课",
      language: "zh-CN",
      pageRange: { min: 6, max: 8 },
      pageTypeDistribution: { lecture: 3, example: 1, practice: 1, summary: 1 },
    },
    lessonPlanContext,
  )[index];

  return {
    ...outline,
    sceneId: outline.sceneId || `scene_${index + 1}`,
    order: index + 1,
    title: sanitizeSceneTitle(outline.title, fallback?.title ?? `第 ${index + 1} 页`),
    stageKey: outline.stageKey ?? fallback?.stageKey,
    stageLabel: outline.stageLabel ?? fallback?.stageLabel ?? "",
    stageOrder: outline.stageOrder ?? fallback?.stageOrder ?? 1,
    stageSubtype: outline.stageSubtype ?? fallback?.stageSubtype ?? "",
    sourceStrictness: outline.sourceStrictness ?? fallback?.sourceStrictness ?? "normal",
    teachingGoal: outline.teachingGoal ?? fallback?.teachingGoal ?? "",
    pageIntent: outline.pageIntent ?? fallback?.pageIntent ?? "",
    keyPoints: (outline.keyPoints?.length ? outline.keyPoints : fallback?.keyPoints) ?? [],
    mustInclude: (outline.mustInclude?.length ? outline.mustInclude : fallback?.mustInclude) ?? [],
    suggestedAssets: outline.suggestedAssets ?? fallback?.suggestedAssets ?? [],
    recommendedVisual: outline.recommendedVisual ?? outline.visualSpec,
    layoutHint:
      outline.layoutHint ||
      resolveTemplateId({
        scenePedagogy: outline.scenePedagogy,
        stageKey: outline.stageKey ?? fallback?.stageKey,
        stageSubtype: outline.stageSubtype ?? fallback?.stageSubtype,
      }),
    evidenceIds:
      outline.evidenceIds.length > 0
        ? [...outline.evidenceIds]
        : lessonPlanContext.evidenceChunks.slice(index, index + 2).map((chunk) => chunk.id),
  };
}

function hasRequiredPedagogies(outlines: SceneOutline[]) {
  if (outlines.some((outline) => outline.stageKey)) {
    const sequence = Array.from(new Set(outlines.map((outline) => outline.stageKey).filter(Boolean)));
    return ["guide", "think", "discuss", "present", "evaluate", "check"].every((item) => sequence.includes(item as never));
  }

  const pedagogies = new Set(outlines.map((outline) => outline.scenePedagogy));
  return ["intro", "objective", "exampleWorked", "practice", "summary"].every((item) =>
    pedagogies.has(item as SceneOutline["scenePedagogy"]),
  );
}

function hasEnoughDensePages(outlines: SceneOutline[]) {
  return outlines.filter((outline) => {
    const title = String(outline.title ?? "");
    const lowInfoTitle =
      /^(基础感知|合作讨论|展示交流|课堂评价|当堂检测|学习目标)$/u.test(title) &&
      !/[：:]/.test(title);
    const visiblePointCount = (outline.keyPoints?.length ?? 0) + (outline.mustInclude?.length ?? 0);
    return !lowInfoTitle && visiblePointCount >= 3;
  }).length >= Math.max(5, Math.floor(outlines.length * 0.7));
}

function classifyOutlineError(error: unknown, model: string) {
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

  return "semantic_validation_failed";
}

export async function generateOutlines(params: {
  selection: TeachingSelection;
  lessonPlanContext: LessonPlanContext;
  conflicts: ConflictRecord[];
  generationConfig: GenerationConfig;
  providerCredentials?: ProviderCredentials;
  logger: TaskLogger;
}) {
  const deterministic = buildDeterministicOutlines(params.selection, params.lessonPlanContext);
  const profile = getModelProfile(params.generationConfig.outlinesModel);

  if (params.lessonPlanContext.lessonFlowMode === "6plus1") {
    params.logger.info("outlines", "6+1 lesson flow detected; using deterministic stage-driven outlines.", {
      count: deterministic.length,
      mode: "deterministic-6plus1",
      model: params.generationConfig.outlinesModel,
      interfaceMode: profile.interfaceMode,
      modelMode: profile.mode,
    });
    return deterministic;
  }

  try {
    const raw = await generateStructuredText({
      stage: "outlines",
      model: params.generationConfig.outlinesModel,
      systemPrompt: buildOutlinesSystemPrompt(),
      userPrompt: buildOutlinesUserPrompt({
        selection: params.selection,
        lessonPlanContext: params.lessonPlanContext,
        conflicts: params.conflicts,
      }),
      providerCredentials: params.providerCredentials,
      logger: params.logger,
      });

    const parsed = parseAndRepairJson(raw, outlinesResponseSchema, "outlines") as { outlines: SceneOutline[] };
    const normalized = parsed.outlines.map((outline, index) => normalizeOutline(outline, index, params.lessonPlanContext));
    const issues = outlineQualityIssues(normalized, params.selection);

    if (normalized.length >= 9 && hasRequiredPedagogies(normalized) && hasEnoughDensePages(normalized) && issues.length === 0) {
      params.logger.info("outlines", "Outlines generated.", {
        count: normalized.length,
        mode: "ai-normalized",
        model: params.generationConfig.outlinesModel,
        interfaceMode: profile.interfaceMode,
        modelMode: profile.mode,
      });
      return normalized;
    }

    params.logger.warn("outlines", "AI outlines missed classroom quality gates; using deterministic teaching deck.", {
      count: normalized.length,
      issues,
      densePages: hasEnoughDensePages(normalized),
      lessonFlowMode: params.lessonPlanContext.lessonFlowMode,
      errorKind: "classroom_quality_failed",
      model: params.generationConfig.outlinesModel,
      interfaceMode: profile.interfaceMode,
      modelMode: profile.mode,
    });
  } catch (error) {
    const errorKind = classifyOutlineError(error, params.generationConfig.outlinesModel);

    if (isProviderFailure(error)) {
      params.logger.error("outlines", "Outline generation aborted because the model provider failed.", {
        error: error instanceof Error ? error.message : String(error),
        model: params.generationConfig.outlinesModel,
        errorKind,
        interfaceMode: profile.interfaceMode,
        modelMode: profile.mode,
      });
      throw new AppError(
        errorCodes.aiGenerationFailed,
        formatModelFailureMessage({
          stageLabel: "大纲",
          model: params.generationConfig.outlinesModel,
          error,
        }),
        502,
        {
          model: params.generationConfig.outlinesModel,
          stage: "outlines",
          errorKind,
          interfaceMode: profile.interfaceMode,
          modelMode: profile.mode,
        },
      );
    }

    if (profile.mode === "experimental" && errorKind === "stream_adapter_parse_failed") {
      params.logger.error("outlines", "Experimental outline model returned invalid structured output.", {
        error: error instanceof Error ? error.message : String(error),
        model: params.generationConfig.outlinesModel,
        errorKind,
        interfaceMode: profile.interfaceMode,
        modelMode: profile.mode,
      });
      throw new AppError(
        errorCodes.invalidModelJson,
        `实验兼容模型 ${params.generationConfig.outlinesModel} 在大纲阶段结构化输出失败，请改用稳定推荐模型后重试。`,
        502,
        {
          model: params.generationConfig.outlinesModel,
          stage: "outlines",
          errorKind,
          interfaceMode: profile.interfaceMode,
          modelMode: profile.mode,
        },
      );
    }

    params.logger.warn("outlines", "Outline generation fell back to deterministic teaching deck.", {
      error: error instanceof Error ? error.message : String(error),
      errorKind,
      model: params.generationConfig.outlinesModel,
      interfaceMode: profile.interfaceMode,
      modelMode: profile.mode,
    });
  }

  params.logger.info("outlines", "Outlines generated.", {
    count: deterministic.length,
    mode: "deterministic",
    model: params.generationConfig.outlinesModel,
    interfaceMode: profile.interfaceMode,
    modelMode: profile.mode,
  });
  return deterministic;
}
