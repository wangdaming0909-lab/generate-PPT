import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, errorCodes } from "../../../../lib/errors";
import { extractLessonPlanContext } from "../../../../lib/lesson-plan/extract";
import { TaskLogger } from "../../../../lib/logger";
import { applyPriorityPolicy, detectConflicts } from "../../../../lib/pipeline/conflicts";
import { generateSceneContent } from "../../../../lib/pipeline/content";
import { sceneOutlineSchema, teachingSelectionSchema, generationConfigSchema } from "../../../../lib/types";

const requestSchema = z.object({
  selection: teachingSelectionSchema,
  lessonPlanText: z.string().min(1),
  outline: sceneOutlineSchema,
  generationConfig: generationConfigSchema,
});

export async function POST(request: Request) {
  try {
    const body = requestSchema.parse(await request.json());
    const logger = new TaskLogger();
    const lessonPlanContext = await extractLessonPlanContext({
      lessonPlanText: body.lessonPlanText,
    });
    const conflicts = detectConflicts(body.selection, lessonPlanContext);
    const selection = applyPriorityPolicy(body.selection, conflicts);
    const sceneContent = await generateSceneContent({
      outline: body.outline,
      selection,
      lessonPlanContext,
      conflicts,
      generationConfig: body.generationConfig,
      logger,
    });

    return NextResponse.json({
      sceneContent,
      conflicts,
      logs: logger.toJSON(),
    });
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError(errorCodes.aiGenerationFailed, "页面内容生成失败。", 500, error);
    return NextResponse.json({ error: appError.message, code: appError.code }, { status: appError.status });
  }
}
