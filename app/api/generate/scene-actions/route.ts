import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, errorCodes } from "../../../../lib/errors";
import { extractLessonPlanContext } from "../../../../lib/lesson-plan/extract";
import { TaskLogger } from "../../../../lib/logger";
import { generateSceneActions } from "../../../../lib/pipeline/actions";
import { generationConfigSchema, sceneContentSchema } from "../../../../lib/types";

const requestSchema = z.object({
  lessonPlanText: z.string().min(1),
  sceneContent: sceneContentSchema,
  generationConfig: generationConfigSchema,
});

export async function POST(request: Request) {
  try {
    const body = requestSchema.parse(await request.json());
    const logger = new TaskLogger();
    const lessonPlanContext = await extractLessonPlanContext({
      lessonPlanText: body.lessonPlanText,
    });
    const sceneActions = await generateSceneActions({
      sceneContent: body.sceneContent,
      lessonPlanContext,
      generationConfig: body.generationConfig,
      logger,
    });

    return NextResponse.json({
      sceneActions,
      logs: logger.toJSON(),
    });
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError(errorCodes.aiGenerationFailed, "讲解动作生成失败。", 500, error);
    return NextResponse.json({ error: appError.message, code: appError.code }, { status: appError.status });
  }
}
