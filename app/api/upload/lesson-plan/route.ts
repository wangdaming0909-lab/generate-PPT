import path from "node:path";
import { NextResponse } from "next/server";
import { AppError, errorCodes } from "../../../../lib/errors";
import { extractLessonPlanContext } from "../../../../lib/lesson-plan/extract";
import { saveUploadedFile } from "../../../../lib/storage";
import { uploadLessonPlanResponseSchema } from "../../../../lib/types";

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new AppError(errorCodes.invalidRequest, "请上传教案文件。", 400);
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const { fileId, targetPath } = await saveUploadedFile(file.name, bytes);
    const lessonPlanContext = await extractLessonPlanContext({
      filePath: targetPath,
      fileName: file.name,
    });

    const payload = uploadLessonPlanResponseSchema.parse({
      fileId,
      fileName: path.basename(file.name),
      extractedText: lessonPlanContext.normalizedText,
      summary: lessonPlanContext.summary,
      paragraphCount: lessonPlanContext.evidenceChunks.length,
    });

    return NextResponse.json(payload);
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError(errorCodes.lessonPlanParseFailed, "教案上传解析失败。", 500, error);
    return NextResponse.json(
      {
        error: appError.message,
        code: appError.code,
      },
      { status: appError.status },
    );
  }
}
