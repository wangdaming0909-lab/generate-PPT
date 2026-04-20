import { readFile } from "node:fs/promises";
import mammoth from "mammoth";
import pdf from "pdf-parse";
import { AppError, errorCodes } from "../errors";
import { LessonPlanContext, lessonPlanContextSchema, StageKey } from "../types";
import { cleanText, splitParagraphs, stableId, summarizeText } from "../utils";

type SupportedSourceType = "html" | "pdf" | "docx" | "text";

const SECTION_MARKERS = [
  "课题",
  "标题",
  "课程标准",
  "学习目标",
  "教学目标",
  "重点难点",
  "重点",
  "难点",
  "导入",
  "讲授",
  "新授",
  "例题",
  "练习",
  "总结",
  "板书设计",
  "问题",
  "任务",
  "备课提示",
  "教师提示",
  "易错点",
  "情境",
  "设计意图",
  "展示策略",
  "预设追问",
  "深度探究问题",
  "导思任务单",
  "问题提示与解析",
  "课堂任务",
  "素材选择",
  "结构导向",
  "问题分层",
  "表格化",
  "关注规范",
];

const TEACHER_TIP_RE = /^(备课提示|教师提示|易错点|核心原则|关注规范|预判障碍|设计意图|展示策略|预设追问|问题提示与解析|素材选择|结构导向|问题分层|表格化)[:：]?/;
const PRESERVABLE_STAGE_GUIDE_RE = /^(展示策略|预设追问|问题提示与解析|导思任务单)[:：]?/u;
const TITLE_META_RE = /^(课题|标题|学科|适用年级|教材版本|课时|课型)[:：]/u;
const ORDINAL_ONLY_RE = /^[一二三四五六七八九十]+、$/u;
const ORDINAL_SECTION_RE =
  /^[一二三四五六七八九十]+、\s*(课题|标题|课程标准|学习目标|教学目标|重点难点|重点|难点|教学流程|教学过程|导入|讲授|新授|实验|讨论|展示|评价|总结|练习|板书设计|例题\/习题|示例\/习题|例题|习题|练习题|问题|议题|任务单|情境导入|设计意图|展示策略|预设追问|核心知识精讲|归纳\d*|典型应用)[:：]?$/u;
const LABEL_ONLY_RE =
  /^(课题|标题|课程标准|学习目标|教学目标|重点难点|重点|难点|教学流程|教学过程|导入|讲授|新授|实验|讨论|展示|评价|总结|练习|板书设计|例题\/习题|示例\/习题|例题|习题|练习题|问题|议题|任务单|情境|内容|情境导入|设计意图|展示策略|预设追问|核心知识精讲|归纳\d*|典型应用)[:：]?$/u;
const SECTION_LABEL_RE =
  /^(课题|标题|课程标准|学习目标|教学目标|重点难点|重点|难点|教学流程|教学过程|导入|讲授|新授|实验|讨论|展示|评价|总结|练习|板书设计|例题\/习题|示例\/习题|例题|习题|练习题|问题|议题|任务单|情境|内容|情境导入|设计意图|展示策略|预设追问|核心知识精讲|归纳\d*|典型应用|深度探究问题|问题提示与解析|导思任务单|课堂任务)[:：]\s*/u;
const DISCUSSION_PREFIX_RE = /^议题\d+[（(][^）)]*[）)][:：]?\s*/u;
const SIX_PLUS_ONE_STAGE_RE =
  /(?:“?6\+1”?课程)?[“"]?(导|思|议|展|评|检)[”"]?环节(?:说明|设计思路)?|^(导|思|议|展|评|检)环节/u;
const STAGE_SUBSECTION_RE =
  /^(课程标准|学习目标(?:说明)?|教学目标(?:说明)?|重难点(?:确定说明)?|重点难点|基础感知(?:说明)?|导学任务|课堂任务|讨论内容|展示任务|展示策略|预设追问|问题提示与解析|评价标准|检测任务|当堂检测|课堂检测)[:：]?/u;
const DECORATIVE_ONLY_RE = /^([*•·\-]|\|)+$/u;
const PLACEHOLDER_ONLY_RE = /^(KEY IDEAS|TEACHER TIP|QUESTION|TASK)$/i;
const IMAGE_PLACEHOLDER_RE = /^\[(?:image|photo|figure|illustration)[^\]]*\]$/i;
const IMAGE_ALT_RE = /^(?:image|photo|figure|illustration)\s+of\b/i;

const STAGE_LABELS: Record<StageKey, string> = {
  guide: "导",
  think: "思",
  discuss: "议",
  present: "展",
  evaluate: "评",
  check: "检",
};

const STAGE_CHAR_TO_KEY: Record<string, StageKey> = {
  导: "guide",
  思: "think",
  议: "discuss",
  展: "present",
  评: "evaluate",
  检: "check",
};

function detectSourceType(fileName?: string, explicit?: string): SupportedSourceType {
  const extension = explicit ?? fileName?.split(".").pop()?.toLowerCase();
  if (extension === "html" || extension === "htm") return "html";
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  return "text";
}

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function expandInlineStructure(value: string) {
  let output = value;
  for (const marker of SECTION_MARKERS) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    output = output.replace(new RegExp(`([。！？；!?])\\s*(${escaped}[:：])`, "g"), "$1\n$2");
    output = output.replace(new RegExp(`\\s*(${escaped}[:：])`, "g"), "\n$1");
  }

  return output
    .replace(/([。！？；!?])\s*(\d+[.、])/g, "$1\n$2")
    .replace(/([。！？；!?])\s*([一二三四五六七八九十]+、)/g, "$1\n$2")
    .replace(/\n{3,}/g, "\n\n");
}

function stripHtml(html: string) {
  const withSentinels = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<div[^>]*class="[^"]*teacher-tip[^"]*"[^>]*>/gi, "\n[TEACHER TIP]\n")
    .replace(/<[^>]*class="[^"]*question[^"]*"[^>]*>/gi, "\n[QUESTION]\n")
    .replace(/<div[^>]*class="[^"]*task-box[^"]*"[^>]*>/gi, "\n[TASK]\n")
    .replace(/<img[^>]*alt="([^"]+)"[^>]*>/gi, "\n$1\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(h1|h2|h3|h4|h5|h6|p|div|section|article|li|ul|ol|table|thead|tbody|tr)>/gi, "\n")
    .replace(/<(h1|h2|h3|h4|h5|h6|p|div|section|article|li|ul|ol|table|thead|tbody|tr)\b[^>]*>/gi, "\n")
    .replace(/<(td|th)\b[^>]*>/gi, " ")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, " ");

  return cleanText(expandInlineStructure(decodeHtmlEntities(withSentinels)));
}

async function extractFileText(filePath: string, fileName: string) {
  const sourceType = detectSourceType(fileName);
  const buffer = await readFile(filePath);

  if (sourceType === "pdf") {
    const result = await pdf(buffer);
    return { sourceType, rawText: cleanText(expandInlineStructure(result.text)) };
  }

  if (sourceType === "docx") {
    const result = await mammoth.extractRawText({ buffer });
    return { sourceType, rawText: cleanText(expandInlineStructure(result.value)) };
  }

  if (sourceType === "html") {
    return { sourceType, rawText: stripHtml(buffer.toString("utf8")) };
  }

  return { sourceType, rawText: cleanText(expandInlineStructure(buffer.toString("utf8"))) };
}

function normalizeParagraph(paragraph: string) {
  return paragraph
    .replace(/^\[(TEACHER TIP|QUESTION|TASK)\]\s*/i, "")
    .replace(DISCUSSION_PREFIX_RE, "")
    .replace(/^[*•·\-\u2022?]+\s*/, "")
    .replace(/^\d+[.、]\s*/, "")
    .trim();
}

function isNoiseParagraph(paragraph: string) {
  const raw = String(paragraph ?? "").trim();
  const normalized = normalizeParagraph(raw).replace(/^[：:]+|[：:]+$/g, "").trim();

  if (!normalized) {
    return true;
  }

  return (
    DECORATIVE_ONLY_RE.test(normalized) ||
    PLACEHOLDER_ONLY_RE.test(normalized) ||
    IMAGE_PLACEHOLDER_RE.test(raw) ||
    IMAGE_ALT_RE.test(normalized)
  );
}

function stripSectionLabel(value: string) {
  return normalizeParagraph(value.replace(SECTION_LABEL_RE, ""));
}

function dedupe(values: string[]) {
  return Array.from(new Set(values.map((item) => item.trim()).filter(Boolean)));
}

function isLabelOnlyParagraph(paragraph: string) {
  if (isNoiseParagraph(paragraph)) {
    return true;
  }

  const normalized = normalizeParagraph(paragraph);
  return (
    !normalized ||
    ORDINAL_ONLY_RE.test(normalized) ||
    ORDINAL_SECTION_RE.test(normalized) ||
    LABEL_ONLY_RE.test(normalized) ||
    !stripSectionLabel(normalized)
  );
}

function normalizeStudentFacingItem(paragraph: string) {
  if (isNoiseParagraph(paragraph)) {
    return "";
  }

  const normalized = normalizeParagraph(paragraph);
  if (
    !normalized ||
    ORDINAL_ONLY_RE.test(normalized) ||
    ORDINAL_SECTION_RE.test(normalized) ||
    (TEACHER_TIP_RE.test(normalized) && !PRESERVABLE_STAGE_GUIDE_RE.test(normalized)) ||
    TITLE_META_RE.test(normalized) ||
    LABEL_ONLY_RE.test(normalized)
  ) {
    return "";
  }

  const stripped = stripSectionLabel(normalized);
  if (!stripped || LABEL_ONLY_RE.test(stripped)) {
    return "";
  }

  return stripped;
}

function semanticParagraphs(paragraphs: string[]) {
  return paragraphs.filter((paragraph) => !isLabelOnlyParagraph(paragraph));
}

function buildEvidenceChunks(paragraphs: string[]) {
  return paragraphs.map((paragraph, index) => ({
    id: `lp_${String(index + 1).padStart(3, "0")}`,
    heading: summarizeText(stripSectionLabel(paragraph), 24),
    content: paragraph,
    summary: summarizeText(stripSectionLabel(paragraph), 90),
    keywords: stripSectionLabel(paragraph)
      .split(/[，。；：、!?？\s|]+/)
      .filter((item) => item.length >= 2)
      .slice(0, 10),
  }));
}

function summarizeLongText(paragraphs: string[]) {
  return paragraphs.slice(0, 16).map((paragraph) => summarizeText(paragraph, 80)).join("\n");
}

function detectLessonTitle(paragraphs: string[]) {
  const titled = paragraphs.find((paragraph) => /^(课题|标题)[:：]/.test(paragraph));
  if (titled) {
    return normalizeParagraph(titled.replace(/^(课题|标题)[:：]\s*/, ""));
  }

  const firstHeading = paragraphs.find((paragraph) => paragraph.length <= 40 && !isNoiseParagraph(paragraph));
  return normalizeParagraph(firstHeading ?? "");
}

function isSectionBoundaryParagraph(paragraph: string) {
  if (isNoiseParagraph(paragraph)) {
    return true;
  }

  const normalized = normalizeParagraph(paragraph);
  if (!normalized) {
    return true;
  }

  return (
    ORDINAL_SECTION_RE.test(normalized) ||
    TITLE_META_RE.test(normalized) ||
    LABEL_ONLY_RE.test(normalized) ||
    SECTION_LABEL_RE.test(normalized) ||
    SIX_PLUS_ONE_STAGE_RE.test(normalized) ||
    /^[一二三四五六七八九十]+、/u.test(normalized)
  );
}

function leadingOverviewParagraphs(paragraphs: string[]) {
  const firstStageIndex = paragraphs.findIndex((paragraph) => SIX_PLUS_ONE_STAGE_RE.test(paragraph));
  if (firstStageIndex < 0) {
    return paragraphs;
  }
  return paragraphs.slice(0, firstStageIndex);
}

function collectStageSubsectionItems(
  stageSections: LessonPlanContext["stageSections"],
  stageKey: StageKey,
  patterns: RegExp[],
  maxItems = Number.POSITIVE_INFINITY,
) {
  return dedupe(
    stageSections
      .filter((section) => section.stageKey === stageKey)
      .flatMap((section) => section.subsections)
      .filter((subsection) => patterns.some((pattern) => pattern.test(subsection.label)))
      .flatMap((subsection) => subsection.items)
      .map((item) => normalizeStudentFacingItem(item))
      .filter(Boolean),
  ).slice(0, maxItems);
}

function buildStageTeachingFlow(stageSections: LessonPlanContext["stageSections"]) {
  return dedupe(
    stageSections
      .map((section) => {
        const firstSubsectionItem = section.subsections
          .flatMap((subsection) => subsection.items)
          .map((item) => normalizeStudentFacingItem(item))
          .find(Boolean);
        const summary = firstSubsectionItem || section.summary || section.stageLabel;
        const stageLabel = section.stageLabel || STAGE_LABELS[section.stageKey];
        return summarizeText(`${stageLabel}：${summary}`, 40);
      })
      .filter(Boolean),
  );
}

function collectSectionItems(
  paragraphs: string[],
  patterns: RegExp[],
  options?: {
    maxItems?: number;
    stopPatterns?: RegExp[];
  },
) {
  const collected: string[] = [];
  let capture = false;
  const maxItems = options?.maxItems ?? Number.POSITIVE_INFINITY;
  const stopPatterns = options?.stopPatterns ?? [];

  for (const paragraph of paragraphs) {
    const normalized = normalizeParagraph(paragraph);
    const matches = patterns.some((pattern) => pattern.test(normalized));

    if (matches) {
      const direct = normalizeStudentFacingItem(paragraph);
      if (direct) {
        collected.push(direct);
      }
      capture = true;
      continue;
    }

    if (!capture) {
      continue;
    }

    if (stopPatterns.some((pattern) => pattern.test(normalized)) || isSectionBoundaryParagraph(paragraph)) {
      capture = false;
      continue;
    }

    const item = normalizeStudentFacingItem(paragraph);
    if (item) {
      collected.push(item);
      if (collected.length >= maxItems) {
        break;
      }
    }
  }

  return dedupe(collected).slice(0, maxItems);
}

function collectTeacherTips(paragraphs: string[]) {
  return dedupe(
    paragraphs
      .filter((paragraph) => !isNoiseParagraph(paragraph))
      .filter((paragraph) => /^\[TEACHER TIP\]/i.test(paragraph) || TEACHER_TIP_RE.test(paragraph))
      .map((paragraph) => normalizeParagraph(paragraph)),
  );
}

function collectQuestions(paragraphs: string[]) {
  const extractQuestions = (paragraph: string) =>
    normalizeStudentFacingItem(paragraph)
      .split(/(?<=[？?])/)
      .map((line) => line.trim())
      .filter((line) => /[？?]/.test(line))
      .map((line) => line.replace(/^提问[:：]?\s*/, "").replace(/^追问[:：]?\s*/, "").trim())
      .filter((line) => line.length >= 8 && line.length <= 42);

  return dedupe(
    paragraphs
      .filter((paragraph) => !isLabelOnlyParagraph(paragraph))
      .filter((paragraph) => /^\[QUESTION\]/i.test(paragraph) || /[？?]/.test(paragraph) || /^(问题|议题|预设追问|判断|讨论)[:：]/.test(paragraph))
      .flatMap((paragraph) => extractQuestions(paragraph)),
  );
}

function collectExercises(paragraphs: string[]) {
  const extractTasks = (paragraph: string) => {
    const normalized = normalizeStudentFacingItem(paragraph);
    if (!normalized) {
      return [];
    }

    return normalized
      .split(/(?<=[。；!?？])/)
      .map((line) => line.replace(/^阅读指引[:：]?\s*/, "").trim())
      .filter(Boolean)
      .filter((line) => !TEACHER_TIP_RE.test(line))
      .filter((line) => /平均分|判断|说明|完成|设计|计算|分析|写作|表示|画出|填空|选择|讨论|归纳|绘制|列举/.test(line))
      .map((line) => summarizeText(line, 48))
      .slice(0, 2);
  };

  return dedupe(
    paragraphs
      .filter((paragraph) => !isLabelOnlyParagraph(paragraph))
      .filter((paragraph) => /^\[TASK\]/i.test(paragraph) || /例题|练习|习题|任务单|讨论题|议题|课堂活动|典型应用|快速问答/.test(paragraph))
      .flatMap((paragraph) => extractTasks(paragraph))
      .filter((paragraph) => paragraph.length >= 6),
  );
}

function collectTeachingStages(paragraphs: string[]) {
  return dedupe(
    paragraphs
      .filter((paragraph) => !isLabelOnlyParagraph(paragraph))
      .filter((paragraph) => /^[一二三四五六七八九十]+、/.test(paragraph) || /^(导入|讲授|新授|实验|讨论|展示|评价|总结|归纳|练习|任务)[:：]/.test(paragraph))
      .filter((paragraph) => !(/[？?]/.test(paragraph) && /^(练习|任务)[:：]/.test(normalizeParagraph(paragraph))))
      .map((paragraph) => summarizeText(normalizeStudentFacingItem(paragraph), 36))
      .filter(Boolean),
  );
}

function paragraphToEvidenceIds(paragraphs: string[], evidenceMap: Map<string, string>) {
  return dedupe(
    paragraphs
      .map((paragraph) => evidenceMap.get(paragraph.trim()) ?? "")
      .filter(Boolean),
  );
}

function detectLessonFlowMode(paragraphs: string[]) {
  const keys = new Set<StageKey>();
  for (const paragraph of paragraphs) {
    const match = paragraph.match(SIX_PLUS_ONE_STAGE_RE);
    const stageLabel = match?.[1] ?? match?.[2];
    if (stageLabel && STAGE_CHAR_TO_KEY[stageLabel]) {
      keys.add(STAGE_CHAR_TO_KEY[stageLabel]);
    }
  }

  return keys.size >= 4 ? "6plus1" : "generic";
}

function normalizeStageSubsectionLabel(paragraph: string) {
  const match = paragraph.match(STAGE_SUBSECTION_RE)?.[1];
  return match ? match.replace(/说明$/, "") : "";
}

function resolveStageSubsectionLabel(paragraph: string, fallback: string) {
  const normalized = normalizeParagraph(paragraph);
  const directMatch = normalized.match(
    /^(课程标准|学习目标|教学目标|重点难点|重难点|基础感知|本质初探|导学任务|课堂任务|讨论内容|展示任务|评价标准|核心知识精讲|归纳\d*|典型应用|基础达标|能力提升|当堂检测|课堂检测)[:：]?/u,
  )?.[1];
  if (directMatch) {
    return directMatch;
  }

  const explicit = normalizeStageSubsectionLabel(paragraph);
  return explicit || fallback;
}

function buildStageSections(paragraphs: string[], evidenceChunks: LessonPlanContext["evidenceChunks"]) {
  const evidenceMap = new Map(evidenceChunks.map((chunk) => [chunk.content.trim(), chunk.id]));
  const sections: Array<{
    stageKey: StageKey;
    stageLabel: string;
    order: number;
    summary: string;
    evidenceIds: string[];
    subsections: Array<{ label: string; summary: string; items: string[]; evidenceIds: string[] }>;
  }> = [];

  let current:
    | {
        stageKey: StageKey;
        stageLabel: string;
        paragraphs: string[];
        subsectionMap: Map<string, string[]>;
        currentSubsectionLabel: string;
      }
    | undefined;

  const pushCurrent = () => {
    const active = current;
    if (!active) {
      return;
    }

    const subsections = Array.from(active.subsectionMap.entries())
      .map(([label, items]) => {
        const cleanedItems = dedupe(items.map((item) => normalizeStudentFacingItem(item)).filter(Boolean));
        return {
          label,
          summary: summarizeText(cleanedItems.join("；") || active.stageLabel, 80),
          items: cleanedItems,
          evidenceIds: paragraphToEvidenceIds(items, evidenceMap),
        };
      })
      .filter((item) => item.items.length > 0 || item.evidenceIds.length > 0);

    const allParagraphs = active.paragraphs.filter((paragraph) => !isLabelOnlyParagraph(paragraph));
    sections.push({
      stageKey: active.stageKey,
      stageLabel: active.stageLabel,
      order: sections.length + 1,
      summary: summarizeText(allParagraphs.map((item) => normalizeStudentFacingItem(item)).filter(Boolean).join("；") || active.stageLabel, 100),
      evidenceIds: paragraphToEvidenceIds(allParagraphs, evidenceMap),
      subsections,
    });
  };

  for (const paragraph of paragraphs) {
    const stageMatch = paragraph.match(SIX_PLUS_ONE_STAGE_RE);
    const stageLabel = stageMatch?.[1] ?? stageMatch?.[2];
    if (stageLabel && STAGE_CHAR_TO_KEY[stageLabel]) {
      pushCurrent();
      current = {
        stageKey: STAGE_CHAR_TO_KEY[stageLabel],
        stageLabel,
        paragraphs: [paragraph],
        subsectionMap: new Map(),
        currentSubsectionLabel: stageLabel,
      };
      continue;
    }

    if (!current) {
      continue;
    }

    current.paragraphs.push(paragraph);
    current.currentSubsectionLabel = resolveStageSubsectionLabel(paragraph, current.currentSubsectionLabel || current.stageLabel);
    const subsectionLabel = current.currentSubsectionLabel || current.stageLabel;
    const bucket = current.subsectionMap.get(subsectionLabel) ?? [];
    bucket.push(paragraph);
    current.subsectionMap.set(subsectionLabel, bucket);
  }

  pushCurrent();

  if (!sections.length) {
    return [];
  }

  return sections.map((section) => ({
    ...section,
    stageLabel: section.stageLabel || STAGE_LABELS[section.stageKey],
    evidenceIds: section.evidenceIds.length ? section.evidenceIds : section.subsections.flatMap((item) => item.evidenceIds).slice(0, 4),
  }));
}

export async function extractLessonPlanContext(input: {
  filePath?: string;
  fileName?: string;
  lessonPlanText?: string;
}): Promise<LessonPlanContext> {
  {
    let sourceType: SupportedSourceType = "text";
    let rawText = cleanText(expandInlineStructure(input.lessonPlanText ?? ""));

    if (input.filePath && input.fileName) {
      const extracted = await extractFileText(input.filePath!, input.fileName!);
      sourceType = extracted.sourceType;
      rawText = extracted.rawText;
    }

    if (!rawText) {
      throw new AppError(errorCodes.missingLessonPlan, "教案内容为空，无法生成课件。", 400);
    }

    const paragraphs = splitParagraphs(rawText).map((paragraph) => paragraph.trim()).filter(Boolean);
    const cleanedParagraphs = paragraphs.filter((paragraph) => !isNoiseParagraph(paragraph));
    const effectiveParagraphs = cleanedParagraphs.length ? cleanedParagraphs : paragraphs;
    const semantic = semanticParagraphs(effectiveParagraphs);
    const normalizedText = effectiveParagraphs.join("\n");
    const evidenceChunks = buildEvidenceChunks(semantic.length ? semantic : effectiveParagraphs);
    const lessonFlowMode = detectLessonFlowMode(effectiveParagraphs);
    const stageSections = lessonFlowMode === "6plus1" ? buildStageSections(effectiveParagraphs, evidenceChunks) : [];
    const overviewParagraphs = lessonFlowMode === "6plus1" ? leadingOverviewParagraphs(effectiveParagraphs) : effectiveParagraphs;
    const lessonTitle = detectLessonTitle(effectiveParagraphs);

    const genericTeachingObjectives = collectSectionItems(effectiveParagraphs, [/学习目标/u, /教学目标/u, /^目标[:：]/u]);
    const genericKeyPoints = collectSectionItems(effectiveParagraphs, [/重点难点/u, /重难点/u, /重点/u, /核心概念/u, /核心知识/u, /归纳\d*/u]);
    const genericDifficultPoints = collectSectionItems(effectiveParagraphs, [/重点难点/u, /重难点/u, /难点/u, /易错点/u]);
    const genericTeachingFlow = collectSectionItems(effectiveParagraphs, [/教学流程/u, /导入/u, /讲授/u, /新授/u, /实验/u, /练习/u, /总结/u, /展示/u, /评价/u]);
    const genericTeachingStages = collectTeachingStages(effectiveParagraphs);

    const teachingObjectives =
      lessonFlowMode === "6plus1"
        ? dedupe([
            ...collectSectionItems(overviewParagraphs, [/学习目标/u, /教学目标/u, /^目标[:：]/u], { maxItems: 6 }),
            ...collectStageSubsectionItems(stageSections, "think", [/课程标准/u, /学习目标/u, /教学目标/u, /目标/u], 6),
          ]).slice(0, 6)
        : genericTeachingObjectives;

    const keyPoints =
      lessonFlowMode === "6plus1"
        ? dedupe([
            ...collectSectionItems(overviewParagraphs, [/重点难点/u, /重难点/u, /重点/u, /核心概念/u, /核心知识/u], { maxItems: 6 }),
            ...collectStageSubsectionItems(stageSections, "think", [/重点难点/u, /重难点/u, /重点/u], 6),
          ]).slice(0, 6)
        : genericKeyPoints;

    const difficultPoints =
      lessonFlowMode === "6plus1"
        ? dedupe([
            ...collectSectionItems(overviewParagraphs, [/重点难点/u, /重难点/u, /难点/u, /易错点/u], { maxItems: 6 }),
            ...collectStageSubsectionItems(stageSections, "think", [/重点难点/u, /重难点/u, /难点/u, /易错点/u], 6).filter((item) => /难点|易错点/u.test(item)),
          ]).slice(0, 6)
        : genericDifficultPoints;

    const teachingFlow =
      lessonFlowMode === "6plus1" && stageSections.length ? buildStageTeachingFlow(stageSections) : genericTeachingFlow;

    const teachingStages =
      lessonFlowMode === "6plus1" && stageSections.length
        ? stageSections.map((section) => summarizeText(`${section.stageLabel || STAGE_LABELS[section.stageKey]}：${section.summary || section.stageLabel}`, 36))
        : genericTeachingStages;

    const blackboardDesign = collectSectionItems(effectiveParagraphs, [/板书/u, /板书设计/u]);
    const examplesAndExercises = collectExercises(effectiveParagraphs);
    const classroomQuestions = collectQuestions(effectiveParagraphs);
    const teacherTips = collectTeacherTips(effectiveParagraphs);

    const context = lessonPlanContextSchema.parse({
      sourceType,
      lessonTitle,
      rawText,
      normalizedText,
      summary: summarizeLongText(effectiveParagraphs),
      lessonFlowMode,
      subjectHints: Array.from(new Set(effectiveParagraphs.join(" ").match(/语文|数学|英语|物理|化学|历史|地理|生物|政治|道德与法治/g) ?? [])),
      teachingObjectives,
      keyPoints,
      difficultPoints,
      teachingFlow,
      teachingStages,
      stageSections,
      blackboardDesign,
      examplesAndExercises,
      classroomQuestions,
      teacherTips,
      evidenceChunks,
    });

    if (!context.teachingObjectives.length) {
      context.teachingObjectives = evidenceChunks.slice(0, 3).map((chunk) => chunk.summary);
    }
    if (!context.teachingFlow.length) {
      context.teachingFlow = evidenceChunks.slice(0, 6).map((chunk) => chunk.summary);
    }
    if (!context.teachingStages.length) {
      context.teachingStages = context.teachingFlow.slice(0, 6);
    }
    if (!context.keyPoints.length) {
      context.keyPoints = context.teachingObjectives.slice(0, 3);
    }
    if (!context.examplesAndExercises.length) {
      context.examplesAndExercises = evidenceChunks
        .filter((chunk) => /例题|练习|习题|任务|讨论|判断|议题|问题/.test(chunk.content))
        .slice(0, 6)
        .map((chunk) => chunk.summary);
    }
    if (!context.classroomQuestions.length) {
      context.classroomQuestions = evidenceChunks
        .filter((chunk) => /[？?]/.test(chunk.content))
        .slice(0, 6)
        .map((chunk) => chunk.summary);
    }

    return {
      ...context,
      summary: `${summarizeText(context.summary, 320)}\n文档指纹：${stableId("lp", normalizedText)}`,
    };
  }

  let sourceType: SupportedSourceType = "text";
  let rawText = cleanText(expandInlineStructure(input.lessonPlanText ?? ""));

  if (input.filePath && input.fileName) {
    const extracted = await extractFileText(input.filePath!, input.fileName!);
    sourceType = extracted.sourceType;
    rawText = extracted.rawText;
  }

  if (!rawText) {
    throw new AppError(errorCodes.missingLessonPlan, "教案内容为空，无法生成课件。", 400);
  }

  const paragraphs = splitParagraphs(rawText).map((paragraph) => paragraph.trim()).filter(Boolean);
  const cleanedParagraphs = paragraphs.filter((paragraph) => !isNoiseParagraph(paragraph));
  const effectiveParagraphs = cleanedParagraphs.length ? cleanedParagraphs : paragraphs;
  const semantic = semanticParagraphs(effectiveParagraphs);
  const normalizedText = effectiveParagraphs.join("\n");
  const evidenceChunks = buildEvidenceChunks(semantic.length ? semantic : effectiveParagraphs);
  const lessonFlowMode = detectLessonFlowMode(effectiveParagraphs);
  const stageSections = lessonFlowMode === "6plus1" ? buildStageSections(effectiveParagraphs, evidenceChunks) : [];
  const overviewParagraphs = lessonFlowMode === "6plus1" ? leadingOverviewParagraphs(effectiveParagraphs) : effectiveParagraphs;
  const lessonTitle = detectLessonTitle(effectiveParagraphs);
  const teachingObjectives = collectSectionItems(effectiveParagraphs, [/学习目标/, /教学目标/, /^目标[:：]/]);
  const keyPoints = collectSectionItems(effectiveParagraphs, [/重点/, /核心概念/, /核心知识/, /归纳\d*/]);
  const difficultPoints = collectSectionItems(effectiveParagraphs, [/难点/, /易错点/, /重点难点/]);
  const teachingFlow = collectSectionItems(effectiveParagraphs, [/教学流程/, /导入/, /讲授/, /新授/, /实验/, /练习/, /总结/, /展示/, /评价/]);
  const teachingStages = collectTeachingStages(effectiveParagraphs);
  const blackboardDesign = collectSectionItems(effectiveParagraphs, [/板书/, /板书设计/]);
  const examplesAndExercises = collectExercises(effectiveParagraphs);
  const classroomQuestions = collectQuestions(effectiveParagraphs);
  const teacherTips = collectTeacherTips(effectiveParagraphs);

  const context = lessonPlanContextSchema.parse({
    sourceType,
    lessonTitle,
    rawText,
    normalizedText,
    summary: summarizeLongText(effectiveParagraphs),
    lessonFlowMode,
    subjectHints: Array.from(new Set(effectiveParagraphs.join(" ").match(/语文|数学|英语|物理|化学|历史|地理|生物|政治|道德与法治/g) ?? [])),
    teachingObjectives,
    keyPoints,
    difficultPoints,
    teachingFlow,
    teachingStages,
    stageSections,
    blackboardDesign,
    examplesAndExercises,
    classroomQuestions,
    teacherTips,
    evidenceChunks,
  });

  if (!context.teachingObjectives.length) {
    context.teachingObjectives = evidenceChunks.slice(0, 3).map((chunk) => chunk.summary);
  }
  if (!context.teachingFlow.length) {
    context.teachingFlow = evidenceChunks.slice(0, 6).map((chunk) => chunk.summary);
  }
  if (!context.teachingStages.length) {
    context.teachingStages = context.teachingFlow.slice(0, 6);
  }
  if (!context.keyPoints.length) {
    context.keyPoints = context.teachingObjectives.slice(0, 3);
  }
  if (!context.examplesAndExercises.length) {
    context.examplesAndExercises = evidenceChunks
      .filter((chunk) => /例题|练习|习题|任务|讨论|判断|议题|问题/.test(chunk.content))
      .slice(0, 6)
      .map((chunk) => chunk.summary);
  }
  if (!context.classroomQuestions.length) {
    context.classroomQuestions = evidenceChunks
      .filter((chunk) => /[？?]/.test(chunk.content))
      .slice(0, 6)
      .map((chunk) => chunk.summary);
  }

  return {
    ...context,
    summary: `${summarizeText(context.summary, 320)}\n文档指纹：${stableId("lp", normalizedText)}`,
  };
}
