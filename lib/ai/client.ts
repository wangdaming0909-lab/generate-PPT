import OpenAI from "openai";
import { AppError, errorCodes } from "../errors";
import { TaskLogger } from "../logger";
import { buildDeterministicOutlines, buildFallbackContentBlocks } from "../pipeline/teaching";
import { LessonPlanContext, ProviderCredentials, SceneOutline, TeachingSelection } from "../types";
import { getModelProfile, type ModelProfile } from "./models";

type Stage = "outlines" | "content" | "actions";
type ProviderName = "qwen" | "kimi" | "mock";

type GenerateStructuredParams = {
  stage: Stage;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  logger: TaskLogger;
  providerCredentials?: ProviderCredentials;
};

type ProviderConfig = {
  provider: ProviderName;
  baseURL?: string;
  apiKey?: string;
  apiKeySource?: string;
};

function normalizeEnvValue(value: string | undefined) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed || /^your[_-]/i.test(trimmed) || trimmed === "undefined" || trimmed === "null") {
    return undefined;
  }
  return trimmed;
}

function pickApiKey(candidates: Array<{ name: string; value: string | undefined }>) {
  const picked = candidates.find((candidate) => normalizeEnvValue(candidate.value));
  if (!picked) {
    return {};
  }

  return {
    apiKey: normalizeEnvValue(picked.value),
    apiKeySource: picked.name,
  };
}

export function resolveProviderConfig(model: string, providerCredentials?: ProviderCredentials): ProviderConfig {
  if (model === "mock" || process.env.AI_PROVIDER_MODE === "mock") {
    return { provider: "mock" };
  }

  if (/^(qwen|qvq)/i.test(model)) {
    const key = pickApiKey([
      { name: "request.dashscopeApiKey", value: providerCredentials?.dashscopeApiKey },
      { name: "DASHSCOPE_API_KEY", value: process.env.DASHSCOPE_API_KEY },
    ]);
    return {
      provider: "qwen",
      baseURL: process.env.QWEN_BASE_URL ?? "https://dashscope.aliyuncs.com/compatible-mode/v1",
      ...key,
    };
  }

  const key = pickApiKey([
    { name: "request.kimiApiKey", value: providerCredentials?.kimiApiKey },
    { name: "KIMI_API_KEY", value: process.env.KIMI_API_KEY },
  ]);
  return {
    provider: "kimi",
    baseURL: process.env.KIMI_BASE_URL ?? "https://api.moonshot.cn/v1",
    ...key,
  };
}

function buildMockResponse(stage: Stage, userPrompt: string) {
  const payload = JSON.parse(userPrompt) as Record<string, unknown>;
  const selection = (payload.selection as TeachingSelection | undefined) ?? {
    subject: "Course",
    gradeStage: "General Grade",
    textbookVersion: "General Version",
    chapter: "Chapter",
    lessonHours: "Lesson 1",
    lessonType: "New Lesson",
    language: "zh-CN",
    pageRange: { min: 6, max: 8 },
    pageTypeDistribution: { lecture: 3, example: 1, practice: 1, summary: 1 },
  };
  const lessonPlanContext = ((payload.lessonPlanContext as LessonPlanContext | undefined) ?? {
    sourceType: "text",
    lessonTitle: selection.chapter,
    rawText: selection.chapter,
    normalizedText: selection.chapter,
    summary: selection.chapter,
    subjectHints: [selection.subject],
    teachingObjectives: [selection.chapter],
    keyPoints: [selection.chapter],
    difficultPoints: [],
    teachingFlow: [selection.chapter],
    teachingStages: [selection.chapter],
    blackboardDesign: [],
    examplesAndExercises: [],
    classroomQuestions: [],
    teacherTips: [],
    evidenceChunks: [
      {
        id: "lp_001",
        heading: selection.chapter,
        content: selection.chapter,
        summary: selection.chapter,
        keywords: [selection.chapter],
      },
    ],
  }) as LessonPlanContext;
  const actionScene = (payload.scene as { sceneId: string } | undefined) ?? { sceneId: "scene_1" };

  if (stage === "outlines") {
    const outlines = buildDeterministicOutlines(selection, lessonPlanContext);
    return JSON.stringify({ outlines });
  }

  if (stage === "content") {
    const outline = payload.outline as SceneOutline;
    const fallback = buildFallbackContentBlocks(outline, lessonPlanContext);

    return JSON.stringify({
      sceneId: outline.sceneId,
      order: outline.order,
      title: outline.title,
      sceneType: outline.sceneType,
      scenePedagogy: outline.scenePedagogy,
      narration: fallback.narration,
      visualSpec: fallback.visualSpec,
      contentBlocks: fallback.contentBlocks,
      elements: [],
      evidenceIds: outline.evidenceIds,
      data: {
        templateId: outline.layoutHint,
        layoutMode: "fixedTemplate",
        layoutWarnings: [],
      },
      trace: {
        sources: outline.evidenceIds.slice(0, 2).map((id) => ({
          refType: "lessonPlan",
          refId: id,
          snippet: lessonPlanContext.evidenceChunks.find((chunk) => chunk.id === id)?.summary ?? lessonPlanContext.summary,
        })),
        priorityDecision: "lessonPlan",
      },
    });
  }

  return JSON.stringify({
    sceneId: actionScene.sceneId,
    actions: [
      {
        type: "speech",
        targetElementId: `${actionScene.sceneId}_title`,
        text: "Explain the page goal first, then guide students through the main point.",
      },
      {
        type: "spotlight",
        targetElementId: `${actionScene.sceneId}_title`,
        text: "Highlight the core question or conclusion on this slide.",
      },
    ],
  });
}

export function buildModelMessages(profile: ModelProfile, systemPrompt: string, userPrompt: string) {
  if (profile.supportsSystemPrompt) {
    return {
      mergedSystemPrompt: false,
      messages: [
        { role: "system" as const, content: systemPrompt },
        { role: "user" as const, content: userPrompt },
      ],
    };
  }

  return {
    mergedSystemPrompt: true,
    messages: [
      {
        role: "user" as const,
        content: `[SYSTEM RULES]\n${systemPrompt}\n[/SYSTEM RULES]\n\n[USER TASK]\n${userPrompt}\n[/USER TASK]`,
      },
    ],
  };
}

function extractStreamText(delta: unknown) {
  if (typeof delta === "string") {
    return delta;
  }

  if (Array.isArray(delta)) {
    return delta
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }

        if (part && typeof part === "object") {
          const text = Reflect.get(part, "text");
          if (typeof text === "string") {
            return text;
          }

          if (text && typeof text === "object") {
            const value = Reflect.get(text, "value");
            if (typeof value === "string") {
              return value;
            }
          }
        }

        return "";
      })
      .join("");
  }

  return "";
}

async function collectStreamedContent(stream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>) {
  let content = "";

  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content;
    content += extractStreamText(delta);
  }

  return content;
}

export async function generateStructuredText(params: GenerateStructuredParams) {
  const providerConfig = resolveProviderConfig(params.model, params.providerCredentials);
  const profile = getModelProfile(params.model);

  params.logger.info("ai", `Starting ${params.stage} model call.`, {
    model: params.model,
    provider: providerConfig.provider,
    apiKeySource: providerConfig.apiKeySource,
    interfaceMode: profile.interfaceMode,
    modelMode: profile.mode,
  });

  if (providerConfig.provider === "mock") {
    return buildMockResponse(params.stage, params.userPrompt);
  }

  if (!providerConfig.apiKey || !providerConfig.baseURL) {
    throw new AppError(
      errorCodes.aiGenerationFailed,
      `Model ${params.model} is missing API configuration. Provide a page-level API key or set the matching environment variable.`,
      500,
    );
  }

  try {
    const client = new OpenAI({
      apiKey: providerConfig.apiKey,
      baseURL: providerConfig.baseURL,
    });
    const messageConfig = buildModelMessages(profile, params.systemPrompt, params.userPrompt);

    if (messageConfig.mergedSystemPrompt) {
      params.logger.warn("ai", "System prompt merged into user prompt for this model.", {
        model: params.model,
        interfaceMode: profile.interfaceMode,
        modelMode: profile.mode,
      });
    }

    if (profile.requiresStreaming) {
      const stream = await client.chat.completions.create({
        model: params.model,
        temperature: 0.3,
        messages: messageConfig.messages,
        stream: true,
      });
      const content = await collectStreamedContent(stream);

      if (!content.trim()) {
        throw new AppError(errorCodes.aiGenerationFailed, "Model stream returned empty content.", 500, {
          model: params.model,
          stage: params.stage,
          interfaceMode: profile.interfaceMode,
        });
      }

      return content;
    }

    const useJsonObjectResponseFormat = profile.supportsJsonObject && params.stage !== "content";

    const response = await client.chat.completions.create({
      model: params.model,
      temperature: 0.3,
      messages: messageConfig.messages,
      ...(useJsonObjectResponseFormat ? { response_format: { type: "json_object" as const } } : {}),
    });

    const content = response.choices[0]?.message?.content;
    if (!content) {
      throw new AppError(errorCodes.aiGenerationFailed, "Model returned no content.", 500, {
        model: params.model,
        interfaceMode: profile.interfaceMode,
      });
    }

    return content;
  } catch (error) {
    throw new AppError(
      errorCodes.aiGenerationFailed,
      error instanceof Error ? error.message : "Model call failed.",
      500,
      {
        model: params.model,
        stage: params.stage,
        interfaceMode: profile.interfaceMode,
        modelMode: profile.mode,
      },
    );
  }
}
