import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { AppError, errorCodes } from "../../../../../../lib/errors";
import { getTaskDir } from "../../../../../../lib/storage";

function contentTypeFor(name: string) {
  if (name.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  if (name.endsWith(".pptx")) {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (name.endsWith(".ndjson")) {
    return "application/x-ndjson; charset=utf-8";
  }
  return "application/octet-stream";
}

export async function GET(_: Request, context: { params: Promise<{ id: string; name: string }> }) {
  try {
    const params = await context.params;
    const targetPath = path.join(getTaskDir(params.id), params.name);
    const file = await readFile(targetPath);
    return new NextResponse(file, {
      headers: {
        "Content-Type": contentTypeFor(params.name),
        "Content-Disposition": `inline; filename="${params.name}"`,
      },
    });
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError(errorCodes.artifactNotFound, "产物不存在。", 404, error);
    return NextResponse.json({ error: appError.message, code: appError.code }, { status: appError.status });
  }
}
