import { AppError, errorCodes } from "../errors";

const nonRetryableProviderPatterns = [
  /current user api does not support http call/i,
  /free tier/i,
  /quota/i,
  /insufficient/i,
  /permission denied/i,
  /unauthorized/i,
  /not found the model/i,
  /model .* does not exist/i,
  /no such model/i,
  /缺少 api 配置/i,
  /\b401\b/,
  /\b403\b/,
  /\b404\b/,
];

const retryableProviderPatterns = [
  /request limit/i,
  /rate limit/i,
  /too many requests/i,
  /timed out/i,
  /timeout/i,
  /network/i,
  /\b429\b/,
  /\b500\b/,
  /\b502\b/,
  /\b503\b/,
  /\b504\b/,
];

export type ModelFailureKind = "nonRetryableProvider" | "retryableProvider" | "other";

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function classifyModelFailure(error: unknown): ModelFailureKind {
  const message = getErrorMessage(error);

  if (nonRetryableProviderPatterns.some((pattern) => pattern.test(message))) {
    return "nonRetryableProvider";
  }

  if (retryableProviderPatterns.some((pattern) => pattern.test(message))) {
    return "retryableProvider";
  }

  if (error instanceof AppError && error.code === errorCodes.aiGenerationFailed) {
    return "retryableProvider";
  }

  return "other";
}

export function isProviderFailure(error: unknown) {
  return classifyModelFailure(error) !== "other";
}

export function isNonRetryableProviderFailure(error: unknown) {
  return classifyModelFailure(error) === "nonRetryableProvider";
}

export function formatModelFailureMessage(params: {
  stageLabel: string;
  model: string;
  error: unknown;
}) {
  const detail = getErrorMessage(params.error);
  return `${params.stageLabel}模型调用失败（${params.model}）：${detail}。本次未使用兜底 PPT，请检查模型权限、额度或接口配置。`;
}
