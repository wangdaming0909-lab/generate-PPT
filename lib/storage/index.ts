import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AppError, errorCodes } from "../errors";
import { GenerationLogEntry } from "../types";

const rootDir = path.join(process.cwd(), "artifacts");
const uploadDir = path.join(rootDir, "uploads");

export function getTaskDir(taskId: string) {
  return path.join(rootDir, taskId);
}

export async function ensureDir(dirPath: string) {
  await mkdir(dirPath, { recursive: true });
}

export async function saveTaskArtifact(taskId: string, fileName: string, content: Buffer | string) {
  const targetDir = getTaskDir(taskId);
  await ensureDir(targetDir);
  const targetPath = path.join(targetDir, fileName);
  await writeFile(targetPath, content);
  return targetPath;
}

export async function saveJsonArtifact(taskId: string, fileName: string, value: unknown) {
  return saveTaskArtifact(taskId, fileName, JSON.stringify(value, null, 2));
}

export async function saveLogs(taskId: string, entries: GenerationLogEntry[]) {
  const ndjson = entries.map((entry) => JSON.stringify(entry)).join("\n");
  return saveTaskArtifact(taskId, "logs.ndjson", ndjson);
}

export async function saveUploadedFile(fileName: string, content: Buffer) {
  await ensureDir(uploadDir);
  const fileId = `${Date.now()}_${fileName.replace(/[^\w.-]+/g, "_")}`;
  const targetPath = path.join(uploadDir, fileId);
  await writeFile(targetPath, content);
  return { fileId, targetPath };
}

export async function loadUploadedFile(fileId: string) {
  const targetPath = path.join(uploadDir, fileId);
  try {
    const content = await readFile(targetPath);
    return { targetPath, content };
  } catch {
    throw new AppError(errorCodes.artifactNotFound, "上传文件不存在。", 404, { fileId });
  }
}
