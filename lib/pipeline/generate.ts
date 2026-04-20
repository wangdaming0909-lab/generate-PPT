import path from "node:path";
import { getModelWarnings } from "../ai/models";
import { AppError, errorCodes } from "../errors";
import { extractLessonPlanContext } from "../lesson-plan/extract";
import { TaskLogger } from "../logger";
import { generateSceneActions } from "./actions";
import { composeSceneDocument } from "./compose";
import { applyPriorityPolicy, detectConflicts } from "./conflicts";
import { generateSceneContent } from "./content";
import { materializeSceneImages } from "./images";
import { applyFixedTemplateLayout } from "./layout";
import { generateOutlines } from "./outlines";
import { normalizeSceneDocumentForTeaching } from "./quality";
import { exportSceneDocumentToPptx } from "../ppt/export";
import { ensureDir, getTaskDir, loadUploadedFile, saveJsonArtifact, saveLogs } from "../storage";
import { GenerateRequest, GenerateResponse, generateRequestSchema } from "../types";
import { createTaskId } from "../utils";

let envLoaded = false;

async function ensureLocalEnvLoaded() {
  if (envLoaded) {
    return;
  }

  envLoaded = true;
  const envPath = path.join(process.cwd(), ".env.local");

  try {
    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }

      const eq = trimmed.indexOf("=");
      if (eq <= 0) {
        continue;
      }

      const key = trimmed.slice(0, eq).trim();
      if (!key || process.env[key]) {
        continue;
      }

      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch {
    // Missing .env.local is acceptable.
  }
}

function redactProviderCredentials(request: GenerateRequest): GenerateRequest {
  if (!request.providerCredentials) {
    return request;
  }

  return {
    ...request,
    providerCredentials: {
      ...(request.providerCredentials.dashscopeApiKey ? { dashscopeApiKey: "[REDACTED]" } : {}),
      ...(request.providerCredentials.kimiApiKey ? { kimiApiKey: "[REDACTED]" } : {}),
    },
  };
}

export async function runGeneration(requestInput: GenerateRequest): Promise<GenerateResponse> {
  await ensureLocalEnvLoaded();
  const request = generateRequestSchema.parse(requestInput);
  const taskId = createTaskId();
  const taskDir = getTaskDir(taskId);
  const logger = new TaskLogger();

  try {
    logger.info("request", "收到生成请求", {
      generateActions: request.generateActions,
      generateImages: request.generateImages,
      subject: request.selection.subject,
    });
    const modelWarnings = getModelWarnings([
      request.generationConfig.outlinesModel,
      request.generationConfig.contentModel,
      request.generationConfig.actionsModel,
    ]);
    if (modelWarnings.length > 0) {
      logger.warn("request", "本次使用了实验兼容模型。", {
        modelWarnings,
      });
    }

    let filePath: string | undefined;
    let fileName: string | undefined;

    if (request.fileId) {
      const uploaded = await loadUploadedFile(request.fileId);
      filePath = uploaded.targetPath;
      fileName = request.fileId;
      logger.info("upload", "读取已上传教案文件", { fileId: request.fileId });
    }

    logger.info("lesson-plan", "开始解析教案");
    const lessonPlanContext = await extractLessonPlanContext({ filePath, fileName, lessonPlanText: request.lessonPlanText });
    logger.info("lesson-plan", "教案解析完成", {
      paragraphCount: lessonPlanContext.evidenceChunks.length,
      sourceType: lessonPlanContext.sourceType,
    });

    const conflicts = detectConflicts(request.selection, lessonPlanContext);
    logger.info("conflicts", "冲突检测完成", { count: conflicts.length });
    const effectiveSelection = applyPriorityPolicy(request.selection, conflicts);

    logger.info("outlines", "开始生成大纲");
    const outlines = await generateOutlines({
      selection: effectiveSelection,
      lessonPlanContext,
      conflicts,
      generationConfig: request.generationConfig,
      providerCredentials: request.providerCredentials,
      logger,
    });

    if (!outlines.length) {
      throw new AppError(errorCodes.aiGenerationFailed, "大纲生成结果为空。", 500);
    }

    const sceneContents = [];
    logger.info("content", "开始逐页生成页面内容", { total: outlines.length });
    for (const outline of outlines) {
      logger.info("content", `正在生成第 ${outline.order} 页内容`, { sceneId: outline.sceneId, title: outline.title });
      const content = await generateSceneContent({
        outline,
        selection: effectiveSelection,
        lessonPlanContext,
        conflicts,
        generationConfig: request.generationConfig,
        providerCredentials: request.providerCredentials,
        logger,
      });
      sceneContents.push(content);
    }

    const sceneActions = [];
    if (request.generateActions) {
      logger.info("actions", "开始生成讲解动作", { total: sceneContents.length });
      for (const sceneContent of sceneContents) {
        logger.info("actions", `正在生成第 ${sceneContent.order} 页动作`, { sceneId: sceneContent.sceneId });
        sceneActions.push(
          await generateSceneActions({
            sceneContent,
            lessonPlanContext,
            generationConfig: request.generationConfig,
            providerCredentials: request.providerCredentials,
            logger,
          }),
        );
      }
    }

    let sceneDocument = composeSceneDocument({
      taskId,
      selection: effectiveSelection,
      lessonPlanContext,
      conflicts,
      sceneContents,
      sceneActions,
    });

    const qualityResult = normalizeSceneDocumentForTeaching(sceneDocument, logger);
    sceneDocument = qualityResult.sceneDocument;

    const layoutResult = applyFixedTemplateLayout(sceneDocument, logger);
    sceneDocument = layoutResult.sceneDocument;

    await ensureDir(taskDir);

    if (request.generateImages) {
      logger.info("images", "开始处理页面配图", { totalScenes: sceneDocument.scenes.length });
      sceneDocument = await materializeSceneImages({
        taskId,
        taskDir,
        sceneDocument,
        lessonPlanContext,
        generationConfig: request.generationConfig,
        logger,
      });
    }

    await saveJsonArtifact(taskId, "request.json", redactProviderCredentials(request));
    await saveJsonArtifact(taskId, "lesson-plan.json", lessonPlanContext);
    await saveJsonArtifact(taskId, "outlines.json", outlines);
    await saveJsonArtifact(taskId, "scene.json", sceneDocument);

    const pptxPath = path.join(taskDir, "result.pptx");
    await exportSceneDocumentToPptx(sceneDocument, pptxPath);
    logger.info("ppt", "PPTX 导出完成", { pptxPath });
    await saveLogs(taskId, logger.toJSON());

    return {
      taskId,
      sceneDocument,
      conflicts,
      logs: logger.toJSON(),
      modelWarnings,
      artifactUrls: {
        scene: `/api/tasks/${taskId}/artifacts/scene.json`,
        outlines: `/api/tasks/${taskId}/artifacts/outlines.json`,
        pptx: `/api/tasks/${taskId}/artifacts/result.pptx`,
        logs: `/api/tasks/${taskId}/artifacts/logs.ndjson`,
        lessonPlan: `/api/tasks/${taskId}/artifacts/lesson-plan.json`,
        assetsDir: `/artifacts/${taskId}/assets`,
      },
    };
  } catch (error) {
    logger.error("request", "生成任务失败", {
      error: error instanceof Error ? error.message : String(error),
    });
    await ensureDir(taskDir);
    await saveLogs(taskId, logger.toJSON());
    throw error;
  }
}
