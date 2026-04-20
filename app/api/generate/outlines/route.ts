import { NextResponse } from "next/server";
import { AppError, errorCodes } from "../../../../lib/errors";
import { extractLessonPlanContext } from "../../../../lib/lesson-plan/extract";
import { TaskLogger } from "../../../../lib/logger";
import { applyPriorityPolicy, detectConflicts } from "../../../../lib/pipeline/conflicts";
import { generateOutlines } from "../../../../lib/pipeline/outlines";
import { generateRequestSchema } from "../../../../lib/types";

export async function POST(request: Request) {
  try {
    const body = generateRequestSchema.parse(await request.json());
    const logger = new TaskLogger();
    const lessonPlanContext = await extractLessonPlanContext({
      lessonPlanText: body.lessonPlanText,
    });
    const conflicts = detectConflicts(body.selection, lessonPlanContext);
    const selection = applyPriorityPolicy(body.selection, conflicts);
    const outlines = await generateOutlines({
      selection,
      lessonPlanContext,
      conflicts,
      generationConfig: body.generationConfig,
      logger,
    });

    return NextResponse.json({
      outlines,
      conflicts,
      logs: logger.toJSON(),
    });
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError(errorCodes.aiGenerationFailed, "大纲生成失败。", 500, error);
    return NextResponse.json({ error: appError.message, code: appError.code }, { status: appError.status });
  }
}
