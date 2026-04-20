import { createHash, randomUUID } from "node:crypto";

export function createTaskId() {
  return `task_${Date.now()}_${randomUUID().slice(0, 8)}`;
}

function truncateAtSentenceBoundary(value: string, maxLength: number) {
  if (value.length <= maxLength) {
    return value;
  }

  const visible = value.slice(0, maxLength + 1);
  const hardBoundary = Math.max(
    visible.lastIndexOf("。"),
    visible.lastIndexOf("！"),
    visible.lastIndexOf("？"),
    visible.lastIndexOf(";"),
    visible.lastIndexOf("；"),
    visible.lastIndexOf("!"),
    visible.lastIndexOf("?"),
  );
  if (hardBoundary >= Math.floor(maxLength * 0.55)) {
    return visible.slice(0, hardBoundary + 1).trim();
  }

  const softBoundary = Math.max(visible.lastIndexOf("\n"), visible.lastIndexOf("，"), visible.lastIndexOf(","), visible.lastIndexOf(" "));
  if (softBoundary >= Math.floor(maxLength * 0.75)) {
    return visible.slice(0, softBoundary).trim();
  }

  return `${value.slice(0, maxLength).trim()}...`;
}

export function summarizeText(value: string, maxLength = 180) {
  return truncateAtSentenceBoundary(value, maxLength);
}

export function stableId(prefix: string, input: string) {
  return `${prefix}_${createHash("sha1").update(input).digest("hex").slice(0, 10)}`;
}

export function cleanText(value: string) {
  return value.replace(/\r/g, "").replace(/\t/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export function splitParagraphs(value: string) {
  return cleanText(value)
    .split(/\n{1,2}/)
    .map((item) => item.trim())
    .filter(Boolean);
}
