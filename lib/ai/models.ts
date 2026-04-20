export type ModelMode = "stable" | "experimental";
export type InterfaceMode = "openai-json" | "openai-stream-adapter" | "dashscope-native-stream";

export type ModelProfile = {
  model: string;
  label: string;
  mode: ModelMode;
  supportsJsonObject: boolean;
  supportsSystemPrompt: boolean;
  requiresStreaming: boolean;
  recommendedForMainGeneration: boolean;
  interfaceMode: InterfaceMode;
};

type ModelOption = {
  value: string;
  label: string;
};

type ModelOptionGroup = {
  label: string;
  options: ModelOption[];
};

const stableOptionGroup: ModelOptionGroup = {
  label: "稳定推荐",
  options: [
    { value: "qwen-plus-2025-07-28", label: "Qwen Plus 2025-07-28" },
    { value: "qwen-max", label: "Qwen Max" },
    { value: "qwen-plus", label: "Qwen Plus" },
    { value: "qwen-plus-0112", label: "Qwen Plus 0112" },
    { value: "qwen-turbo", label: "Qwen Turbo" },
    { value: "qwen3.6-plus", label: "Qwen 3.6 Plus" },
    { value: "qwen3-max-preview", label: "Qwen 3 Max Preview" },
    { value: "moonshot-v1-8k", label: "Kimi 8K" },
    { value: "moonshot-v1-32k", label: "Kimi 32K" },
    { value: "mock", label: "Mock" },
  ],
};

const experimentalOptionGroup: ModelOptionGroup = {
  label: "实验兼容",
  options: [
    { value: "qvq-max-2025-03-25", label: "QVQ Max 2025-03-25" },
    { value: "qwen-vl-plus-2025-05-07", label: "Qwen VL Plus 2025-05-07" },
  ],
};

export const modelOptionGroups: ModelOptionGroup[] = [stableOptionGroup, experimentalOptionGroup];

function isExperimentalPattern(model: string) {
  return /^(qvq-|qwen-vl-|qwen3-vl-)/i.test(model) || /thinking/i.test(model);
}

export function getModelProfile(model: string): ModelProfile {
  if (model === "mock") {
    return {
      model,
      label: "Mock",
      mode: "stable",
      supportsJsonObject: true,
      supportsSystemPrompt: true,
      requiresStreaming: false,
      recommendedForMainGeneration: false,
      interfaceMode: "openai-json",
    };
  }

  if (isExperimentalPattern(model)) {
    return {
      model,
      label: model,
      mode: "experimental",
      supportsJsonObject: false,
      supportsSystemPrompt: false,
      requiresStreaming: true,
      recommendedForMainGeneration: false,
      interfaceMode: "openai-stream-adapter",
    };
  }

  if (/^(moonshot|kimi)/i.test(model)) {
    return {
      model,
      label: model,
      mode: "stable",
      supportsJsonObject: true,
      supportsSystemPrompt: true,
      requiresStreaming: false,
      recommendedForMainGeneration: false,
      interfaceMode: "openai-json",
    };
  }

  return {
    model,
    label: model,
    mode: "stable",
    supportsJsonObject: true,
    supportsSystemPrompt: true,
    requiresStreaming: false,
    recommendedForMainGeneration:
      /^(qwen-(max|plus|flash|turbo))/i.test(model) ||
      /^qwen3(\.|-)?/i.test(model),
    interfaceMode: "openai-json",
  };
}

export function getModelWarnings(models: string[]) {
  const warnings = new Set<string>();

  for (const model of models) {
    const profile = getModelProfile(model);
    if (profile.mode === "experimental") {
      warnings.add(`模型 ${model} 将走实验兼容接口，可能更慢，结构化稳定性较低，不建议作为主生成默认模型。`);
    }
  }

  return [...warnings];
}
