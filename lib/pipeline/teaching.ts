import {
  LessonPlanContext,
  SceneContentBlock,
  SceneOutline,
  ScenePedagogy,
  StageKey,
  TeachingSelection,
  TemplateId,
  VisualSpec,
} from "../types";
import { summarizeText } from "../utils";

type DeckPage = {
  pedagogy: ScenePedagogy;
  sceneType: SceneOutline["sceneType"];
  index: number;
};

type FallbackContent = {
  visualSpec: VisualSpec;
  narration: string[];
  contentBlocks: SceneContentBlock[];
};

type SixPlusOneSubtype =
  | "guidePrompt"
  | "thinkObjectives"
  | "thinkKnowledge"
  | "thinkTask"
  | "discussTask"
  | "presentTask"
  | "evaluateSummary"
  | "checkQuiz";

export type ContentSanitizationReport = {
  dirtyLabelHits: number;
  trimmedBlockCount: number;
  overflowRiskBlockCount: number;
};

const REAL_WORLD_HINTS = [
  "生活",
  "情境",
  "蛋糕",
  "苹果",
  "实验现象",
  "自热",
  "冷敷",
  "火焰",
  "图片",
  "实物",
];

const PLACEHOLDER_PATTERNS = [
  /placeholder/gi,
  /fallback/gi,
  /teachingComponent/gi,
  /\bvisual\b/gi,
  /KEY\s+IDEAS/gi,
  /辅助说明/g,
  /图片占位/g,
  /知识点替代表意图/g,
];
const TEACHER_ONLY_PATTERNS = [
  /^备课提示[:：]?/,
  /^教师提示[:：]?/,
  /^核心原则[:：]?/,
  /^关注规范[:：]?/,
  /^设计意图[:：]?/,
  /^展示策略[:：]?/,
  /^预设追问[:：]?/,
  /^深度探究问题[:：]?/,
  /^导思任务单[:：]?/,
  /^问题提示与解析[:：]?/,
  /^素材选择[:：]?/,
  /^结构导向[:：]?/,
  /^问题分层[:：]?/,
  /^表格化[:：]?/,
];
const LABEL_ONLY_PATTERNS = [
  /^(课题|标题|课程标准|学习目标|教学目标|重点难点|重点|难点|教学流程|教学过程|导入|讲授|新授|实验|讨论|展示|评价|总结|练习|板书设计|例题\/习题|示例\/习题|例题|习题|练习题|问题|议题|任务单|课堂活动|情境导入|设计意图|展示策略|预设追问|深度探究问题|导思任务单|问题提示与解析|素材选择|结构导向|问题分层|表格化|关注规范|核心知识精讲|归纳\d*|典型应用)[:：]?$/u,
];
const META_PATTERNS = [/^(课题|标题|学科|适用年级|教材版本|课时|课型)[:：]/u];
const ORDINAL_ONLY_PATTERNS = [/^[一二三四五六七八九十]+、$/u];
const ORDINAL_LABEL_PATTERNS = [
  /^[一二三四五六七八九十]+、\s*(课题|标题|课程标准|学习目标|教学目标|重点难点|重点|难点|教学流程|教学过程|导入|讲授|新授|实验|讨论|展示|评价|总结|练习|板书设计|例题\/习题|示例\/习题|例题|习题|练习题|问题|议题|任务单|课堂活动|情境导入|设计意图|展示策略|预设追问|深度探究问题|导思任务单|问题提示与解析|素材选择|结构导向|问题分层|表格化|关注规范|核心知识精讲|归纳\d*|典型应用)[:：]?$/u,
];
const SECTION_PREFIX_RE =
  /^(课题|标题|课程标准|学习目标|教学目标|重点难点|重点|难点|教学流程|教学过程|导入|讲授|新授|实验|讨论|展示|评价|总结|练习|板书设计|例题\/习题|示例\/习题|例题|习题|练习题|问题|议题|任务单|课堂活动|情境导入|设计意图|展示策略|预设追问|深度探究问题|导思任务单|问题提示与解析|素材选择|结构导向|问题分层|表格化|关注规范|核心知识精讲|归纳\d*|典型应用)[:：]\s*/u;
const DISCUSSION_PREFIX_RE = /^议题\d+[（(][^）)]*[）)][:：]?\s*/u;
const INLINE_TEACHER_SEGMENT_RE =
  /(设计意图|展示策略|预设追问|深度探究问题|导思任务单|问题提示与解析|素材选择|结构导向|问题分层|表格化|关注规范)[:：][^。！？；\n]*/gu;
const QUESTION_CLAUSE_RE = /(?:提问|追问|思考|问题)[:：]\s*([^。！？；\n]*[？?])/u;
const PRESERVABLE_GUIDE_LABEL_RE = /^(展示策略|预设追问|问题提示与解析|导思任务单)[:：]\s*/u;
const DROPPABLE_GUIDE_LABEL_RE =
  /^(设计意图|素材选择|结构导向|问题分层|表格化|关注规范|核心原则|备课提示|教师提示|预判障碍)[:：]\s*/u;

const TEXT_LIMITS = {
  title: 40,
  introContext: 96,
  introQuestion: 88,
  introTask: 64,
  objectiveItem: 54,
  successCriteria: 48,
  conceptPoint: 72,
  conceptEmphasis: 88,
  processStep: 140,
  exampleProblem: 180,
  exampleStep: 96,
  exampleAnswer: 96,
  exampleReminder: 64,
  practiceTask: 220,
  practiceInstruction: 84,
  practiceHint: 64,
  summaryItem: 108,
};

const PRACTICE_SIGNAL_RE = /任务|完成|说明|判断|填写|计算|画出|比较|讨论|归纳|总结|作答|写出|列出|触摸|感受|现象|结论|解释|分析/u;
const STAGE_HEADING_NOISE_RE =
  /环节设计|预设\d+(?:-\d+)?分钟|教师提示|备课提示|板书设计|Markmap|六环节模式|教学过程设计/u;
const EVALUATE_HEADER_RE =
  /^(核心知识精讲|归纳\d*|评价标准|点评建议|纠错提醒|分类汇总表|典型应用|常见放热与吸热反应分类汇总表|反应类型\s*\|?|常见实例归纳\s*\|?)$/u;
const CHECK_SECTION_LABEL_RE = /^(基础达标|能力提升|加餐题|当堂检测|课堂检测|检测题|分层检测)[:：]?$/u;

function isCheckMetaTask(value: string) {
  const text = normalizeStudentLine(value, 220);
  if (!text) {
    return true;
  }

  return /分层检测|基础题扫清|加餐题综合考察|作答提示|回扣本节课重点/u.test(text);
}

function isFormulaBucketLine(value: string) {
  const text = normalizeStudentLine(value, 160);
  if (!text) {
    return false;
  }

  return /Q_\{|E_\{|\\rightarrow|断键吸热|成键放热|反应物总能量|生成物总能量/u.test(text);
}

function uniqueList(values: string[], limit: number, minimumLength = 2) {
  return Array.from(
    new Set(
      values
        .map((item) => String(item).trim())
        .filter((item) => item.length >= minimumLength),
    ),
  ).slice(0, limit);
}

function extractQuestionClause(value: string) {
  const text = String(value ?? "").trim();
  const labeled = text.match(QUESTION_CLAUSE_RE)?.[1];
  if (labeled) {
    return labeled.trim();
  }

  const sentence = text
    .split(/(?<=[。！？；!?])/)
    .map((item) => item.trim())
    .find((item) => /[？?]$/.test(item));
  return sentence ?? "";
}

function extractLabeledQuestionClause(value: string) {
  return String(value ?? "").trim().match(QUESTION_CLAUSE_RE)?.[1]?.trim() ?? "";
}

function cleanStudentText(value: string) {
  let next = String(value ?? "").trim();
  for (const pattern of PLACEHOLDER_PATTERNS) {
    next = next.replace(pattern, " ");
  }

  next = next
    .split(/\n+/)
    .map((line) => {
      let cleanedLine = line
        .trim()
        .replace(DISCUSSION_PREFIX_RE, "")
        .trim();
      if (DROPPABLE_GUIDE_LABEL_RE.test(cleanedLine)) {
        return "";
      }
      cleanedLine = cleanedLine
        .replace(PRESERVABLE_GUIDE_LABEL_RE, "")
        .replace(INLINE_TEACHER_SEGMENT_RE, "")
        .trim();
      const labeledQuestionClause = extractLabeledQuestionClause(cleanedLine);
      if (labeledQuestionClause) {
        cleanedLine = labeledQuestionClause;
      }
      return cleanedLine;
    })
    .filter((line) => {
      if (!line || TEACHER_ONLY_PATTERNS.some((pattern) => pattern.test(line))) {
        return false;
      }
      if (ORDINAL_LABEL_PATTERNS.some((pattern) => pattern.test(line)) || LABEL_ONLY_PATTERNS.some((pattern) => pattern.test(line))) {
        return false;
      }
      return true;
    })
    .join("\n");

  return next.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function stripSectionPrefix(value: string) {
  return String(value ?? "")
    .trim()
    .replace(DISCUSSION_PREFIX_RE, "")
    .replace(SECTION_PREFIX_RE, "")
    .trim();
}

export function isLabelOnlyStudentText(value: string) {
  const normalized = cleanStudentText(value);
  return (
    !normalized ||
    ORDINAL_ONLY_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    ORDINAL_LABEL_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    LABEL_ONLY_PATTERNS.some((pattern) => pattern.test(normalized)) ||
    !stripSectionPrefix(normalized)
  );
}

export function isDirtyStudentFacingText(value: string) {
  const normalized = cleanStudentText(value);
  if (!normalized) {
    return true;
  }

  if (META_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }

  return isLabelOnlyStudentText(normalized);
}

function compactStudentText(value: string, maxLength: number) {
  const normalized = cleanStudentText(value);
  if (!normalized || META_PATTERNS.some((pattern) => pattern.test(normalized)) || LABEL_ONLY_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "";
  }

  const labeledQuestionClause = extractLabeledQuestionClause(normalized);
  const stripped = stripSectionPrefix(labeledQuestionClause || normalized)
    .replace(INLINE_TEACHER_SEGMENT_RE, "")
    .trim();
  if (!stripped || isDirtyStudentFacingText(stripped)) {
    return "";
  }

  return stripped.length <= maxLength ? stripped : summarizeText(stripped, maxLength);
}

function normalizeStudentLine(value: string, maxLength = 220) {
  const normalized = cleanStudentText(value);
  if (!normalized) {
    return "";
  }

  const stripped = stripSectionPrefix(normalized).trim();
  if (!stripped || isDirtyStudentFacingText(stripped)) {
    return "";
  }

  return stripped.length <= maxLength ? stripped : summarizeText(stripped, maxLength);
}

function isStageHeadingNoise(value: string) {
  const text = normalizeStudentLine(value, 120);
  if (!text) {
    return true;
  }

  return (
    STAGE_HEADING_NOISE_RE.test(text) ||
    /^(导|思|议|展|评|检)[:：]?$/u.test(text) ||
    /^[（(]?[一二三四五六七八九十\d]+[）)]\s*$/.test(text)
  );
}

function isEvaluateHeaderLike(value: string) {
  const text = normalizeStudentLine(value, 120);
  if (!text) {
    return true;
  }

  return EVALUATE_HEADER_RE.test(text) || /\|\s*$/.test(text);
}

function hasPracticeSignal(value: string) {
  return PRACTICE_SIGNAL_RE.test(String(value ?? "").trim());
}

function isSectionCueLike(value: string) {
  const text = normalizeStudentLine(value, 80);
  if (!text) {
    return true;
  }

  return (
    CHECK_SECTION_LABEL_RE.test(text) ||
    /[:：]$/.test(text) ||
    (/（[^）]+）[:：]?$/u.test(text) && !/[。！？?]$/.test(text))
  );
}

function filterEvaluationItems(values: string[], limit: number, matcher?: RegExp) {
  return uniqueList(
    values
      .map((item) => normalizeStudentLine(item, TEXT_LIMITS.summaryItem))
      .filter((item) => item && !isStageHeadingNoise(item) && !isEvaluateHeaderLike(item))
      .filter((item) => (matcher ? matcher.test(item) : true)),
    limit,
    2,
  );
}

function groupStructuredPracticeTasks(values: string[], limit: number) {
  const lines = uniqueList(
    values
      .map((item) => normalizeStudentLine(item, 220))
      .filter((item) => item && !isStageHeadingNoise(item)),
    24,
    2,
  );

  const simpleItems = lines.filter((item) => !CHECK_SECTION_LABEL_RE.test(item));
  const hasStructuredQuestion = simpleItems.some(
    (item) =>
      item.includes("\n") ||
      /^(\d+[.、]|[（(]?\d+[）)]|题目\d*[:：]?)/u.test(item) ||
      /^[A-D][.．、]/u.test(item) ||
      /下列|已知|材料|图示|图像|请选择/u.test(item),
  );
  if (!hasStructuredQuestion) {
    return simpleItems.slice(0, limit);
  }

  const groups: string[] = [];
  let current = "";
  let pendingLabel = "";

  const flush = () => {
    if (current.trim()) {
      groups.push(current.trim());
      current = "";
    }
  };

  for (const line of lines) {
    const normalized = line.replace(/\n+/g, "\n").trim();
    if (!normalized) {
      continue;
    }

    if (CHECK_SECTION_LABEL_RE.test(normalized)) {
      pendingLabel = normalized.replace(/[:：]$/, "");
      continue;
    }

    const isQuestionStart =
      /^(\d+[.、]|[（(]?\d+[）)]|题目\d*[:：]?)/u.test(normalized) ||
      ((/[？?]$/.test(normalized) || /下列|已知/.test(normalized)) && !/^[A-D][.．、]/u.test(normalized));
    const isOption = /^[A-D][.．、]/u.test(normalized);
    const isNote = /^(注意提示|提示|注[:：]?|解析点拨|说明)[:：]?/u.test(normalized);

    if (isQuestionStart) {
      flush();
      current = pendingLabel ? `${pendingLabel}\n${normalized}` : normalized;
      pendingLabel = "";
      continue;
    }

    if (!current) {
      current = pendingLabel ? `${pendingLabel}\n${normalized}` : normalized;
      pendingLabel = "";
      continue;
    }

    if (isOption || isNote || current.length < 140) {
      current += `\n${normalized}`;
      continue;
    }

    flush();
    current = normalized;
  }

  flush();
  return groups.slice(0, limit);
}

function mergeMeaningfulText(primary: string[], secondary: string[], limit: number, minimumLength = 2) {
  return uniqueList(
    [...primary, ...secondary].map((item) => cleanStudentText(item)).filter((item) => item.length >= minimumLength),
    limit,
    minimumLength,
  );
}

function splitSummaryBuckets(values: string[], limitPerBucket = 3) {
  const cleaned = uniqueList(values.map((item) => compactStudentText(item, TEXT_LIMITS.summaryItem)).filter(Boolean), limitPerBucket * 3, 2);
  return {
    knowledge: cleaned.slice(0, limitPerBucket),
    methods: cleaned.slice(limitPerBucket, limitPerBucket * 2),
    pitfalls: cleaned.slice(limitPerBucket * 2, limitPerBucket * 3),
  };
}

function createSanitizationReport(): ContentSanitizationReport {
  return {
    dirtyLabelHits: 0,
    trimmedBlockCount: 0,
    overflowRiskBlockCount: 0,
  };
}

function sanitizeList(values: string[], options: { limit: number; maxLength: number; minimumLength?: number }, report: ContentSanitizationReport) {
  const minimumLength = options.minimumLength ?? 2;
  const seen = new Set<string>();
  const sanitized: string[] = [];

  for (const rawValue of values) {
    const raw = String(rawValue ?? "").trim();
    const compacted = compactStudentText(raw, options.maxLength);

    if (!compacted) {
      if (raw) {
        report.dirtyLabelHits += 1;
      }
      continue;
    }

    if (raw !== compacted) {
      report.trimmedBlockCount += 1;
    }
    if (raw.length > options.maxLength) {
      report.overflowRiskBlockCount += 1;
    }
    if (compacted.length < minimumLength || seen.has(compacted)) {
      continue;
    }

    seen.add(compacted);
    sanitized.push(compacted);
  }

  if (sanitized.length > options.limit) {
    report.trimmedBlockCount += 1;
    report.overflowRiskBlockCount += 1;
  }

  return sanitized.slice(0, options.limit);
}

function toStatements(value: string) {
  const sanitized = cleanStudentText(value);
  if (!sanitized) {
    return [];
  }

  const lines = sanitized
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[。！？；!?])/))
    .map((line) => line.replace(/^[\-•·\d.、\s]+/, "").trim())
    .filter(Boolean);

  return uniqueList(
    lines.map((line) => stripSectionPrefix(line)).filter((line) => Boolean(line) && !isDirtyStudentFacingText(line)),
    8,
    1,
  );
}

function pickEvidenceIds(context: LessonPlanContext, keywords: string[], limit: number) {
  const normalizedKeywords = uniqueList(keywords, 8, 1);
  if (!normalizedKeywords.length) {
    return context.evidenceChunks.slice(0, limit).map((chunk) => chunk.id);
  }

  const ranked = context.evidenceChunks
    .map((chunk) => {
      const score = normalizedKeywords.reduce((total, keyword) => {
        if (chunk.content.includes(keyword) || chunk.summary.includes(keyword) || chunk.heading.includes(keyword)) {
          return total + 1;
        }
        return total;
      }, 0);
      return { id: chunk.id, score };
    })
    .sort((left, right) => right.score - left.score);

  const strong = ranked.filter((item) => item.score > 0).map((item) => item.id).slice(0, limit);
  if (strong.length) {
    return strong;
  }

  return context.evidenceChunks.slice(0, limit).map((chunk) => chunk.id);
}

function inferVisualSpec(pedagogy: ScenePedagogy, text: string): VisualSpec {
  const sample = `${text}`;

  if (pedagogy === "intro") {
    return REAL_WORLD_HINTS.some((hint) => sample.includes(hint)) ? "realPhoto" : "diagram";
  }
  if (pedagogy === "objective") {
    return "none";
  }
  if (pedagogy === "exampleWorked") {
    return "boardStyle";
  }
  if (pedagogy === "practice") {
    return "boardStyle";
  }
  if (pedagogy === "summary") {
    return "comparisonTable";
  }
  if (/对比|区别|相同|不同/.test(sample)) {
    return "comparisonTable";
  }
  if (/步骤|过程|先|再|然后|最后/.test(sample)) {
    return "process";
  }
  return "diagram";
}

export function templateIdForPedagogy(pedagogy: ScenePedagogy): TemplateId {
  switch (pedagogy) {
    case "intro":
      return "introQuestion";
    case "objective":
      return "objectiveGrid";
    case "concept":
      return "conceptFocus";
    case "exampleWorked":
      return "exampleWorked";
    case "practice":
      return "practiceTask";
    case "summary":
      return "summaryReview";
  }
}

function scenePedagogyForStage(stageKey?: StageKey, stageSubtype?: string): ScenePedagogy {
  switch (stageKey) {
    case "guide":
      return "intro";
    case "think":
      if (stageSubtype === "thinkObjectives") {
        return "objective";
      }
      if (stageSubtype === "thinkTask") {
        return "practice";
      }
      return "concept";
    case "discuss":
      return "practice";
    case "present":
      return "concept";
    case "evaluate":
      return "summary";
    case "check":
      return "practice";
    default:
      return "concept";
  }
}

export function resolveTemplateId(input: {
  scenePedagogy: ScenePedagogy;
  stageKey?: StageKey;
  stageSubtype?: string;
}): TemplateId {
  switch (input.stageKey) {
    case "guide":
      return "guideHeroDoubleVisual";
    case "think":
      if (input.stageSubtype === "thinkObjectives") {
        return "thinkGoalGrid";
      }
      if (input.stageSubtype === "thinkTask") {
        return "thinkTaskBoard";
      }
      return "thinkKnowledgeFocus";
    case "discuss":
      return "discussQuestionBoard";
    case "present":
      return "presentShowcase";
    case "evaluate":
      return "evaluateCriteria";
    case "check":
      return "checkQuiz";
    default:
      return templateIdForPedagogy(input.scenePedagogy);
  }
}

export function sanitizeSceneTitle(title: string, fallback: string) {
  const compacted = compactStudentText(title, 60);
  if (compacted) {
    return compacted;
  }

  const fallbackValue = compactStudentText(fallback, 60);
  return fallbackValue || fallback;
}

export function sanitizeNarrationLines(lines: string[]) {
  return Array.from(
    new Set(
      lines
        .map((line) => compactStudentText(line, 56))
        .filter((line) => line.length >= 6),
    ),
  ).slice(0, 3);
}

export function outlineQualityIssues(outlines: SceneOutline[], selection: TeachingSelection) {
  const issues: string[] = [];
  const titles = new Set<string>();
  const sixPlusOneMode = outlines.some((outline) => outline.stageKey);

  if (outlines.length < selection.pageRange.min || outlines.length > selection.pageRange.max) {
    issues.push("page_count_out_of_range");
  }

  if (sixPlusOneMode) {
    const stageSequence = outlines.map((outline) => outline.stageKey).filter(Boolean) as StageKey[];
    const normalizedSequence = Array.from(new Set(stageSequence));
    const expectedSequence: StageKey[] = ["guide", "think", "discuss", "present", "evaluate", "check"];
    if (!expectedSequence.every((item) => normalizedSequence.includes(item))) {
      issues.push("missing_required_stages");
    }
    if (normalizedSequence.join(">") !== expectedSequence.join(">")) {
      issues.push("stage_sequence_invalid");
    }
  } else if (!["intro", "objective", "exampleWorked", "practice", "summary"].every((item) => outlines.some((outline) => outline.scenePedagogy === item))) {
    issues.push("missing_required_pedagogies");
  }

  for (const outline of outlines) {
    const title = sanitizeSceneTitle(outline.title, `第 ${outline.order} 页`);
    if (isDirtyStudentFacingText(outline.title)) {
      issues.push(`duplicate_or_invalid_title:${outline.sceneId}`);
    }
    if (!title || titles.has(title)) {
      issues.push(`duplicate_or_invalid_title:${outline.sceneId}`);
    } else {
      titles.add(title);
    }

    if ([...outline.keyPoints, ...outline.mustInclude].some((item) => isDirtyStudentFacingText(item))) {
      issues.push(`dirty_outline_text:${outline.sceneId}`);
    }

    if (outline.stageKey === "guide" && !outline.mustInclude.some((item) => /[？?]|思考|观察|为什么|怎样|如何/.test(item))) {
      issues.push(`intro_without_question:${outline.sceneId}`);
    }
    if (!outline.stageKey && outline.scenePedagogy === "intro" && !outline.mustInclude.some((item) => /[？?]|思考|观察|为什么|怎样|如何/.test(item))) {
      issues.push(`intro_without_question:${outline.sceneId}`);
    }
    if (outline.stageKey === "discuss" && outline.mustInclude.filter((item) => compactStudentText(item, TEXT_LIMITS.practiceTask)).length === 0) {
      issues.push(`practice_without_tasks:${outline.sceneId}`);
    }
    if (outline.stageKey === "check" && outline.mustInclude.filter((item) => compactStudentText(item, TEXT_LIMITS.practiceTask)).length === 0) {
      issues.push(`practice_without_tasks:${outline.sceneId}`);
    }
    if (!outline.stageKey && outline.scenePedagogy === "exampleWorked" && !outline.mustInclude.some((item) => compactStudentText(item, TEXT_LIMITS.exampleProblem).length >= 8)) {
      issues.push(`example_without_problem:${outline.sceneId}`);
    }
    if (!outline.stageKey && outline.scenePedagogy === "practice" && outline.mustInclude.filter((item) => compactStudentText(item, TEXT_LIMITS.practiceTask)).length === 0) {
      issues.push(`practice_without_tasks:${outline.sceneId}`);
    }
    if (!outline.stageKey && outline.scenePedagogy === "summary") {
      const overlap = outline.mustInclude.filter((item) => outline.keyPoints.includes(item));
      if (overlap.length >= Math.min(2, outline.mustInclude.length) && overlap.length > 0) {
        issues.push(`summary_repeats_previous:${outline.sceneId}`);
      }
    }
  }

  return Array.from(new Set(issues));
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function buildDeckPlan(selection: TeachingSelection): DeckPage[] {
  const requestedTotal = clamp(
    selection.pageTypeDistribution.lecture +
      selection.pageTypeDistribution.example +
      selection.pageTypeDistribution.practice +
      selection.pageTypeDistribution.summary,
    selection.pageRange.min,
    selection.pageRange.max,
  );

  let exampleCount = selection.pageTypeDistribution.example >= 2 && requestedTotal >= 9 ? 2 : 1;
  let practiceCount = selection.pageTypeDistribution.practice >= 2 && requestedTotal >= 9 ? 2 : 1;
  const fixedCount = 1 + 1 + 1;
  while (requestedTotal - (fixedCount + exampleCount + practiceCount) < 1) {
    if (exampleCount > 1) {
      exampleCount -= 1;
      continue;
    }
    if (practiceCount > 1) {
      practiceCount -= 1;
      continue;
    }
    break;
  }

  const conceptCount = Math.max(1, requestedTotal - (fixedCount + exampleCount + practiceCount));
  const pages: DeckPage[] = [];
  let index = 1;

  pages.push({ pedagogy: "intro", sceneType: "cover", index: index++ });
  pages.push({ pedagogy: "objective", sceneType: "lecture", index: index++ });
  for (let conceptIndex = 0; conceptIndex < conceptCount; conceptIndex += 1) {
    pages.push({ pedagogy: "concept", sceneType: "lecture", index: index++ });
  }
  for (let exampleIndex = 0; exampleIndex < exampleCount; exampleIndex += 1) {
    pages.push({ pedagogy: "exampleWorked", sceneType: "example", index: index++ });
  }
  for (let practiceIndex = 0; practiceIndex < practiceCount; practiceIndex += 1) {
    pages.push({ pedagogy: "practice", sceneType: "practice", index: index++ });
  }
  pages.push({ pedagogy: "summary", sceneType: "summary", index: index++ });

  return pages;
}

function deriveIntroQuestion(context: LessonPlanContext, chapter: string) {
  const guidePrompt = deriveStageSubsectionItems(context, "guide", [/导入|情境|提问|问题/u], 2, TEXT_LIMITS.introQuestion, 4)[0];
  if (guidePrompt) {
    return guidePrompt;
  }

  const directQuestion = studentQuestionPool([...context.classroomQuestions, ...context.examplesAndExercises, ...context.teachingFlow], 3)[0];
  if (directQuestion) {
    return directQuestion;
  }

  const firstExercise = studentTextPool(context.examplesAndExercises, {
    limit: 2,
    maxLength: 34,
    minimumLength: 4,
  })[0];
  if (firstExercise) {
    return `请先思考：${summarizeText(firstExercise, 30)}？`;
  }

  if (/热能|吸热|放热|自热|冷敷/.test(`${context.lessonTitle} ${chapter} ${context.summary}`)) {
    return "自热食品为什么会变热，冷敷袋为什么会变冷？";
  }

  return `围绕“${context.lessonTitle || chapter}”，这节课最值得先解决的问题是什么？`;
}

function deriveIntroContext(context: LessonPlanContext) {
  const guideContext = deriveStageSubsectionItems(context, "guide", [/导入|情境|素材|展示/u], 2, TEXT_LIMITS.introContext, 2)[0];
  if (guideContext) {
    return summarizeText(guideContext, TEXT_LIMITS.introContext);
  }

  const firstExample = studentTextPool(context.examplesAndExercises, { limit: 2, maxLength: 42, minimumLength: 2 })[0];
  if (firstExample) {
    return summarizeText(firstExample, 42);
  }

  const flowLead = studentTextPool(context.teachingFlow, { limit: 2, maxLength: 42, minimumLength: 2 })[0];
  if (flowLead) {
    return summarizeText(flowLead, 42);
  }

  return summarizeText(compactStudentText(context.summary, 42) || context.lessonTitle, 42);
}

function extractMatchingItems(source: string[], title: string, fallback: string[], limit: number) {
  const titleKeywords = uniqueList(toStatements(title).flatMap((item) => item.split(/[，、\s]/)), 6, 1);
  const matched = source.filter((item) => titleKeywords.some((keyword) => keyword && item.includes(keyword)));
  const merged = matched.length ? [...matched, ...fallback] : [...source, ...fallback];
  return uniqueList(merged, limit, 2);
}

function studentTextPool(values: string[], options: { limit: number; maxLength: number; minimumLength?: number }) {
  return sanitizeList(values, options, createSanitizationReport());
}

function expandProcessItems(values: string[], limit: number, maxLength: number) {
  return uniqueList(
    values
      .flatMap((item) => toStatements(item))
      .map((item) => normalizeStudentLine(item, maxLength))
      .filter((item) => item && !isStageHeadingNoise(item) && !isSectionCueLike(item)),
    limit,
    2,
  );
}

function studentQuestionPool(values: string[], limit: number) {
  return studentTextPool(
    values.map((item) => extractQuestionClause(item) || item),
    { limit, maxLength: TEXT_LIMITS.introQuestion, minimumLength: 4 },
  ).filter((item) => /[？?]$/.test(item) || /为什么|怎样|如何|是否|能否|什么|哪/.test(item));
}

function deriveWorkedProblem(context: LessonPlanContext, outline: SceneOutline) {
  const candidates = studentTextPool([...outline.mustInclude, ...context.examplesAndExercises, ...context.classroomQuestions], {
    limit: 8,
    maxLength: TEXT_LIMITS.exampleProblem,
    minimumLength: 4,
  });
  return candidates[0] ?? `请围绕“${outline.title}”完成一道典型题。`;
}

function deriveWorkedAnswer(problem: string, keyPoints: string[]) {
  const explicitFraction = problem.match(/(?:写作|表示为)\s*([0-9]+\/[0-9]+)/);
  if (explicitFraction?.[1]) {
    return `答案：${explicitFraction[1]}`;
  }

  const averageSplit = problem.match(/(\d+)个[^，。；]*平均分(?:给|成)\s*(\d+)/);
  if (averageSplit) {
    const total = Number(averageSplit[1]);
    const count = Number(averageSplit[2]);
    if (count > 0 && Number.isFinite(total) && Number.isFinite(count)) {
      const result = total / count;
      if (Number.isInteger(result)) {
        return `答案：每份是 ${result}`;
      }
      return `答案：每份是 ${total}/${count}`;
    }
  }

  const heating = problem.match(/属于[^，。；]*?(放热|吸热)/);
  if (heating?.[1]) {
    return `答案：该变化属于${heating[1]}反应。`;
  }

  const keyword = uniqueList(keyPoints, 2, 2)[0];
  if (keyword) {
    return `结论：用“${summarizeText(keyword, 20)}”解释题目中的现象或结果。`;
  }

  return "结论：根据题目条件完成判断，并能说明理由。";
}

function deriveWorkedSteps(problem: string, keyPoints: string[]) {
  const cleanedProblem = cleanStudentText(problem);
  const steps = [
    `先圈出题目中的关键信息：${summarizeText(cleanedProblem, 22)}`,
    `再联系本课核心概念：${summarizeText(uniqueList(keyPoints, 1, 2)[0] ?? "本课重点", 18)}`,
    "最后写出结论，并用一句话说明依据。",
  ];
  return uniqueList(steps, 3, 6);
}

function derivePracticeTasks(context: LessonPlanContext, title: string) {
  const practicePool = studentTextPool(extractMatchingItems(context.examplesAndExercises, title, context.keyPoints, 8), {
    limit: 6,
    maxLength: TEXT_LIMITS.practiceTask,
    minimumLength: 4,
  }).filter((item) => !/[？?]$/.test(item) || /判断|解释|说明|完成|写出|比较/.test(item));

  if (practicePool.length) {
    return practicePool.slice(0, 3);
  }

  return [`请根据“${title}”设计 1 道课堂巩固题，并口头说明理由。`];
}

function deriveStagePracticeTasks(context: LessonPlanContext, title: string, stageKey: "discuss" | "check", labels: RegExp[]) {
  const stagePool = deriveStageSubsectionItems(context, stageKey, labels, 6, TEXT_LIMITS.practiceTask, 2).filter(Boolean);
  if (stagePool.length) {
    return stagePool;
  }

  return derivePracticeTasks(context, title);
}

function deriveCheckTasksForOutline(context: LessonPlanContext, outline: SceneOutline) {
  const title = String(outline.title ?? "");
  const labelMatcher = /能力提升|加餐|分层/u.test(title)
    ? [/能力提升|加餐|分层检测/u]
    : /基础达标|基础/u.test(title)
      ? [/基础达标|基础题/u]
      : [/基础达标|能力提升|检测|达标|加餐/u];

  const directTasks = groupStructuredPracticeTasks(outline.mustInclude, 3).filter((item) => !isCheckMetaTask(item));
  if (directTasks.length) {
    return directTasks;
  }

  const labeledStageTasks = groupStructuredPracticeTasks(
    deriveStageSubsectionItemsByLabel(context, "check", labelMatcher, 8, 220, 2),
    4,
  ).filter((item) => !isCheckMetaTask(item));
  if (labeledStageTasks.length) {
    return labeledStageTasks;
  }

  const stageTasks = groupStructuredPracticeTasks(
    deriveStageSubsectionItems(context, "check", [/基础达标|能力提升|检测|达标|加餐/u], 8, 220, 2),
    4,
  ).filter((item) => !isCheckMetaTask(item));
  if (stageTasks.length) {
    return stageTasks;
  }

  return derivePracticeTasks(context, outline.title).filter((item) => !isCheckMetaTask(item));
}

function hasStructuredCheckOptions(values: string[]) {
  return values.some((item) => /^[A-D][.．、]/mu.test(String(item ?? "")));
}

function deriveSummaryKnowledge(context: LessonPlanContext) {
  return studentTextPool([...context.keyPoints, ...context.difficultPoints, ...context.teachingObjectives], {
    limit: 4,
    maxLength: TEXT_LIMITS.summaryItem,
    minimumLength: 2,
  });
}

function deriveSummaryMethods(context: LessonPlanContext) {
  return studentTextPool([...context.blackboardDesign, ...context.teachingFlow, ...context.teachingStages], {
    limit: 4,
    maxLength: TEXT_LIMITS.summaryItem,
    minimumLength: 2,
  });
}

function deriveSummaryPitfalls(context: LessonPlanContext) {
  return studentTextPool([...context.difficultPoints, ...context.keyPoints], {
    limit: 4,
    maxLength: TEXT_LIMITS.summaryItem,
    minimumLength: 2,
  });
}

function deriveEvaluateKnowledge(context: LessonPlanContext, outline: SceneOutline) {
  const stageDriven = deriveStageSubsectionItems(context, "evaluate", [/归纳1|核心知识|决定因素|宏观|微观|评价标准|归纳总结/u], 8, TEXT_LIMITS.summaryItem, 2);
  const evidenceDriven = deriveStageEvidenceItems(context, "evaluate", [/归纳1|核心知识|决定因素|宏观|微观|评价标准|归纳总结/u], 8, TEXT_LIMITS.summaryItem, 2);
  const filtered = filterEvaluationItems(
    [...stageDriven, ...evidenceDriven, ...outline.keyPoints, ...outline.mustInclude, ...deriveSummaryKnowledge(context)].filter(
      (item) => !isSectionCueLike(item) && !/核心知识精讲|归纳总结|典型应用/u.test(String(item ?? "")),
    ),
    4,
    /决定因素|宏观|微观|断键|成键|总能量|能量变化|吸热|放热|依据|判断/u,
  );
  if (filtered.length) {
    return filtered
      .map((item) => normalizeStudentLine(item, TEXT_LIMITS.summaryItem))
      .filter(Boolean)
      .map((item) => {
        if (/断键|成键/.test(item) && /总能量|宏观|微观/.test(item)) {
          return "判断反应吸热还是放热，要同时看断键成键的能量变化和反应前后总能量的高低。";
        }
        if (/断键|成键/.test(item)) {
          return "从微观上看，断键要吸收能量，成键会放出能量，两者比较后才能判断反应热。";
        }
        if (/总能量|宏观/.test(item)) {
          return "从宏观上看，反应物总能量高于生成物时表现为放热，反之表现为吸热。";
        }
        return item;
      })
      .slice(0, 3);
  }
  return [
    "判断反应吸热还是放热，先看断键吸收和成键放出的能量大小。",
    "再看反应物与生成物总能量的高低，形成微观与宏观相统一的判断。",
  ];
}

function deriveEvaluateMethods(context: LessonPlanContext, outline: SceneOutline) {
  const stageDriven = deriveStageSubsectionItems(context, "evaluate", [/归纳1|决定因素|宏观|微观|解析|点拨|归纳总结/u], 10, TEXT_LIMITS.summaryItem, 2);
  const stageLabeled = deriveStageEvidenceItems(context, "evaluate", [/归纳1|决定因素|宏观|微观|解析|点拨|归纳总结/u], 10, TEXT_LIMITS.summaryItem, 2);
  const evidenceDriven = deriveStageEvidenceText(context, "evaluate", 12, TEXT_LIMITS.summaryItem, 2);
  const filtered = filterEvaluationItems(
    [...stageDriven, ...stageLabeled, ...outline.mustInclude, ...evidenceDriven]
      .filter((item) => !isSectionCueLike(item))
      .filter((item) => !/所有的|大多数|典型应用|分类汇总/u.test(String(item ?? ""))),
    4,
    /断键|成键|总能量|放热|吸热|判断|决定因素|微观|宏观/u,
  );
  if (filtered.length) {
    return filtered
      .map((item) => normalizeStudentLine(item, TEXT_LIMITS.summaryItem))
      .filter(Boolean)
      .map((item) => {
        if (/放热|吸热/.test(item) && /判断|依据|决定因素/.test(item)) {
          return "作判断时不要只背结论，要把依据说完整：先比断键与成键，再比总能量高低。";
        }
        if (/断键|成键/.test(item)) {
          return "先比较断键吸收与成键放出的能量，放出更多时是放热，吸收更多时是吸热。";
        }
        if (/总能量/.test(item)) {
          return "也可以从能量图判断：反应物总能量高，生成物总能量低，这一类通常表现为放热。";
        }
        return item;
      })
      .slice(0, 3);
  }
  return [
    "先比较断键吸收与成键放出的能量，确定反应热的方向。",
    "再结合能量图比较反应物和生成物总能量，完成宏观判断。",
  ];
}

function deriveEvaluatePitfalls(context: LessonPlanContext, outline: SceneOutline) {
  const stageDriven = deriveStageSubsectionItems(context, "evaluate", [/易错|强调|注意|条件|点拨/u], 6, TEXT_LIMITS.summaryItem, 2);
  const evidenceDriven = deriveStageEvidenceText(context, "evaluate", 8, TEXT_LIMITS.summaryItem, 2);
  const filtered = filterEvaluationItems(
    [...stageDriven, ...evidenceDriven, ...outline.keyPoints, ...deriveSummaryPitfalls(context)].filter(
      (item) => !/典型应用|分类汇总/u.test(String(item ?? "")),
    ),
    3,
    /不一定|条件|物理变化|化学变化|易错|注意|误区|提醒|混淆/u,
  );
  if (filtered.length) {
    return filtered
      .map((item) => normalizeStudentLine(item, TEXT_LIMITS.summaryItem))
      .filter(Boolean)
      .map((item) => {
        if (/加热/.test(item)) {
          return "需要加热才能发生的反应，不一定就是吸热反应，条件和反应热不能混为一谈。";
        }
        if (/物理变化|化学变化/.test(item)) {
          return "有能量变化的不一定都是化学变化，判断时还要看有没有新物质生成。";
        }
        return item;
      })
      .slice(0, 2);
  }
  return [
    "需要加热才能发生的反应，不一定就是吸热反应，条件和反应热不能混为一谈。",
    "有能量变化的不一定都是化学变化，还要看有没有新物质生成。",
  ];
}

function deriveStageEvidenceText(
  context: LessonPlanContext,
  stageKey: StageKey,
  limit: number,
  maxLength: number,
  minimumLength = 2,
) {
  const evidenceIds = context.stageSections.find((stage) => stage.stageKey === stageKey)?.evidenceIds ?? [];
  const values = context.evidenceChunks
    .filter((chunk) => evidenceIds.includes(chunk.id))
    .flatMap((chunk) => toStatements(`${chunk.heading} ${chunk.content} ${chunk.summary}`));

  return studentTextPool(values, {
    limit,
    maxLength,
    minimumLength,
  }).filter((item) => !isStageHeadingNoise(item));
}

function deriveStageEvidenceItems(
  context: LessonPlanContext,
  stageKey: StageKey,
  labels: RegExp[],
  limit: number,
  maxLength: number,
  minimumLength = 2,
) {
  const stageDriven = context.stageSections
    .filter((stage) => stage.stageKey === stageKey)
    .flatMap((stage) => stage.subsections)
    .filter((subsection) => labels.some((pattern) => pattern.test(subsection.label)))
    .flatMap((subsection) => subsection.items);

  return studentTextPool(stageDriven, {
    limit,
    maxLength,
    minimumLength,
  });
}

function deriveStageSubsectionItems(
  context: LessonPlanContext,
  stageKey: StageKey,
  labels: RegExp[],
  limit: number,
  maxLength: number,
  minimumLength = 2,
) {
  const subsection = context.stageSections
    .filter((stage) => stage.stageKey === stageKey)
    .flatMap((stage) => stage.subsections)
    .find((item) => labels.some((pattern) => pattern.test(`${item.label} ${item.summary} ${(item.items ?? []).join(" ")}`)));

  const directItems = studentTextPool(subsection?.items ?? [], {
    limit,
    maxLength,
    minimumLength,
  });
  if (directItems.length) {
    return directItems;
  }

  const summaryItems = studentTextPool(subsection?.summary ? [subsection.summary] : [], {
    limit,
    maxLength,
    minimumLength,
  });
  if (summaryItems.length) {
    return summaryItems;
  }

  return [];
}

function deriveStageSubsectionItemsByLabel(
  context: LessonPlanContext,
  stageKey: StageKey,
  labels: RegExp[],
  limit: number,
  maxLength: number,
  minimumLength = 2,
) {
  const subsection = context.stageSections
    .filter((stage) => stage.stageKey === stageKey)
    .flatMap((stage) => stage.subsections)
    .find((item) => labels.some((pattern) => pattern.test(item.label)));

  const directItems = studentTextPool(subsection?.items ?? [], {
    limit,
    maxLength,
    minimumLength,
  });
  if (directItems.length) {
    return directItems;
  }

  const summaryItems = studentTextPool(subsection?.summary ? [subsection.summary] : [], {
    limit,
    maxLength,
    minimumLength,
  });
  if (summaryItems.length) {
    return summaryItems;
  }

  return [];
}

function deriveThinkTaskItems(outline: SceneOutline, context: LessonPlanContext) {
  const directItems = studentTextPool(outline.mustInclude, {
    limit: 4,
    maxLength: 220,
    minimumLength: 4,
  }).filter((item) => hasPracticeSignal(item) && !isSectionCueLike(item) && !/阅读指引|勾画实验现象/u.test(item));
  if (directItems.length >= 2) {
    return directItems;
  }

  const stageItems = deriveStageSubsectionItemsByLabel(context, "think", [/基础感知|实验现象与结论/u], 5, 220, 4).filter(
    (item) => hasPracticeSignal(item) && !isSectionCueLike(item),
  );
  if (stageItems.length) {
    return stageItems;
  }

  return studentTextPool([...outline.keyPoints, ...context.examplesAndExercises, ...context.classroomQuestions], {
    limit: 4,
    maxLength: 220,
    minimumLength: 4,
  }).filter((item) => hasPracticeSignal(item) && !isSectionCueLike(item));
}

function deriveObservationComparisonRows(outline: SceneOutline, context: LessonPlanContext) {
  const tasks = deriveThinkTaskItems(outline, context);
  const source = tasks.length
    ? tasks
    : studentTextPool([...outline.mustInclude, ...outline.keyPoints], {
        limit: 4,
        maxLength: 220,
        minimumLength: 4,
      });

  const rows = source
    .map((item) => simplifyInlineFormulaText(normalizeStudentLine(item, 180)))
    .filter(Boolean)
    .map((item) => {
      const subject =
        item.match(/^(.*?)(?:时|，|,|：|:)/u)?.[1]?.replace(/^(将|把|请|阅读)\s*/u, "").trim() ||
        summarizeText(item, 28);
      const observation = /感觉如何|触摸|温度|发热|降温|变化|现象/u.test(item)
        ? "关注温度变化、状态变化和可见现象"
        : "先抓住可观察现象";
      const conclusion = /吸热|放热/u.test(item) ? "用现象判断吸热或放热，并说明依据" : "把现象转化为可解释的结论";
      return `${subject} | ${observation} | ${conclusion}`;
    });

  return uniqueList(rows, 3, 4);
}

function deriveThinkExplanationPoints(outline: SceneOutline, context: LessonPlanContext) {
  const raw = deriveThinkKnowledgePoints(outline, context);
  const joined = [...raw, ...context.keyPoints, ...context.difficultPoints].join(" ");
  const points: string[] = [];

  if (/断开|断键|化学键/u.test(joined)) {
    points.push("从微观角度看，断开旧化学键需要吸收能量，形成新化学键会释放能量。");
  }
  if (/总能量|反应物|生成物|宏观/u.test(joined)) {
    points.push("从宏观角度看，要比较反应物总能量和生成物总能量的高低，能量降低通常表现为放热。");
  }
  if (/现象|实验|触摸|温度|观察/u.test(joined)) {
    points.push("课堂观察到的发热、降温等现象，只是判断入口，最终还要回到能量变化作解释。");
  }
  if (/加热|条件|吸热|放热/u.test(joined)) {
    points.push("反应是否需要加热是反应条件，不能直接等同于吸热或放热。");
  }
  if (/实验|比较|分类|归纳/u.test(joined)) {
    points.push("课堂上不仅要得到结论，还要把现象、依据和归纳结果连成完整表达。");
  }

  return uniqueList([...points, ...raw], 4, 2);
}

function deriveThinkTaskHint(outline: SceneOutline, context: LessonPlanContext) {
  const stageHint = deriveStageSubsectionItems(context, "think", [/结构导向|预判障碍|提示|规律|结论/u], 4, TEXT_LIMITS.practiceHint, 2).find(
    (item) => !isSectionCueLike(item) && !/[？?]$/.test(item) && !hasPracticeSignal(item),
  );
  if (stageHint) {
    return stageHint;
  }

  const focusHint = studentTextPool([...context.difficultPoints, ...context.keyPoints, ...outline.keyPoints], {
    limit: 3,
    maxLength: TEXT_LIMITS.practiceHint,
    minimumLength: 2,
  }).find((item) => !isSectionCueLike(item) && !/[？?]$/.test(item) && !hasPracticeSignal(item));
  if (focusHint) {
    return focusHint;
  }

  return (
    "先根据现象作判断，再补充理由。"
  );
}

function deriveThinkKnowledgePoints(outline: SceneOutline, context: LessonPlanContext) {
  const label = outline.title.replace(/^思[:：]/u, "").trim();
  if (/阅读|观察/.test(label)) {
    const readingItems = deriveStageSubsectionItems(context, "think", [/阅读|观察|阅读指引/u], 4, TEXT_LIMITS.conceptPoint, 2);
    if (readingItems.length) {
      return readingItems;
    }
  }

  if (/本质|初探|原理|微观|宏观/.test(label)) {
    const conceptItems = deriveStageSubsectionItems(context, "think", [/本质初探|原理|微观|宏观/u], 4, TEXT_LIMITS.conceptPoint, 2);
    if (conceptItems.length) {
      return conceptItems;
    }
  }

  const topicPoints = studentTextPool([...outline.mustInclude, ...outline.keyPoints], {
    limit: 4,
    maxLength: TEXT_LIMITS.conceptPoint,
    minimumLength: 2,
  });
  if (topicPoints.length) {
    return topicPoints;
  }

  return studentTextPool(
    [
      ...context.keyPoints,
      ...context.difficultPoints,
      ...context.teachingObjectives,
      ...context.examplesAndExercises,
      ...context.classroomQuestions,
    ],
    {
      limit: 4,
      maxLength: TEXT_LIMITS.conceptPoint,
      minimumLength: 2,
    },
  );
}

function deriveThinkKnowledgeEmphasis(outline: SceneOutline, context: LessonPlanContext) {
  const label = outline.title.replace(/^思[:：]/u, "").trim();

  if (/阅读|观察/.test(label)) {
    return (
      deriveStageSubsectionItems(context, "think", [/结构导向|阅读|观察|阅读指引/u], 1, TEXT_LIMITS.conceptEmphasis, 2)[0] ??
      studentTextPool(context.teachingObjectives, { limit: 1, maxLength: TEXT_LIMITS.conceptEmphasis, minimumLength: 2 })[0] ??
      "先读教材、勾画现象，再带着问题进入下一环节。"
    );
  }

  if (/本质|初探|原理|微观|宏观/.test(label)) {
    return (
      deriveStageSubsectionItems(context, "think", [/预判障碍|本质初探|原理|微观|宏观/u], 1, TEXT_LIMITS.conceptEmphasis, 2)[0] ??
      studentTextPool(context.difficultPoints, { limit: 1, maxLength: TEXT_LIMITS.conceptEmphasis, minimumLength: 2 })[0] ??
      "把宏观现象和微观解释对应起来，不能只记结论。"
    );
  }

  return (
    studentTextPool([...outline.keyPoints, ...context.difficultPoints], {
      limit: 1,
      maxLength: TEXT_LIMITS.conceptEmphasis,
      minimumLength: 2,
    })[0] ?? "结合教案提示理解本页重点。"
  );
}

function deriveThinkProcessSteps(outline: SceneOutline, context: LessonPlanContext) {
  const title = outline.title.replace(/^思[:：]/u, "").trim();
  if (/观察|感知|任务/u.test(title)) {
    return [
      "先看实验或情境中能直接观察到的变化。",
      "再判断这种变化指向吸热还是放热。",
      "最后用一句话说明判断依据，避免只写答案。",
    ];
  }

  const joined = [...outline.mustInclude, ...outline.keyPoints, ...context.keyPoints, ...context.difficultPoints].join(" ");
  if (/断键|成键|总能量|宏观|微观|能量/u.test(joined)) {
    return [
      "先从实验现象进入：温度升高或降低说明能量在转移。",
      "再从微观解释：断键吸能、成键放能，两者大小决定净变化。",
      "最后回到宏观模型：比较反应物和生成物总能量高低。",
    ];
  }

  return studentTextPool([...outline.mustInclude, ...outline.keyPoints], {
    limit: 3,
    maxLength: TEXT_LIMITS.processStep,
    minimumLength: 2,
  });
}

function derivePresentShowcaseSteps(outline: SceneOutline, context: LessonPlanContext) {
  const showcaseItems = expandProcessItems(
    deriveStageSubsectionItemsByLabel(context, "present", [/展示策略|展示任务/u], 4, 220, 2),
    6,
    TEXT_LIMITS.processStep,
  ).filter((item) => !/环节设计|预设\d|板书设计|教师提示|备课提示/u.test(item) && !isStageHeadingNoise(item));
  if (showcaseItems.length) {
    return showcaseItems
      .map((item) => simplifyInlineFormulaText(normalizeStudentLine(item, TEXT_LIMITS.processStep)))
      .filter(Boolean)
      .map((item) => item.replace(/^请\s*/, "").replace(/^一位基础较好的同学/u, "展示代表").replace(/^另一位同学/u, "另一位展示代表"))
      .slice(0, 3);
  }

  const evidenceShowcaseItems = expandProcessItems(
    deriveStageEvidenceItems(context, "present", [/展示任务|展示策略|展示|结论/u], 6, 220, 2),
    6,
    TEXT_LIMITS.processStep,
  ).filter(
    (item) => !/环节设计|预设\d|板书设计|教师提示|备课提示/u.test(item) && !isStageHeadingNoise(item),
  );
  if (evidenceShowcaseItems.length) {
    return evidenceShowcaseItems
      .map((item) => simplifyInlineFormulaText(normalizeStudentLine(item, TEXT_LIMITS.processStep)))
      .filter(Boolean)
      .map((item) => item.replace(/^一位基础较好的同学/u, "展示代表").replace(/^另一位同学/u, "另一位展示代表"))
      .slice(0, 3);
  }

  const topicPoints = expandProcessItems([...outline.mustInclude, ...outline.keyPoints], 6, TEXT_LIMITS.processStep).filter(
    (item) => !/环节设计|预设\d|板书设计|教师提示|备课提示/u.test(item) && !isStageHeadingNoise(item),
  );

  if (topicPoints.length) {
    return topicPoints
      .map((item) => simplifyInlineFormulaText(normalizeStudentLine(item, TEXT_LIMITS.processStep)))
      .filter(Boolean)
      .map((item) => item.replace(/^一位基础较好的同学/u, "展示代表").replace(/^另一位同学/u, "另一位展示代表"))
      .slice(0, 3);
  }

  const evidenceItems = expandProcessItems(deriveStageEvidenceText(context, "present", 8, 220, 2), 6, TEXT_LIMITS.processStep).filter(
    (item) =>
      /展示|总结|互评|画出|坐标轴|公式|板演|汇报/u.test(item) &&
      !/关注规范|备课提示|教师提示|环节设计|预设\d/u.test(item) &&
      !isStageHeadingNoise(item),
  );
  if (evidenceItems.length) {
    return evidenceItems
      .map((item) => simplifyInlineFormulaText(normalizeStudentLine(item, TEXT_LIMITS.processStep)))
      .filter(Boolean)
      .map((item) => item.replace(/^一位基础较好的同学/u, "展示代表").replace(/^另一位同学/u, "另一位展示代表"))
      .slice(0, 3);
  }

  return ["展示核心结论", "说清判断依据", "结合图示完成课堂归纳"];
}

function inferPresentVisualSpec(outline: SceneOutline, context: LessonPlanContext) {
  const joined = `${outline.title} ${outline.mustInclude.join(" ")} ${outline.keyPoints.join(" ")} ${context.summary}`;
  if (/坐标图|坐标轴|能量变化图|函数图|统计图|曲线图|示意图/u.test(joined)) {
    return "diagram";
  }
  if (/时间线|年代|先后|历程|发展过程/u.test(joined)) {
    return "process";
  }
  if (/流程|步骤|程序|路径|环节/u.test(joined)) {
    return "process";
  }
  if (/分类|对比|比较|异同|归纳/u.test(joined)) {
    return "comparisonTable";
  }
  return "process";
}

function normalizePresentTitle(title: string) {
  const text = String(title ?? "").trim();
  if (/能量变化坐标图|吸热反应|放热反应/u.test(text)) {
    return "展：能量变化图展示与结论归纳";
  }
  if (/展示|板演|汇报/u.test(text)) {
    return "展：展示交流";
  }
  return text;
}

function simplifyInlineFormulaText(value: string) {
  return String(value ?? "")
    .replace(/\$Ba\(OH\)_2\s*\\cdot\s*8H_2O\$/g, "Ba(OH)2·8H2O")
    .replace(/\$NH_4Cl\$/g, "NH4Cl")
    .replace(/\$CO_2\$/g, "CO2")
    .replace(/\$H_2O\$/g, "H2O")
    .replace(/\$HCl\$/g, "HCl");
}

function deriveEvaluateClassificationExamples(
  context: LessonPlanContext,
  outline: SceneOutline,
  matcher: RegExp,
  fallback: string[],
) {
  const stageDriven = deriveStageSubsectionItems(context, "evaluate", [/归纳2|分类|汇总表|典型应用/u], 12, 120, 2);
  const evidenceDriven = deriveStageEvidenceText(context, "evaluate", 12, 120, 2);
  const direct = studentTextPool([...outline.mustInclude, ...outline.keyPoints], {
    limit: 8,
    maxLength: 120,
    minimumLength: 2,
  });

  const picked = uniqueList(
    [...stageDriven, ...evidenceDriven, ...direct]
      .map((item) => normalizeStudentLine(item, 120))
      .filter((item) => item && matcher.test(item) && !isEvaluateHeaderLike(item) && !isStageHeadingNoise(item)),
    4,
    2,
  );

  return picked.length ? picked : fallback;
}

function filterOverviewFocusItems(values: string[]) {
  return studentTextPool(
    values.filter(
      (item) =>
        !/归纳\d*|核心知识精讲|典型应用|基础达标|能力提升|当堂检测|课堂检测|评价标准|展示任务|讨论内容|点评建议|纠错提醒/.test(
          String(item ?? ""),
        ),
    ),
    {
      limit: 4,
      maxLength: TEXT_LIMITS.successCriteria,
      minimumLength: 2,
    },
  );
}

function deriveOverviewObjectives(context: LessonPlanContext) {
  const stageDriven = context.stageSections
    .filter((stage) => stage.stageKey === "think")
    .flatMap((stage) => stage.subsections)
    .filter((subsection) => /课程标准|学习目标|教学目标|目标/.test(subsection.label))
    .flatMap((subsection) => subsection.items);

  const pooled = studentTextPool(stageDriven.length ? stageDriven : context.teachingObjectives, {
    limit: 4,
    maxLength: TEXT_LIMITS.objectiveItem,
    minimumLength: 2,
  });
  return pooled;
}

function deriveOverviewFocus(context: LessonPlanContext) {
  const stageDriven = context.stageSections
    .filter((stage) => stage.stageKey === "think")
    .flatMap((stage) => stage.subsections)
    .filter((subsection) => /重点难点|重点|难点/.test(subsection.label))
    .flatMap((subsection) => subsection.items);

  const pooled = filterOverviewFocusItems(stageDriven.length ? stageDriven : [...context.keyPoints, ...context.difficultPoints]);
  return pooled;
}

function limitStageBuckets<T>(buckets: T[], maximum: number) {
  return buckets.slice(0, maximum);
}

function inferThinkBuckets(items: string[]) {
  const normalized = studentTextPool(items, {
    limit: 8,
    maxLength: TEXT_LIMITS.practiceTask,
    minimumLength: 2,
  });

  const reading = normalized.filter((item) => /阅读|勾画|阅读指引/u.test(item));
  const task = normalized.filter(
    (item) => !reading.includes(item) && /实验现象|感受|触摸|任务|完成|说明|判断|填写|思考|计算|画出|比较|讨论|结论/u.test(item),
  );
  const concept = normalized.filter((item) => !reading.includes(item) && !task.includes(item));

  return {
    reading: uniqueList(reading, 3, 2),
    task: uniqueList(task, 3, 2),
    concept: uniqueList(concept, 3, 2),
  };
}

function buildThinkClassroomBuckets(subsections: Array<{ label: string; items: string[]; evidenceIds: string[] }>) {
  const buckets = subsections.reduce(
    (acc, subsection) => {
      const labelText = `${subsection.label} ${subsection.items.join(" ")}`;
      const inferred = inferThinkBuckets(subsection.items);
      const add = (target: "task" | "concept", items: string[]) => {
        if (!items.length) {
          return;
        }
        acc[target].items.push(...items);
        acc[target].evidenceIds.push(...subsection.evidenceIds);
      };

      if (/本质|初探|原理|微观|宏观|规律|模型|为什么/u.test(labelText)) {
        add("concept", subsection.items);
        return acc;
      }

      const taskItems = uniqueList([...inferred.reading, ...inferred.task], 6, 2);
      if (taskItems.length) {
        add("task", taskItems);
      }
      if (inferred.concept.length) {
        add("concept", inferred.concept);
      }
      if (!taskItems.length && !inferred.concept.length) {
        add("task", subsection.items);
      }
      return acc;
    },
    {
      task: { label: "观察任务与基础感知", items: [] as string[], evidenceIds: [] as string[] },
      concept: { label: "本质理解与方法建构", items: [] as string[], evidenceIds: [] as string[] },
    },
  );

  const result: Array<{ label: string; items: string[]; evidenceIds: string[] }> = [];
  const taskItems = uniqueList(buckets.task.items, 6, 2);
  const conceptItems = uniqueList(buckets.concept.items, 6, 2);

  if (taskItems.length) {
    result.push({
      label: buckets.task.label,
      items: taskItems,
      evidenceIds: uniqueList(buckets.task.evidenceIds, 6, 1),
    });
  }
  if (conceptItems.length) {
    result.push({
      label: buckets.concept.label,
      items: conceptItems,
      evidenceIds: uniqueList(buckets.concept.evidenceIds, 6, 1),
    });
  }

  return result.length ? result.slice(0, 2) : subsections.slice(0, 2);
}

function inferThinkSubtype(label: string): SixPlusOneSubtype {
  if (/课程标准|学习目标|教学目标|目标|重点难点|重点|难点/.test(label)) {
    return "thinkObjectives";
  }
  if (/基础感知|导学任务|课堂任务|任务/.test(label)) {
    return "thinkTask";
  }
  return "thinkKnowledge";
}

function createStageOutline(params: {
  order: number;
  title: string;
  sceneType: SceneOutline["sceneType"];
  stageKey: StageKey;
  stageLabel: string;
  stageOrder: number;
  stageSubtype: SixPlusOneSubtype;
  keyPoints: string[];
  mustInclude: string[];
  evidenceIds: string[];
  suggestedAssets: string[];
  teachingGoal: string;
  pageIntent: string;
  visualSpec: VisualSpec;
  mustShowProblem?: boolean;
  mustShowWorkedSteps?: boolean;
}): SceneOutline {
  const scenePedagogy = scenePedagogyForStage(params.stageKey, params.stageSubtype);

  return {
    sceneId: `scene_${params.order}`,
    order: params.order,
    title: params.title,
    sceneType: params.sceneType,
    scenePedagogy,
    stageKey: params.stageKey,
    stageLabel: params.stageLabel,
    stageOrder: params.stageOrder,
    stageSubtype: params.stageSubtype,
    sourceStrictness: "lessonPlanOnly",
    teachingGoal: params.teachingGoal,
    pageIntent: params.pageIntent,
    keyPoints: params.keyPoints,
    mustInclude: params.mustInclude,
    suggestedAssets: params.suggestedAssets,
    recommendedVisual: params.visualSpec,
    layoutHint: resolveTemplateId({ scenePedagogy, stageKey: params.stageKey, stageSubtype: params.stageSubtype }),
    evidenceIds: params.evidenceIds,
    mustShowProblem: Boolean(params.mustShowProblem),
    mustShowWorkedSteps: Boolean(params.mustShowWorkedSteps),
    visualSpec: params.visualSpec,
  };
}

function splitIntoChunks<T>(items: T[], chunkSize: number) {
  if (items.length === 0) {
    return [];
  }

  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

function buildStageDrivenTitle(params: {
  stageKey: StageKey;
  stageLabel: string;
  label?: string;
  items?: string[];
  fallback: string;
}) {
  const rawLabel = compactStudentText(params.label ?? "", 20);
  const itemSeed = studentTextPool(params.items ?? [], { limit: 1, maxLength: 20, minimumLength: 2 })[0];

  let core = rawLabel || itemSeed || params.fallback;
  core = core.replace(/^(导|思|议|展|评|检)[:：]\s*/u, "").trim() || params.fallback;

  switch (params.stageKey) {
    case "guide":
      if (!/[问题|导入|情境]/.test(core)) {
        core = "问题导入与学习任务";
      }
      break;
    case "think":
      if (/课程标准|学习目标|教学目标/.test(core)) {
        core = "学习目标与核心任务";
      } else if (/重点难点|重点|难点/.test(core)) {
        core = "重点难点与转化抓手";
      } else if (/基础感知|导学任务|课堂任务|任务/.test(core)) {
        core = rawLabel || "基础感知与导学任务";
      }
      break;
    case "discuss":
      if (!rawLabel && !itemSeed) {
        core = "问题讨论与路径判断";
      }
      break;
    case "present":
      if (!rawLabel && !itemSeed) {
        core = "展示结论与证据";
      }
      break;
    case "evaluate":
      if (!rawLabel && !itemSeed) {
        core = "评价标准与纠错";
      }
      break;
    case "check":
      if (!rawLabel && !itemSeed) {
        core = "当堂检测与反馈";
      }
      break;
  }

  return `${params.stageLabel}：${sanitizeSceneTitle(core, params.fallback)}`;
}

function isThinkOverviewLikeLabel(label: string) {
  return /课程标准|学习目标|教学目标|目标|重点难点|重点|难点/.test(label);
}

function buildStagePageCaps(maxPages: number, includeOverview: boolean) {
  const caps: Record<StageKey, number> = {
    guide: 1,
    think: 2,
    discuss: 1,
    present: 1,
    evaluate: 2,
    check: 2,
  };

  const reserved = includeOverview ? 1 : 0;
  let extras = Math.max(0, maxPages - reserved - Object.values(caps).reduce((sum, value) => sum + value, 0));
  const extraOrder: StageKey[] = ["discuss", "evaluate", "check"];
  for (const stageKey of extraOrder) {
    if (extras <= 0) {
      break;
    }
    caps[stageKey] += 1;
    extras -= 1;
  }

  return caps;
}

function buildSixPlusOnePageTarget(selection: TeachingSelection) {
  const minimum = Math.max(6, selection.pageRange.min);
  const requestedMaximum = Math.max(minimum, selection.pageRange.max);
  return Math.min(requestedMaximum, Math.max(minimum, 10));
}

function buildLessonPlanOverviewOutline(selection: TeachingSelection, context: LessonPlanContext, order: number): SceneOutline | null {
  const overviewObjectives = deriveOverviewObjectives(context);
  const overviewFocus = deriveOverviewFocus(context);

  if (!overviewObjectives.length && !overviewFocus.length) {
    return null;
  }

  return {
    sceneId: `scene_${order}`,
    order,
    title: overviewObjectives.length && overviewFocus.length ? "教学目标与重点难点" : overviewObjectives.length ? "教学目标与课堂任务" : "重点难点与学习抓手",
    sceneType: "lecture",
    scenePedagogy: "objective",
    stageLabel: "",
    stageOrder: 1,
    stageSubtype: "",
    sourceStrictness: "lessonPlanOnly",
    teachingGoal: "先明确本课目标和重难点，再进入教案环节。",
    pageIntent: "把教案中已写明的教学目标和重点难点集中呈现。",
    keyPoints: overviewObjectives.length ? overviewObjectives : overviewFocus.slice(0, 4),
    mustInclude: overviewFocus.length ? overviewFocus : overviewObjectives.slice(0, 3),
    suggestedAssets: ["目标栏", "重点提示", "难点提醒"],
    recommendedVisual: "none",
    layoutHint: templateIdForPedagogy("objective"),
    evidenceIds: pickEvidenceIds(context, [...overviewObjectives, ...overviewFocus, context.lessonTitle || selection.chapter], 4),
    mustShowProblem: false,
    mustShowWorkedSteps: false,
    visualSpec: "none",
  };
}

function buildSixPlusOneOutlines(selection: TeachingSelection, context: LessonPlanContext): SceneOutline[] {
  const usedTitles = new Set<string>();
  const outlines: SceneOutline[] = [];
  const maxPages = buildSixPlusOnePageTarget(selection);
  const overviewOutline = buildLessonPlanOverviewOutline(selection, context, outlines.length + 1);
  const stagePageCaps = buildStagePageCaps(maxPages, Boolean(overviewOutline));
  const stageCounts = new Map<StageKey, number>();
  const addOutline = (outline: SceneOutline) => {
    if (outlines.length >= maxPages) {
      return false;
    }
    if (outline.stageKey) {
      const currentCount = stageCounts.get(outline.stageKey) ?? 0;
      const cap = stagePageCaps[outline.stageKey];
      if (currentCount >= cap) {
        return false;
      }
    }
    let nextTitle = outline.title;
    let suffix = 2;
    while (usedTitles.has(nextTitle)) {
      nextTitle = `${outline.title}（${suffix}）`;
      suffix += 1;
    }
    usedTitles.add(nextTitle);
    outlines.push({ ...outline, title: nextTitle, order: outlines.length + 1, sceneId: `scene_${outlines.length + 1}` });
    if (outline.stageKey) {
      stageCounts.set(outline.stageKey, (stageCounts.get(outline.stageKey) ?? 0) + 1);
    }
    return true;
  };

  const stageSections = context.stageSections.length
    ? context.stageSections
    : [
        { stageKey: "guide" as const, stageLabel: "导", order: 1, summary: "", evidenceIds: context.evidenceChunks.slice(0, 1).map((item) => item.id), subsections: [] },
        { stageKey: "think" as const, stageLabel: "思", order: 2, summary: "", evidenceIds: context.evidenceChunks.slice(0, 3).map((item) => item.id), subsections: [] },
        { stageKey: "discuss" as const, stageLabel: "议", order: 3, summary: "", evidenceIds: context.evidenceChunks.slice(0, 3).map((item) => item.id), subsections: [] },
        { stageKey: "present" as const, stageLabel: "展", order: 4, summary: "", evidenceIds: context.evidenceChunks.slice(0, 3).map((item) => item.id), subsections: [] },
        { stageKey: "evaluate" as const, stageLabel: "评", order: 5, summary: "", evidenceIds: context.evidenceChunks.slice(0, 3).map((item) => item.id), subsections: [] },
        { stageKey: "check" as const, stageLabel: "检", order: 6, summary: "", evidenceIds: context.evidenceChunks.slice(0, 3).map((item) => item.id), subsections: [] },
      ];

  if (overviewOutline) {
    addOutline(overviewOutline);
  }

  for (const stage of stageSections) {
    if (outlines.length >= maxPages) {
      break;
    }
    if (stage.stageKey === "guide") {
      const prompt = studentQuestionPool(
        [
          ...stage.subsections.flatMap((item) => item.items),
          ...context.classroomQuestions,
          ...context.examplesAndExercises,
        ],
        2,
      )[0]
        ?? deriveIntroQuestion(context, selection.chapter);
      addOutline(
        createStageOutline({
          order: outlines.length + 1,
          title: buildStageDrivenTitle({
            stageKey: "guide",
            stageLabel: stage.stageLabel,
            label: context.lessonTitle || selection.chapter,
            items: [prompt, deriveIntroContext(context)],
            fallback: "问题导入与学习任务",
          }),
          sceneType: "cover",
          stageKey: "guide",
          stageLabel: stage.stageLabel,
          stageOrder: stage.order,
          stageSubtype: "guidePrompt",
          keyPoints: [deriveIntroContext(context)].filter(Boolean),
          mustInclude: [prompt],
          evidenceIds: stage.evidenceIds.slice(0, 3),
          suggestedAssets: ["情境图片", "实验现象"],
          teachingGoal: "用导入问题把学生带入本课情境。",
          pageIntent: "先导入，再进入后续思考任务。",
          visualSpec: "realPhoto",
          mustShowProblem: true,
        }),
      );
      continue;
    }

    if (stage.stageKey === "think") {
      const filteredSubsections = stage.subsections.length
        ? stage.subsections.filter((subsection) => !overviewOutline || !isThinkOverviewLikeLabel(subsection.label))
        : [
            { label: "学习目标", summary: stage.summary, items: context.teachingObjectives, evidenceIds: stage.evidenceIds },
            { label: "重点难点", summary: stage.summary, items: [...context.keyPoints, ...context.difficultPoints], evidenceIds: stage.evidenceIds },
            { label: "基础感知", summary: stage.summary, items: [...context.examplesAndExercises, ...context.classroomQuestions], evidenceIds: stage.evidenceIds },
          ];
      const subsections = filteredSubsections.length
        ? filteredSubsections
        : [
            {
              label: "核心知识思考",
              summary: stage.summary,
              items: studentTextPool(
                [
                  stage.summary,
                  ...context.examplesAndExercises,
                  ...context.classroomQuestions,
                  ...stage.subsections.flatMap((item) => item.items).filter((item) => item && !isThinkOverviewLikeLabel(item)),
                ],
                { limit: 4, maxLength: TEXT_LIMITS.conceptPoint, minimumLength: 2 },
              ),
              evidenceIds: stage.evidenceIds,
            },
          ];

      const normalizedSubsections = subsections.flatMap((subsection) => {
        const items = subsection.items.length ? subsection.items : [subsection.summary || stage.summary].filter(Boolean);
        if (subsection.label === stage.stageLabel || subsection.label === "思") {
          const buckets = inferThinkBuckets(items);
          const derived = [
            buckets.reading.length
              ? { label: "阅读观察", items: buckets.reading, evidenceIds: subsection.evidenceIds }
              : null,
            buckets.task.length
              ? { label: "基础感知", items: buckets.task, evidenceIds: subsection.evidenceIds }
              : null,
            buckets.concept.length
              ? { label: "本质初探", items: buckets.concept, evidenceIds: subsection.evidenceIds }
              : null,
          ].filter(Boolean) as Array<{ label: string; items: string[]; evidenceIds: string[] }>;
          return derived.length ? derived : [{ label: "核心知识思考", items, evidenceIds: subsection.evidenceIds }];
        }
        return [{ label: subsection.label, items, evidenceIds: subsection.evidenceIds }];
      });

      const classroomBuckets = buildThinkClassroomBuckets(normalizedSubsections);

      for (const subsection of classroomBuckets) {
        const subtype = inferThinkSubtype(subsection.label);
        const items = subsection.items;
        const keyPoints = studentTextPool(items, { limit: subtype === "thinkObjectives" ? 4 : 3, maxLength: TEXT_LIMITS.conceptPoint, minimumLength: 2 });
        const mustInclude =
          subtype === "thinkTask"
            ? studentTextPool(items, { limit: 4, maxLength: 220, minimumLength: 4 })
            : keyPoints;
        const title =
          buildStageDrivenTitle({
            stageKey: "think",
            stageLabel: stage.stageLabel,
            label:
              subtype === "thinkObjectives"
                ? /课程标准/.test(subsection.label)
                  ? "课程标准与学习目标"
                  : "学习目标"
                : subtype === "thinkTask"
                  ? subsection.label || "基础感知与任务"
                  : subsection.label || "核心知识思考",
            items,
            fallback: subtype === "thinkTask" ? "基础感知与导学任务" : "核心知识思考",
          });

        if (!addOutline(
          createStageOutline({
            order: outlines.length + 1,
            title,
            sceneType: "lecture",
            stageKey: "think",
            stageLabel: stage.stageLabel,
            stageOrder: stage.order,
            stageSubtype: subtype,
            keyPoints,
            mustInclude,
            evidenceIds: subsection.evidenceIds.slice(0, 4),
            suggestedAssets: subtype === "thinkObjectives" ? ["目标栏"] : subtype === "thinkTask" ? ["任务区", "现象对比"] : ["示意图", "理解路径"],
            teachingGoal: subtype === "thinkObjectives" ? "明确本课目标和要求。" : subtype === "thinkTask" ? "把思环节任务转成可观察、可记录、可判断的课堂任务。" : "围绕教案中的重点内容组织解释和建构。",
            pageIntent: "贴合教案中的“思”环节，但把零散提示整合成课堂可展示的一页。",
            visualSpec: subtype === "thinkObjectives" ? "none" : subtype === "thinkTask" ? "comparisonTable" : inferVisualSpec("concept", items.join(" ")),
            mustShowProblem: subtype === "thinkTask",
          }),
        )) {
          break;
        }
      }
      continue;
    }

    if (stage.stageKey === "discuss") {
      const subsectionBuckets = limitStageBuckets(
        (stage.subsections.length
        ? stage.subsections
        : [{ label: "讨论内容", summary: stage.summary, items: [...context.classroomQuestions, ...context.examplesAndExercises], evidenceIds: stage.evidenceIds }])
        .map((subsection) => ({
          label: subsection.label || "讨论内容",
          items: studentTextPool(
            subsection.items.length ? subsection.items : [subsection.summary || stage.summary].filter(Boolean),
            { limit: 6, maxLength: TEXT_LIMITS.practiceTask, minimumLength: 4 },
          ),
          evidenceIds: subsection.evidenceIds.length ? subsection.evidenceIds : stage.evidenceIds,
        }))
        .filter((bucket) => bucket.items.length > 0),
        1,
      );

      for (const bucket of subsectionBuckets) {
        const taskChunks = splitIntoChunks(bucket.items, 3);
        for (const chunk of taskChunks.length ? taskChunks : [["围绕教案中的核心问题开展小组讨论。"]]) {
          if (!addOutline(
            createStageOutline({
              order: outlines.length + 1,
              title: buildStageDrivenTitle({
                stageKey: "discuss",
                stageLabel: stage.stageLabel,
                label: bucket.label === stage.stageLabel ? "深度探究与问题讨论" : bucket.label,
                items: chunk,
                fallback: "问题讨论与路径判断",
              }),
              sceneType: "practice",
              stageKey: "discuss",
              stageLabel: stage.stageLabel,
              stageOrder: stage.order,
              stageSubtype: "discussTask",
              keyPoints: studentTextPool(chunk, { limit: 2, maxLength: TEXT_LIMITS.conceptPoint, minimumLength: 2 }),
              mustInclude: chunk,
              evidenceIds: bucket.evidenceIds.slice(0, 4),
              suggestedAssets: ["讨论问题", "记录区"],
              teachingGoal: "让学生围绕教案中的问题开展讨论。",
              pageIntent: "先独立思考，再小组交流。",
              visualSpec: "boardStyle",
              mustShowProblem: true,
            }),
          )) {
            break;
          }
        }
      }
      continue;
    }

    if (stage.stageKey === "present") {
      const subsectionBuckets = limitStageBuckets(
        (stage.subsections.length
        ? stage.subsections
        : [{ label: "展示任务", summary: stage.summary, items: [stage.summary].filter(Boolean), evidenceIds: stage.evidenceIds }])
        .map((subsection) => ({
          label: subsection.label || "展示任务",
          items: studentTextPool(
            subsection.items.length ? subsection.items : [subsection.summary || stage.summary].filter(Boolean),
            { limit: 6, maxLength: 220, minimumLength: 2 },
          ),
          evidenceIds: subsection.evidenceIds.length ? subsection.evidenceIds : stage.evidenceIds,
        })),
        1,
      );

      for (const bucket of subsectionBuckets) {
        const itemChunks = splitIntoChunks(bucket.items.length ? bucket.items : ["展示小组观点，并说明依据。"], 3);
        for (const chunk of itemChunks) {
          if (!addOutline(
            createStageOutline({
              order: outlines.length + 1,
              title: buildStageDrivenTitle({
                stageKey: "present",
                stageLabel: stage.stageLabel,
                label: bucket.label === stage.stageLabel ? "展示交流与板演纠错" : bucket.label,
                items: chunk,
                fallback: "展示结论与证据",
              }),
              sceneType: "lecture",
              stageKey: "present",
              stageLabel: stage.stageLabel,
              stageOrder: stage.order,
              stageSubtype: "presentTask",
              keyPoints: chunk.slice(0, 3),
              mustInclude: chunk,
              evidenceIds: bucket.evidenceIds.slice(0, 4),
              suggestedAssets: ["展示区", "结论区"],
              teachingGoal: "组织学生展示讨论结果。",
              pageIntent: "让展示内容和本课结论建立联系。",
              visualSpec: "process",
            }),
          )) {
            break;
          }
        }
      }
      continue;
    }

    if (stage.stageKey === "evaluate") {
      const subsectionBuckets = limitStageBuckets(
        (stage.subsections.length
        ? stage.subsections
        : [{ label: "评价标准", summary: stage.summary, items: [stage.summary].filter(Boolean), evidenceIds: stage.evidenceIds }])
        .map((subsection) => ({
          label: subsection.label || "评价标准",
          items: studentTextPool(
            subsection.items.length ? subsection.items : [subsection.summary || stage.summary].filter(Boolean),
            { limit: 6, maxLength: TEXT_LIMITS.summaryItem, minimumLength: 2 },
          ),
          evidenceIds: subsection.evidenceIds.length ? subsection.evidenceIds : stage.evidenceIds,
        }))
        .filter((bucket) => bucket.items.length > 0)
        .filter((bucket) => !(bucket.label.includes("核心知识精讲") && bucket.items.length <= 1)),
        2,
      );

      for (const bucket of subsectionBuckets) {
        if (!addOutline(
          createStageOutline({
            order: outlines.length + 1,
            title: buildStageDrivenTitle({
              stageKey: "evaluate",
              stageLabel: stage.stageLabel,
              label: bucket.label,
              items: bucket.items,
              fallback: "评价标准与纠错",
            }),
            sceneType: "summary",
            stageKey: "evaluate",
            stageLabel: stage.stageLabel,
            stageOrder: stage.order,
            stageSubtype: "evaluateSummary",
            keyPoints: bucket.items.slice(0, 3),
            mustInclude: bucket.items.slice(0, 4),
            evidenceIds: bucket.evidenceIds.slice(0, 4),
            suggestedAssets: ["评价标准", "纠错提醒"],
            teachingGoal: "围绕展示结果给出评价与纠错。",
            pageIntent: "把评价聚焦到教案要求的标准和误区。",
            visualSpec: "comparisonTable",
          }),
        )) {
          break;
        }
      }
      continue;
    }

    const subsectionBuckets = limitStageBuckets(
      (stage.subsections.length
      ? stage.subsections
      : [{ label: "当堂检测", summary: stage.summary, items: [...context.examplesAndExercises, ...context.classroomQuestions], evidenceIds: stage.evidenceIds }])
      .map((subsection) => ({
        label: subsection.label || "当堂检测",
        items: groupStructuredPracticeTasks(
          subsection.items.length ? subsection.items : [subsection.summary || stage.summary].filter(Boolean),
          4,
        ),
        evidenceIds: subsection.evidenceIds.length ? subsection.evidenceIds : stage.evidenceIds,
      })),
      2,
    );

    for (const bucket of subsectionBuckets) {
      const dedupedItems = uniqueList(bucket.items, 4, 2);
      const taskChunkSize = dedupedItems.some((item) => item.includes("\n") || item.length > 130) ? 1 : 2;
      const taskChunks = splitIntoChunks(dedupedItems.length ? dedupedItems : ["完成本节课当堂检测并核对依据。"], taskChunkSize);
      for (const chunk of taskChunks) {
        if (!addOutline(
          createStageOutline({
            order: outlines.length + 1,
            title: buildStageDrivenTitle({
              stageKey: "check",
              stageLabel: stage.stageLabel,
              label: bucket.label,
              items: chunk,
              fallback: "当堂检测与反馈",
            }),
            sceneType: "practice",
            stageKey: "check",
            stageLabel: stage.stageLabel,
            stageOrder: stage.order,
            stageSubtype: "checkQuiz",
            keyPoints: studentTextPool([...context.keyPoints, ...context.difficultPoints], { limit: 2, maxLength: TEXT_LIMITS.practiceHint, minimumLength: 2 }),
            mustInclude: chunk,
            evidenceIds: bucket.evidenceIds.slice(0, 4),
            suggestedAssets: ["检测题", "作答提示"],
            teachingGoal: "用教案中的检测任务检查课堂达成情况。",
            pageIntent: "让学生完成检测并回扣本课重点。",
            visualSpec: "boardStyle",
            mustShowProblem: true,
          }),
        )) {
          break;
        }
      }
    }
  }

  return outlines;
}

export function buildDeterministicOutlines(selection: TeachingSelection, context: LessonPlanContext): SceneOutline[] {
  if (context.lessonFlowMode === "6plus1") {
    return buildSixPlusOneOutlines(selection, context);
  }

  const deckPlan = buildDeckPlan(selection);
  const conceptTopics = studentTextPool([...context.keyPoints, ...context.difficultPoints, ...context.teachingObjectives, context.summary], {
    limit: 12,
    maxLength: TEXT_LIMITS.conceptPoint,
    minimumLength: 2,
  });
  const examples = studentTextPool(context.examplesAndExercises, { limit: 12, maxLength: TEXT_LIMITS.exampleProblem, minimumLength: 4 });
  const questions = studentQuestionPool(context.classroomQuestions, 12);
  const exampleSeeds = uniqueList([...examples, ...questions], 12, 4);
  const practiceSeeds = uniqueList([...examples, ...questions], 12, 4);
  const usedTitles = new Set<string>();
  let conceptIndex = 0;
  let exampleIndex = 0;
  let practiceIndex = 0;

  return deckPlan.map((page) => {
    let title = context.lessonTitle || selection.chapter;
    let keyPoints: string[] = [];
    let mustInclude: string[] = [];
    let suggestedAssets: string[] = [];
    let teachingGoal = "";
    let pageIntent = "";
    let visualBasis = "";
    let mustShowProblem = false;
    let mustShowWorkedSteps = false;

    if (page.pedagogy === "intro") {
      title = `问题导入：${context.lessonTitle || selection.chapter}`;
      keyPoints = [deriveIntroContext(context)];
      mustInclude = [deriveIntroQuestion(context, selection.chapter)];
      suggestedAssets = ["真实情境", "问题引导"];
      teachingGoal = "用真实问题引出本课学习任务。";
      pageIntent = "先把学生带入课堂情境，再进入知识学习。";
      visualBasis = `${mustInclude[0]} ${keyPoints[0]}`;
      mustShowProblem = true;
    } else if (page.pedagogy === "objective") {
      title = "学习目标与课堂任务";
      keyPoints = studentTextPool(context.teachingObjectives, { limit: 4, maxLength: TEXT_LIMITS.objectiveItem, minimumLength: 2 });
      mustInclude = studentTextPool(context.keyPoints, { limit: 3, maxLength: TEXT_LIMITS.successCriteria, minimumLength: 2 });
      suggestedAssets = ["目标卡片", "课堂任务"];
      teachingGoal = "明确本课要学什么、做到什么。";
      pageIntent = "把学习目标变成学生可见的课堂任务。";
      visualBasis = `${keyPoints.join(" ")} ${mustInclude.join(" ")}`;
    } else if (page.pedagogy === "concept") {
      if (conceptIndex === 0 && (context.keyPoints.length > 0 || context.difficultPoints.length > 0)) {
        title = "重点与难点";
        keyPoints = studentTextPool([...context.keyPoints, ...context.difficultPoints], {
          limit: 4,
          maxLength: TEXT_LIMITS.conceptPoint,
          minimumLength: 2,
        });
        mustInclude = studentTextPool(context.blackboardDesign, { limit: 2, maxLength: TEXT_LIMITS.conceptPoint, minimumLength: 2 });
        suggestedAssets = ["重点提炼", "难点拆解"];
        teachingGoal = "先把本课重点和难点讲清楚。";
        pageIntent = "避免页面切分过散，先建立整节课的知识抓手。";
        visualBasis = `${keyPoints.join(" ")} ${mustInclude.join(" ")}`;
      } else {
        const topic = conceptTopics[conceptIndex] ?? context.keyPoints[0] ?? selection.chapter;
        title = `核心概念：${summarizeText(topic, 18)}`;
        keyPoints = studentTextPool(
          extractMatchingItems([...context.keyPoints, ...context.difficultPoints, ...context.teachingObjectives], topic, [topic], 4),
          { limit: 4, maxLength: TEXT_LIMITS.conceptPoint, minimumLength: 2 },
        );
        mustInclude = studentTextPool(extractMatchingItems(context.blackboardDesign, topic, context.keyPoints, 2), {
          limit: 2,
          maxLength: TEXT_LIMITS.conceptPoint,
          minimumLength: 2,
        });
        suggestedAssets = ["知识图示", "概念对比"];
        teachingGoal = `围绕“${summarizeText(topic, 18)}”建立清晰的知识表达。`;
        pageIntent = "一页只讲清一个核心概念或一个关键关系。";
        visualBasis = `${topic} ${keyPoints.join(" ")} ${mustInclude.join(" ")}`;
      }
      conceptIndex += 1;
    } else if (page.pedagogy === "exampleWorked") {
      const exampleTopic = conceptTopics[exampleIndex] ?? context.keyPoints[exampleIndex] ?? selection.chapter;
      const problem =
        exampleSeeds[exampleIndex] ??
        `请结合“${summarizeText(exampleTopic, 18)}”判断一个典型化学现象或课堂情境，并说明理由。`;
      title = `例题讲解：${summarizeText(problem.replace(/^(例题|练习|问题|任务)[:：]?/, ""), 16)}`;
      keyPoints = studentTextPool(extractMatchingItems(context.keyPoints, problem, context.difficultPoints, 3), {
        limit: 3,
        maxLength: TEXT_LIMITS.conceptPoint,
        minimumLength: 2,
      });
      mustInclude = [problem];
      suggestedAssets = ["题目讲解", "步骤推导"];
      teachingGoal = "把题目讲清楚，让学生看到完整解题过程。";
      pageIntent = "用一页完整示范题干、步骤和结论。";
      visualBasis = `${problem} ${keyPoints.join(" ")}`;
      mustShowProblem = true;
      mustShowWorkedSteps = true;
      exampleIndex += 1;
    } else if (page.pedagogy === "practice") {
      const practiceTopic = conceptTopics[practiceIndex + 1] ?? context.keyPoints[practiceIndex] ?? selection.chapter;
      const task =
        practiceSeeds[practiceIndex] ??
        `请围绕“${summarizeText(practiceTopic, 18)}”设计 2 道课堂巩固题，并口头说明判断依据。`;
      title = `课堂练习：${summarizeText(task.replace(/^(练习|任务|问题)[:：]?/, ""), 16)}`;
      keyPoints = studentTextPool(extractMatchingItems(context.keyPoints, task, context.difficultPoints, 2), {
        limit: 2,
        maxLength: TEXT_LIMITS.conceptPoint,
        minimumLength: 2,
      });
      mustInclude = derivePracticeTasks(context, title);
      suggestedAssets = ["练习任务", "板演留白"];
      teachingGoal = "让学生当堂练习并及时反馈。";
      pageIntent = "把练习题直接呈现在学生面前。";
      visualBasis = `${task} ${mustInclude.join(" ")}`;
      mustShowProblem = true;
      practiceIndex += 1;
    } else {
      title = "课堂总结与回顾";
      keyPoints = deriveSummaryKnowledge(context);
      mustInclude = uniqueList([...deriveSummaryMethods(context), ...deriveSummaryPitfalls(context)], 4, 2);
      suggestedAssets = ["知识结构", "方法提醒", "易错点"];
      teachingGoal = "帮助学生回顾知识结构与方法。";
      pageIntent = "用结构化方式完成课尾复盘。";
      visualBasis = `${keyPoints.join(" ")} ${mustInclude.join(" ")}`;
    }

    const evidenceIds = pickEvidenceIds(context, [title, ...keyPoints, ...mustInclude], 3);
    const visualSpec = inferVisualSpec(page.pedagogy, visualBasis);
    let uniqueTitle = title;
    let suffix = 2;
    while (usedTitles.has(uniqueTitle)) {
      uniqueTitle = `${title}（${suffix}）`;
      suffix += 1;
    }
    usedTitles.add(uniqueTitle);

    return {
      sceneId: `scene_${page.index}`,
      order: page.index,
      title: uniqueTitle,
      sceneType: page.sceneType,
      scenePedagogy: page.pedagogy,
      stageLabel: "",
      stageOrder: 1,
      stageSubtype: "",
      sourceStrictness: "normal",
      teachingGoal,
      pageIntent,
      keyPoints,
      mustInclude,
      suggestedAssets,
      recommendedVisual: visualSpec,
      layoutHint: templateIdForPedagogy(page.pedagogy),
      evidenceIds,
      mustShowProblem,
      mustShowWorkedSteps,
      visualSpec,
    };
  });
}

export function buildFallbackContentBlocks(outline: SceneOutline, context: LessonPlanContext): FallbackContent {
  const topicPoints = uniqueList([...outline.mustInclude, ...outline.keyPoints], 5, 2);
  const introQuestion = deriveIntroQuestion(context, outline.title);
  const introContext = deriveIntroContext(context);

  if (outline.stageKey === "guide") {
    return {
      visualSpec: "realPhoto",
      narration: ["先出示情境图，再抛出导入问句。", "不扩展解释，直接把课堂带入“思”环节。"],
      contentBlocks: [
        {
          kind: "questionPrompt",
          context: introContext,
          question: outline.mustInclude[0] ?? introQuestion,
          task: "观察现象，带着问题进入本课。",
        },
      ],
    };
  }

  if (outline.stageKey === "think" && outline.stageSubtype === "thinkObjectives") {
    return {
      visualSpec: "none",
      narration: ["把教案中的目标与要求直接呈现，不额外扩展知识。"],
      contentBlocks: [
        {
          kind: "objectiveList",
          title: outline.title || "学习目标",
          items: studentTextPool(topicPoints.length ? topicPoints : context.teachingObjectives, {
            limit: 4,
            maxLength: TEXT_LIMITS.objectiveItem,
            minimumLength: 2,
          }),
          successCriteria: studentTextPool(context.keyPoints.length ? context.keyPoints : outline.mustInclude, {
            limit: 3,
            maxLength: TEXT_LIMITS.successCriteria,
            minimumLength: 2,
          }),
        },
      ],
    };
  }

  if (outline.stageKey === "think" && outline.stageSubtype === "thinkTask") {
    const tasks = deriveThinkTaskItems(outline, context);
    return {
      visualSpec: "comparisonTable",
      narration: ["把思环节任务转成观察与判断并重的课堂页，不只停留在任务抄录。"],
      contentBlocks: [
        {
          kind: "practiceSet",
          title: outline.title || "基础感知与任务",
          instructions: "先观察并记录，再完成判断。",
          tasks,
          hint: deriveThinkTaskHint(outline, context),
        },
        {
          kind: "visualNote",
          title: "观察记录框架",
          description: "把零散实验信息转成“现象-判断-依据”的课堂结构。",
          items: deriveObservationComparisonRows(outline, context),
        },
      ],
    };
  }

  if (outline.stageKey === "think") {
    const points = deriveThinkExplanationPoints(outline, context);
    return {
      visualSpec: outline.visualSpec === "none" ? "diagram" : outline.visualSpec,
      narration: ["围绕思环节的知识点组织讲解，并把现象、解释和方法串起来。"],
      contentBlocks: [
        {
          kind: "conceptGroup",
          title: outline.title,
          points,
          emphasis: deriveThinkKnowledgeEmphasis(outline, context),
        },
        {
          kind: "processSteps",
          title: "理解路径",
          steps: deriveThinkProcessSteps(outline, context),
          note: "课堂上先说观察和依据，再完成概念建构。",
        },
      ],
    };
  }

  if (outline.stageKey === "discuss") {
    return {
      visualSpec: "boardStyle",
      narration: ["讨论题不超过三条，给学生留展示空间。"],
      contentBlocks: [
        {
          kind: "practiceSet",
          title: outline.title || "合作讨论",
          instructions: "先独立审题，再小组交流。",
          tasks: deriveStagePracticeTasks(context, outline.title || "合作讨论", "discuss", [/议题|讨论|深度探究|问题/u]).slice(0, 3),
          hint: "围绕教案中的核心问题组织观点。",
        },
      ],
    };
  }

  if (outline.stageKey === "present") {
    return {
      visualSpec: inferPresentVisualSpec(outline, context),
      narration: ["把展示内容、图示和结论归纳放在同一页，方便学生跟着课堂推进理解。"],
      contentBlocks: [
        {
          kind: "processSteps",
          title: normalizePresentTitle(outline.title || "展示交流"),
          steps: derivePresentShowcaseSteps(outline, context),
          note: "展示时说清图示含义、判断依据和最终结论。",
        },
      ],
    };
  }

  if (outline.stageKey === "evaluate") {
    const isClassificationPage = /分类|汇总/.test(outline.title);
    return {
      visualSpec: "comparisonTable",
      narration: ["评价页只保留标准、方法和纠错提醒。"],
      contentBlocks: [
        {
          kind: "summaryGrid",
          knowledge: isClassificationPage ? ["按反应中的能量变化结果分类，再回扣判断依据。"] : deriveEvaluateKnowledge(context, outline),
          methods: isClassificationPage
            ? deriveEvaluateClassificationExamples(context, outline, /放热|燃烧|中和|活泼金属|化合/u, [
                "所有的燃烧反应",
                "所有的酸碱中和反应",
                "活泼金属与酸或水的反应",
                "绝大多数的化合反应（如 CaO + H2O）",
              ])
            : deriveEvaluateMethods(context, outline),
          pitfalls: isClassificationPage
            ? deriveEvaluateClassificationExamples(context, outline, /吸热|分解|Ba\(OH\)|NH_4Cl|CO_2|水蒸气/u, [
                "大多数分解反应",
                "Ba(OH)2·8H2O 与 NH4Cl 的反应",
                "碳与二氧化碳、水蒸气的高温反应",
              ])
            : deriveEvaluatePitfalls(context, outline),
        },
      ],
    };
  }

  if (outline.stageKey === "check") {
    const tasks = deriveCheckTasksForOutline(context, outline);
    const title = String(outline.title ?? "");
    const isAbilityPage = /能力提升|加餐|分层/u.test(title);
    const hasOptions = hasStructuredCheckOptions(tasks);
    return {
      visualSpec: "boardStyle",
      narration: ["当堂检测页只放题目和作答提示。"],
      contentBlocks: [
        {
          kind: "practiceSet",
          title: outline.title || "当堂检测",
          instructions: "独立完成后再核对依据。",
          tasks:
            isAbilityPage && !hasOptions
              ? groupStructuredPracticeTasks(
                  deriveStageSubsectionItemsByLabel(context, "check", [/能力提升|加餐|分层检测/u], 10, 220, 2),
                  4,
                )
              : tasks,
          hint:
            mergeMeaningfulText(
              deriveStageSubsectionItems(context, "check", [/注意提示|分层检测|提示/u], 1, TEXT_LIMITS.practiceHint, 2),
              studentTextPool([...context.keyPoints, ...context.difficultPoints], {
                limit: 1,
                maxLength: TEXT_LIMITS.practiceHint,
                minimumLength: 2,
              }),
              1,
              2,
            )[0] ??
            studentTextPool([...context.keyPoints, ...context.difficultPoints], {
              limit: 1,
              maxLength: TEXT_LIMITS.practiceHint,
              minimumLength: 2,
            })[0] ?? "回扣本节课重点再作答。",
        },
      ],
    };
  }

  if (outline.scenePedagogy === "intro") {
    return {
      visualSpec: outline.visualSpec === "none" ? inferVisualSpec("intro", `${introQuestion} ${introContext}`) : outline.visualSpec,
      narration: ["先让学生观察情境，再提出导入问题。", "鼓励学生先说猜想，再进入新授内容。"],
      contentBlocks: [
        {
          kind: "questionPrompt",
          context: introContext,
          question: outline.mustInclude[0] ?? introQuestion,
          task: "请先观察情境，再说说你的初步判断。",
        },
      ] satisfies SceneContentBlock[],
    };
  }

  if (outline.scenePedagogy === "objective") {
    return {
      visualSpec: "none" as VisualSpec,
      narration: ["把学习目标说清楚，再告诉学生这节课要完成的任务。"],
      contentBlocks: [
        {
          kind: "objectiveList",
          title: "学习目标",
          items: studentTextPool(context.teachingObjectives.length ? context.teachingObjectives : topicPoints, {
            limit: 4,
            maxLength: TEXT_LIMITS.objectiveItem,
            minimumLength: 2,
          }),
          successCriteria: studentTextPool(context.keyPoints.length ? context.keyPoints : outline.mustInclude, {
            limit: 3,
            maxLength: TEXT_LIMITS.successCriteria,
            minimumLength: 2,
          }),
        },
      ] satisfies SceneContentBlock[],
    };
  }

  if (outline.scenePedagogy === "concept") {
    const processCandidates = studentTextPool(extractMatchingItems(context.blackboardDesign, outline.title, context.teachingFlow, 4), {
      limit: 4,
      maxLength: TEXT_LIMITS.processStep,
      minimumLength: 2,
    });
    const blocks: SceneContentBlock[] = [
      {
        kind: "conceptGroup",
        title: outline.title,
        points: studentTextPool(topicPoints.length ? topicPoints : context.keyPoints, {
          limit: 4,
          maxLength: TEXT_LIMITS.conceptPoint,
          minimumLength: 2,
        }),
        emphasis:
          studentTextPool(context.difficultPoints, { limit: 1, maxLength: TEXT_LIMITS.conceptEmphasis, minimumLength: 2 })[0] ??
          "抓住关键词，避免只背结论。",
      },
    ];

    if (outline.visualSpec === "process" || processCandidates.length >= 3) {
      blocks.push({
        kind: "processSteps",
        title: "理解路径",
        steps: processCandidates.slice(0, 3),
        note:
          studentTextPool(context.keyPoints, { limit: 1, maxLength: TEXT_LIMITS.conceptEmphasis, minimumLength: 2 })[0] ??
          "按照步骤逐步理解，不要跳步。",
      });
    }

    return {
      visualSpec: outline.visualSpec === "none" ? inferVisualSpec("concept", topicPoints.join(" ")) : outline.visualSpec,
      narration: ["一页只讲清一个概念任务，不要把整份教案压成提纲。"],
      contentBlocks: blocks,
    };
  }

  if (outline.scenePedagogy === "exampleWorked") {
    const problem = deriveWorkedProblem(context, outline);
    return {
      visualSpec: "boardStyle" as VisualSpec,
      narration: ["先读题，再示范完整解题步骤。", "讲完步骤后一定要落到明确结论。"],
      contentBlocks: [
        {
          kind: "workedExample",
          problem,
          steps: deriveWorkedSteps(problem, outline.keyPoints.length ? outline.keyPoints : context.keyPoints),
          answer: deriveWorkedAnswer(problem, outline.keyPoints.length ? outline.keyPoints : context.keyPoints),
          keyReminder: uniqueList(context.difficultPoints, 1, 2)[0] ?? "先抓条件，再根据本课概念作答。",
        },
      ] satisfies SceneContentBlock[],
    };
  }

  if (outline.scenePedagogy === "practice") {
    return {
      visualSpec: "boardStyle" as VisualSpec,
      narration: ["题目要直接展示在页上，便于学生独立完成。"],
      contentBlocks: [
        {
          kind: "practiceSet",
          title: "课堂练习",
          instructions: "先独立思考，再和同桌交流答案。",
          tasks: derivePracticeTasks(context, outline.title),
          hint: uniqueList(outline.keyPoints.length ? outline.keyPoints : context.keyPoints, 1, 2)[0] ?? "先回忆本课核心概念。",
        },
      ] satisfies SceneContentBlock[],
    };
  }

  return {
    visualSpec: "comparisonTable" as VisualSpec,
    narration: ["总结页不要重复正文，要帮助学生完成结构化回顾。"],
    contentBlocks: [
      {
        kind: "summaryGrid",
        knowledge: deriveSummaryKnowledge(context),
        methods: deriveSummaryMethods(context),
        pitfalls: deriveSummaryPitfalls(context),
      },
    ] satisfies SceneContentBlock[],
  };
}

export function sceneSemanticIssues(input: {
  scenePedagogy: ScenePedagogy;
  contentBlocks: SceneContentBlock[];
}) {
  const issues: string[] = [];

  if (input.scenePedagogy === "intro") {
    const block = input.contentBlocks.find((item) => item.kind === "questionPrompt");
    if (!block || !cleanStudentText(block.question)) {
      issues.push("intro_missing_question");
    }
  }

  if (input.scenePedagogy === "objective") {
    const block = input.contentBlocks.find((item) => item.kind === "objectiveList");
    if (!block || block.items.length === 0) {
      issues.push("objective_missing_items");
    }
  }

  if (input.scenePedagogy === "concept") {
    const conceptBlock = input.contentBlocks.find((item) => item.kind === "conceptGroup");
    const processBlock = input.contentBlocks.find((item) => item.kind === "processSteps");
    if ((!conceptBlock || conceptBlock.points.length < 2) && (!processBlock || processBlock.steps.length < 2)) {
      issues.push("concept_missing_substance");
    }
  }

  if (input.scenePedagogy === "exampleWorked") {
    const block = input.contentBlocks.find((item) => item.kind === "workedExample");
    if (!block || !cleanStudentText(block.problem) || block.steps.length < 2 || !cleanStudentText(block.answer)) {
      issues.push("example_incomplete");
    }
  }

  if (input.scenePedagogy === "practice") {
    const block = input.contentBlocks.find((item) => item.kind === "practiceSet");
    if (
      !block ||
      block.tasks.length === 0 ||
      (/^思[:：]/u.test(String(block.title ?? "")) && block.tasks.length < 2)
    ) {
      issues.push("practice_missing_tasks");
    }
  }

  if (input.scenePedagogy === "summary") {
    const block = input.contentBlocks.find((item) => item.kind === "summaryGrid");
    if (!block || block.knowledge.length === 0) {
      issues.push("summary_missing_structure");
    }
  }

  return issues;
}

export function sanitizeContentBlocksWithReport(contentBlocks: SceneContentBlock[]) {
  const report = createSanitizationReport();
  const blocks = contentBlocks.map((block) => {
    switch (block.kind) {
      case "questionPrompt": {
        const context = compactStudentText(block.context, TEXT_LIMITS.introContext);
        const question = compactStudentText(block.question, TEXT_LIMITS.introQuestion);
        const task = compactStudentText(block.task, TEXT_LIMITS.introTask);
        if (String(block.context ?? "").trim() && !context) report.dirtyLabelHits += 1;
        if (String(block.question ?? "").trim() && !question) report.dirtyLabelHits += 1;
        if (String(block.task ?? "").trim() && !task) report.dirtyLabelHits += 1;
        return {
          ...block,
          context,
          question,
          task,
        };
      }
      case "objectiveList":
        return {
          ...block,
          title: compactStudentText(block.title, TEXT_LIMITS.title) || "学习目标",
          items: sanitizeList(block.items, { limit: 4, maxLength: TEXT_LIMITS.objectiveItem }, report),
          successCriteria: sanitizeList(block.successCriteria, { limit: 3, maxLength: TEXT_LIMITS.successCriteria }, report),
        };
      case "conceptGroup":
        return {
          ...block,
          title: compactStudentText(block.title, TEXT_LIMITS.title) || "核心概念",
          points: sanitizeList(block.points, { limit: 4, maxLength: TEXT_LIMITS.conceptPoint }, report),
          emphasis: compactStudentText(block.emphasis, TEXT_LIMITS.conceptEmphasis),
        };
      case "processSteps":
        return {
          ...block,
          title: compactStudentText(block.title, TEXT_LIMITS.title) || "理解路径",
          steps: sanitizeList(block.steps, { limit: 3, maxLength: TEXT_LIMITS.processStep }, report),
          note: compactStudentText(block.note, TEXT_LIMITS.conceptEmphasis),
        };
      case "workedExample":
        return {
          ...block,
          problem: compactStudentText(block.problem, TEXT_LIMITS.exampleProblem),
          steps: sanitizeList(block.steps, { limit: 3, maxLength: TEXT_LIMITS.exampleStep }, report),
          answer: compactStudentText(block.answer, TEXT_LIMITS.exampleAnswer),
          keyReminder: compactStudentText(block.keyReminder, TEXT_LIMITS.exampleReminder),
        };
      case "practiceSet":
        return {
          ...block,
          title: compactStudentText(block.title, TEXT_LIMITS.title) || "课堂练习",
          instructions: compactStudentText(block.instructions, TEXT_LIMITS.practiceInstruction),
          tasks: sanitizeList(block.tasks, { limit: 3, maxLength: 220 }, report).filter((item) => !isSectionCueLike(item) && !isCheckMetaTask(item)),
          hint: (() => {
            const nextHint = compactStudentText(block.hint, TEXT_LIMITS.practiceHint);
            return isSectionCueLike(nextHint) || /[？?]$/.test(nextHint) || hasPracticeSignal(nextHint) ? "" : nextHint;
          })(),
        };
      case "summaryGrid":
        return {
          ...block,
          knowledge: sanitizeList(block.knowledge, { limit: 3, maxLength: TEXT_LIMITS.summaryItem }, report),
          methods: sanitizeList(block.methods, { limit: 3, maxLength: TEXT_LIMITS.summaryItem }, report),
          pitfalls: sanitizeList(block.pitfalls, { limit: 3, maxLength: TEXT_LIMITS.summaryItem }, report),
        };
      case "visualNote":
        return {
          ...block,
          title: compactStudentText(block.title, TEXT_LIMITS.title),
          description: compactStudentText(block.description, TEXT_LIMITS.conceptEmphasis),
          items: sanitizeList(block.items, { limit: 3, maxLength: TEXT_LIMITS.summaryItem }, report),
        };
    }
  });

  return { blocks, report };
}

export function sanitizeContentBlocks(contentBlocks: SceneContentBlock[]): SceneContentBlock[] {
  return sanitizeContentBlocksWithReport(contentBlocks).blocks;
}

export function summarizeSemanticScene(contentBlocks: SceneContentBlock[]) {
  return contentBlocks
    .flatMap((block) => {
      switch (block.kind) {
        case "questionPrompt":
          return [block.question, block.context, block.task];
        case "objectiveList":
          return [block.title, ...block.items, ...block.successCriteria];
        case "conceptGroup":
          return [block.title, ...block.points, block.emphasis];
        case "processSteps":
          return [block.title, ...block.steps, block.note];
        case "workedExample":
          return [block.problem, ...block.steps, block.answer, block.keyReminder];
        case "practiceSet":
          return [block.title, block.instructions, ...block.tasks, block.hint];
        case "summaryGrid":
          return [...block.knowledge, ...block.methods, ...block.pitfalls];
        case "visualNote":
          return [block.title, block.description, ...block.items];
      }
    })
    .map(cleanStudentText)
    .filter(Boolean)
    .join(" ");
}

