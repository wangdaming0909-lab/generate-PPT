import { z } from "zod";
import { AppError, errorCodes } from "../errors";

function extractLikelyJson(raw: string) {
  const fenced = raw.match(/```json\s*([\s\S]*?)```/i) ?? raw.match(/```\s*([\s\S]*?)```/i);
  if (fenced) {
    return fenced[1].trim();
  }

  const firstBrace = raw.indexOf("{");
  const firstBracket = raw.indexOf("[");
  const indices = [firstBrace, firstBracket].filter((index) => index >= 0);
  if (!indices.length) {
    return raw.trim();
  }

  return raw.slice(Math.min(...indices)).trim();
}

function basicRepair(raw: string) {
  let output = raw.trim();
  output = output.replace(/^\uFEFF/, "");
  output = output.replace(/,\s*([}\]])/g, "$1");
  output = output.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  output = output.replace(/([{,]\s*)([A-Za-z0-9_]+)\s*:/g, '$1"$2":');
  output = output.replace(/:\s*'([^']*)'/g, ': "$1"');
  output = output.replace(/\n/g, "\\n");

  const openCurly = (output.match(/{/g) ?? []).length;
  const closeCurly = (output.match(/}/g) ?? []).length;
  if (openCurly > closeCurly) {
    output += "}".repeat(openCurly - closeCurly);
  }

  const openSquare = (output.match(/\[/g) ?? []).length;
  const closeSquare = (output.match(/]/g) ?? []).length;
  if (openSquare > closeSquare) {
    output += "]".repeat(openSquare - closeSquare);
  }

  return output;
}

function trimTrailingNoise(raw: string) {
  const lastCurly = raw.lastIndexOf("}");
  const lastSquare = raw.lastIndexOf("]");
  const cutIndex = Math.max(lastCurly, lastSquare);
  if (cutIndex > -1) {
    return raw.slice(0, cutIndex + 1);
  }
  return raw;
}

function extractBalancedJsonObject(raw: string) {
  const start = raw.indexOf("{");
  if (start < 0) {
    return raw;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < raw.length; index += 1) {
    const char = raw[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{") {
      depth += 1;
      continue;
    }

    if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return raw.slice(start, index + 1);
      }
    }
  }

  return raw.slice(start);
}

function escapeInvalidBackslashes(raw: string) {
  let output = "";
  let inString = false;

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];

    if (!inString) {
      output += char;
      if (char === '"') {
        inString = true;
      }
      continue;
    }

    if (char === "\\") {
      const next = raw[index + 1] ?? "";
      const nextNext = raw[index + 2] ?? "";
      const unicodeEscape = next === "u" && /^[0-9a-fA-F]{4}$/.test(raw.slice(index + 2, index + 6));
      const validSimpleEscape = /["\\/bfnrt]/.test(next);
      const looksLikeLatexCommand =
        /[A-Za-z]/.test(next) &&
        (/[A-Za-z]/.test(nextNext) || nextNext === "{" || nextNext === "}" || nextNext === "_" || nextNext === "^");

      if (unicodeEscape) {
        output += "\\";
        continue;
      }

      if (validSimpleEscape && !looksLikeLatexCommand) {
        output += "\\";
        continue;
      }

      output += "\\\\";
      continue;
    }

    output += char;
    if (char === '"') {
      inString = false;
    }
  }

  return output;
}

function normalizeLatexBackslashes(raw: string) {
  return raw
    .replace(/\\(?=(?:text|cdot|times|rightarrow|leftarrow|to|frac|sqrt|sum|prod|alpha|beta|gamma|delta|theta|lambda|mu|pi|sigma|phi|omega|Delta|Lambda|Pi|Sigma|Omega)\b)/g, "\\\\")
    .replace(/\\(?=[_^{}])/g, "\\\\");
}

export function parseAndRepairJson<T>(raw: string, schema: z.ZodSchema<T>, stage: string): T {
  const extracted = extractLikelyJson(raw);
  const candidates = [
    extracted,
    extractBalancedJsonObject(extracted),
    trimTrailingNoise(extracted),
    trimTrailingNoise(extractBalancedJsonObject(extracted)),
    basicRepair(extracted),
    basicRepair(extractBalancedJsonObject(extracted)),
    basicRepair(trimTrailingNoise(extracted)),
    basicRepair(trimTrailingNoise(extractBalancedJsonObject(extracted))),
    escapeInvalidBackslashes(extracted),
    escapeInvalidBackslashes(extractBalancedJsonObject(extracted)),
    escapeInvalidBackslashes(trimTrailingNoise(extracted)),
    escapeInvalidBackslashes(trimTrailingNoise(extractBalancedJsonObject(extracted))),
    escapeInvalidBackslashes(basicRepair(extracted)),
    escapeInvalidBackslashes(basicRepair(extractBalancedJsonObject(extracted))),
    escapeInvalidBackslashes(basicRepair(trimTrailingNoise(extracted))),
    escapeInvalidBackslashes(basicRepair(trimTrailingNoise(extractBalancedJsonObject(extracted)))),
    normalizeLatexBackslashes(extracted),
    normalizeLatexBackslashes(extractBalancedJsonObject(extracted)),
    normalizeLatexBackslashes(trimTrailingNoise(extracted)),
    normalizeLatexBackslashes(trimTrailingNoise(extractBalancedJsonObject(extracted))),
    normalizeLatexBackslashes(basicRepair(extracted)),
    normalizeLatexBackslashes(basicRepair(extractBalancedJsonObject(extracted))),
    normalizeLatexBackslashes(basicRepair(trimTrailingNoise(extracted))),
    normalizeLatexBackslashes(basicRepair(trimTrailingNoise(extractBalancedJsonObject(extracted)))),
    normalizeLatexBackslashes(escapeInvalidBackslashes(extracted)),
    normalizeLatexBackslashes(escapeInvalidBackslashes(extractBalancedJsonObject(extracted))),
    normalizeLatexBackslashes(escapeInvalidBackslashes(trimTrailingNoise(extracted))),
    normalizeLatexBackslashes(escapeInvalidBackslashes(trimTrailingNoise(extractBalancedJsonObject(extracted)))),
    normalizeLatexBackslashes(escapeInvalidBackslashes(basicRepair(extracted))),
    normalizeLatexBackslashes(escapeInvalidBackslashes(basicRepair(extractBalancedJsonObject(extracted)))),
    normalizeLatexBackslashes(escapeInvalidBackslashes(basicRepair(trimTrailingNoise(extracted)))),
    normalizeLatexBackslashes(escapeInvalidBackslashes(basicRepair(trimTrailingNoise(extractBalancedJsonObject(extracted))))),
  ];

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      return schema.parse(parsed);
    } catch {
      // keep trying
    }
  }

  throw new AppError(
    errorCodes.invalidModelJson,
    `Stage ${stage} produced invalid JSON that could not be repaired.`,
    500,
    { raw },
  );
}
