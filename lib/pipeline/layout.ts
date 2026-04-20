import { TaskLogger } from "../logger";
import { SceneContentBlock, SceneDocument, StageKey } from "../types";
import { resolveTemplateId, summarizeSemanticScene } from "./teaching";

type Scene = SceneDocument["scenes"][number];
type SceneElement = Scene["elements"][number];

type LayoutReportItem = {
  sceneId: string;
  order: number;
  issue: string;
  action: string;
};

export type LayoutReport = {
  checkedAt: string;
  totalScenes: number;
  items: LayoutReportItem[];
};

type Frame = { x: number; y: number; w: number; h: number };

const COLORS = {
  background: "#F8F4EE",
  text: "#1F2A35",
  muted: "#6A7684",
  accent: "#A54E2C",
  line: "#D8C7B4",
  pale: "#F4EFE7",
  warm: "#FFF5E7",
  warning: "#FFF2CC",
};

const TYPE_SCALE = {
  title: 24,
  section: 18,
  body: 18,
  bodyCompact: 18,
  note: 18,
  small: 18,
};

function cloneDocument(document: SceneDocument): SceneDocument {
  return JSON.parse(JSON.stringify(document)) as SceneDocument;
}

function compact(content: string, maxLength: number) {
  const value = String(content ?? "").trim();
  return value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function normalizeForDisplay(content: string, maxLength = 160) {
  const value = String(content ?? "").trim();
  if (!value) {
    return "";
  }
  return compact(value, maxLength);
}

function stripOrdinalPrefix(content: string) {
  return String(content ?? "")
    .trim()
    .replace(/^(\d+[.、]|[（(]?\d+[）)])\s*/u, "")
    .trim();
}

function plainLines(items: string[], fallback: string, limit = 3, maxLength = 96) {
  const values = items.map((item) => normalizeForDisplay(item, maxLength)).filter(Boolean).slice(0, limit);
  return (values.length ? values : [fallback]).join("\n\n");
}

function numberedLines(items: string[], fallback: string, limit = 4, maxLength = 120) {
  const values = items
    .map((item) => stripOrdinalPrefix(normalizeForDisplay(item, maxLength)))
    .filter(Boolean)
    .slice(0, limit);
  return (values.length ? values : [fallback]).map((item, index) => `${index + 1}. ${item}`).join("\n\n");
}

function makeElement(input: Partial<SceneElement> & Pick<SceneElement, "id" | "type" | "role">): SceneElement {
  return {
    id: input.id,
    type: input.type,
    role: input.role,
    content: input.content ?? "",
    x: input.x ?? 0,
    y: input.y ?? 0,
    w: input.w ?? 0,
    h: input.h ?? 0,
    style: input.style ?? {},
    data: input.data ?? {},
  };
}

function place(element: SceneElement, slot: string, frame: Frame) {
  element.x = frame.x;
  element.y = frame.y;
  element.w = frame.w;
  element.h = frame.h;
  element.data = { ...element.data, slot };
  return element;
}

function textBox(id: string, role: string, content: string, frame: Frame, fontSize = 18, extra: Record<string, unknown> = {}) {
  return place(
    makeElement({
      id,
      type: "text",
      role,
      content,
      style: { fontSize, color: COLORS.text, ...extra },
    }),
    role,
    frame,
  );
}

function contentSummaryPanel(id: string, title: string, body: string, frame: Frame, fill = "#FFFDF9") {
  return panel(id, "summaryPanel", body, frame, fill, COLORS.line, title);
}

function panel(id: string, role: string, content: string, frame: Frame, fill = "#FFFFFF", border = COLORS.line, label = "") {
  return place(
    makeElement({
      id,
      type: "shape",
      role,
      content,
      style: {
        fill,
        borderColor: border,
        borderWidth: 1,
        color: COLORS.text,
        fontSize: TYPE_SCALE.bodyCompact,
      },
      data: label ? { cardLabel: label } : {},
    }),
    role,
    frame,
  );
}

function tableElement(
  id: string,
  role: string,
  headers: string[],
  rows: string[][],
  frame: Frame,
  fontSize = 15,
  fill = "#FFFDF9",
) {
  return place(
    makeElement({
      id,
      type: "table",
      role,
      content: "",
      style: {
        fill,
        borderColor: COLORS.line,
        borderWidth: 1,
        color: COLORS.text,
        fontSize,
      },
      data: {
        headers,
        rows,
      },
    }),
    role,
    frame,
  );
}

function divider(id: string, frame: Frame, color = COLORS.line) {
  return place(
    makeElement({
      id,
      type: "shape",
      role: "divider",
      content: "",
      style: {
        fill: color,
        borderColor: color,
        borderWidth: 0,
      },
    }),
    "divider",
    frame,
  );
}

function ghostBoard(id: string, frame: Frame) {
  return place(
    makeElement({
      id,
      type: "shape",
      role: "board",
      content: "",
      style: {
        fill: COLORS.background,
        borderColor: COLORS.background,
        borderWidth: 0,
      },
    }),
    "board",
    frame,
  );
}

function sectionLabel(id: string, content: string, frame: Frame, color = COLORS.accent) {
  return textBox(id, "section", content, frame, TYPE_SCALE.section, { bold: true, color });
}

function baseSceneElements(scene: Scene) {
  return [
    makeElement({
      id: `${scene.sceneId}_bg`,
      type: "background",
      role: "background",
      content: "",
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      style: { fill: COLORS.background },
      data: { slot: "background" },
    }),
    makeElement({
      id: `${scene.sceneId}_title`,
      type: "text",
      role: "title",
      content: scene.title,
      x: 0.08,
      y: 0.08,
      w: 0.70,
      h: 0.09,
      style: { fontSize: TYPE_SCALE.title, bold: true, color: COLORS.text },
      data: { slot: "title" },
    }),
  ];
}

function stageBadge(scene: Scene) {
  if (!scene.data?.stageKey) {
    return [];
  }

  const labelMap: Record<StageKey, string> = {
    guide: "导",
    think: "思",
    discuss: "议",
    present: "展",
    evaluate: "评",
    check: "检",
  };

  return [
    place(
      makeElement({
        id: `${scene.sceneId}_stage_badge`,
        type: "text",
        role: "badge",
        content: labelMap[scene.data.stageKey] ?? scene.data.stageKey,
        style: {
          color: COLORS.accent,
          fontSize: TYPE_SCALE.section,
          bold: true,
          textAlign: "center",
        },
      }),
      "stageBadge",
      { x: 0.84, y: 0.09, w: 0.06, h: 0.05 },
    ),
  ];
}

function findBlock<T extends SceneContentBlock["kind"]>(blocks: SceneContentBlock[], kind: T) {
  return blocks.find((block) => block.kind === kind) as Extract<SceneContentBlock, { kind: T }> | undefined;
}

function safeTextLayout(scene: Scene) {
  const summary =
    summarizeSemanticScene(scene.contentBlocks) ||
    scene.trace.sources.map((source) => source.snippet).filter(Boolean).join(" ") ||
    scene.title;

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_safe_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    textBox(`${scene.sceneId}_safe_text`, "body", normalizeForDisplay(summary, 320), { x: 0.08, y: 0.24, w: 0.82, h: 0.48 }, TYPE_SCALE.body),
  ];
}

function guideLayout(scene: Scene, reportItems: LayoutReportItem[]) {
  const block = findBlock(scene.contentBlocks, "questionPrompt");
  if (!block) {
    reportItems.push({ sceneId: scene.sceneId, order: scene.order, issue: "missing_question_prompt", action: "degraded_to_safe_text" });
    return safeTextLayout(scene);
  }

  const guideText = `${block.context || ""} ${block.question || ""} ${scene.title}`;
  const leftPhoto =
    /冷敷|冰袋|制冷|降温/.test(guideText) || /自热米饭/.test(guideText)
      ? "instant cold pack sports injury"
      : `${normalizeForDisplay(block.context || scene.title, 56)} real photo`;
  const rightPhoto =
    /自热|米饭|加热包/.test(guideText)
      ? "self heating rice meal"
      : `${normalizeForDisplay(block.question || scene.title, 56)} related photo`;

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    place(
      makeElement({
        id: `${scene.sceneId}_visual_left`,
        type: "image",
        role: "illustration",
        content: leftPhoto,
        data: {
          visualIntent: "realPhoto",
          keywords: ["instant cold pack", "sports cold pack", "chemical cold pack"],
          cardTitle: "冷敷情境",
          cardDescription: "化学冷敷袋、冰袋等吸热制冷情境",
        },
      }),
      "visualLeft",
      { x: 0.08, y: 0.24, w: 0.38, h: 0.42 },
    ),
    place(
      makeElement({
        id: `${scene.sceneId}_visual_right`,
        type: "image",
        role: "illustration",
        content: rightPhoto,
        data: {
          visualIntent: "realPhoto",
          keywords: ["self heating rice meal", "self heating hot pot meal", "flameless ration heater meal"],
          cardTitle: "自热情境",
          cardDescription: "自热米饭、自热食品等放热加热情境",
        },
      }),
      "visualRight",
      { x: 0.54, y: 0.24, w: 0.38, h: 0.42 },
    ),
    textBox(
      `${scene.sceneId}_prompt`,
      "question",
      normalizeForDisplay(block.question || "观察情境并说出你的发现。", 96),
      { x: 0.08, y: 0.72, w: 0.84, h: 0.14 },
      TYPE_SCALE.body,
      { bold: true, textAlign: "center", color: COLORS.accent },
    ),
  ];
}

function thinkGoalLayout(scene: Scene) {
  const block = findBlock(scene.contentBlocks, "objectiveList");
  const objectives = (block?.items ?? []).slice(0, 4).map((item, index) => `${index + 1}. ${normalizeForDisplay(item, 96)}`).join("\n\n");
  const focus = (block?.successCriteria ?? []).slice(0, 3).map((item) => `• ${normalizeForDisplay(item, 90)}`).join("\n\n");
  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_goal_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_goal_heading`, block?.title || "教学目标", { x: 0.08, y: 0.23, w: 0.18, h: 0.05 }),
    textBox(`${scene.sceneId}_goal_main`, "body", objectives || "1. 明确本课学习目标。", { x: 0.08, y: 0.30, w: 0.52, h: 0.44 }, TYPE_SCALE.body, {
      breakLine: true,
    }),
    divider(`${scene.sceneId}_goal_split`, { x: 0.64, y: 0.26, w: 0.0025, h: 0.46 }),
    sectionLabel(`${scene.sceneId}_goal_focus_heading`, "重点难点", { x: 0.67, y: 0.23, w: 0.18, h: 0.05 }),
    textBox(`${scene.sceneId}_goal_focus`, "body", focus || "• 带着目标进入后续学习。", { x: 0.67, y: 0.30, w: 0.22, h: 0.34 }, TYPE_SCALE.bodyCompact),
    textBox(
      `${scene.sceneId}_goal_footer`,
      "support",
      "先明确本课要学什么，再进入导思议展评检的课堂推进。",
      { x: 0.08, y: 0.75, w: 0.82, h: 0.05 },
      TYPE_SCALE.note,
      { color: COLORS.muted },
    ),
  ];
}

function thinkKnowledgeLayout(scene: Scene) {
  const concept = findBlock(scene.contentBlocks, "conceptGroup");
  const process = findBlock(scene.contentBlocks, "processSteps");
  const title = scene.title.replace(/^思[:：]\s*/u, "").trim();
  const points = (concept?.points ?? process?.steps ?? []).slice(0, 4);
  const emphasis = normalizeForDisplay(concept?.emphasis || process?.note || "", 120);
  const isObservation = /阅读|观察/.test(title);
  const isReasoning = /本质|初探|原理|微观|宏观/.test(title);
  const processSteps = process?.steps?.slice(0, 3) ?? [];

  const leftTitle = isObservation ? "阅读与观察" : isReasoning ? "核心理解" : "本页内容";
  const rightTitle = isObservation ? "阅读聚焦" : isReasoning ? "理解提醒" : "本页提示";
  const normalizedPoints = points.map((item) => normalizeForDisplay(item, 120));
  const isRepeatedEmphasis = Boolean(emphasis) && normalizedPoints.some((item) => item === emphasis);
  const rightBody =
    (isRepeatedEmphasis ? "" : emphasis) ||
    (isObservation ? "先读教材、勾画现象，再把观察到的关键词说准确。" : "先说依据，再形成结论。");

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_knowledge_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_knowledge_left_title`, leftTitle, { x: 0.08, y: 0.23, w: 0.22, h: 0.05 }),
    textBox(
      `${scene.sceneId}_knowledge_main`,
      "body",
      numberedLines(points, "结合教案完成本页理解。", 4, 120),
      { x: 0.08, y: 0.30, w: 0.42, h: 0.38 },
      TYPE_SCALE.body,
    ),
    ...(processSteps.length >= 2
      ? [
          tableElement(
            `${scene.sceneId}_knowledge_process`,
            "table",
            ["理解顺序", "课堂表达"],
            processSteps.map((item, index) => [`第 ${index + 1} 步`, normalizeForDisplay(item, 76)]),
            { x: 0.52, y: 0.30, w: 0.20, h: 0.36 },
            TYPE_SCALE.bodyCompact,
          ),
        ]
      : []),
    divider(`${scene.sceneId}_knowledge_split`, { x: 0.62, y: 0.26, w: 0.0025, h: 0.40 }),
    sectionLabel(`${scene.sceneId}_knowledge_right_title`, rightTitle, { x: 0.67, y: 0.23, w: 0.18, h: 0.05 }),
    textBox(`${scene.sceneId}_knowledge_side`, "support", rightBody, { x: 0.67, y: 0.30, w: 0.22, h: 0.20 }, TYPE_SCALE.bodyCompact),
    textBox(
      `${scene.sceneId}_knowledge_footer`,
      "support",
      isObservation ? "把观察到的现象说准确，再为后续分析做准备。" : "把宏观现象和微观解释对应起来，不只停留在结论。",
      { x: 0.08, y: 0.74, w: 0.82, h: 0.05 },
      TYPE_SCALE.note,
      { color: COLORS.muted },
    ),
  ];
}

function thinkTaskLectureLayout(scene: Scene) {
  const block = findBlock(scene.contentBlocks, "practiceSet");
  const visual = findBlock(scene.contentBlocks, "visualNote");
  const tasks = block?.tasks ?? [];
  const tableRows = (visual?.items ?? [])
    .map((item) => String(item ?? "").split("|").map((cell) => cell.trim()).filter(Boolean))
    .filter((row) => row.length >= 3)
    .slice(0, 3);

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_think_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_think_tasks_title`, "观察任务", { x: 0.08, y: 0.26, w: 0.18, h: 0.05 }),
    textBox(
      `${scene.sceneId}_think_tasks`,
      "body",
      numberedLines(tasks, "结合实验现象完成判断。", 3, 220),
      { x: 0.08, y: 0.33, w: 0.34, h: 0.38 },
      TYPE_SCALE.bodyCompact,
    ),
    ...(tableRows.length
      ? [
          sectionLabel(`${scene.sceneId}_think_table_title`, visual?.title || "观察记录框架", { x: 0.48, y: 0.26, w: 0.24, h: 0.05 }),
          tableElement(
            `${scene.sceneId}_think_table`,
            "table",
            ["对象/任务", "观察重点", "形成结论"],
            tableRows,
            { x: 0.48, y: 0.33, w: 0.40, h: 0.34 },
            TYPE_SCALE.bodyCompact,
          ),
          textBox(
            `${scene.sceneId}_think_table_desc`,
            "support",
            normalizeForDisplay(visual?.description || "把现象、判断和依据放在同一页完成。", 96),
            { x: 0.48, y: 0.69, w: 0.40, h: 0.05 },
            TYPE_SCALE.note,
            { color: COLORS.muted },
          ),
        ]
      : []),
    ...(block?.instructions
      ? [
          textBox(`${scene.sceneId}_think_instruction`, "support", block.instructions, { x: 0.08, y: 0.78, w: 0.80, h: 0.05 }, TYPE_SCALE.note, {
            color: COLORS.muted,
          }),
        ]
      : []),
  ];
}

function buildDiscussGuide(tasks: string[]) {
  const joined = tasks.join(" ");
  const guides: string[] = [];
  if (/计算|吸收|放出/.test(joined)) {
    guides.push("先比较断键吸收和成键放出的能量大小。");
  }
  if (/画出|示意图|台阶|图/.test(joined)) {
    guides.push("再用能量台阶图把反应前后能量高低表示清楚。");
  }
  if (/归纳|哪些常见反应|放热反应|吸热反应/.test(joined)) {
    guides.push("最后结合已有知识归纳常见放热与吸热反应。");
  }
  return guides.length ? guides.join("\n\n") : "先明确结论，再补充依据，不把讨论停留在题目复述上。";
}

function discussPromptLayout(scene: Scene) {
  const prompts = scene.contentBlocks
    .filter((block): block is Extract<SceneContentBlock, { kind: "questionPrompt" }> => block.kind === "questionPrompt")
    .slice(0, 3);
  if (!prompts.length) {
    return safeTextLayout(scene);
  }

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_discuss_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_discuss_question_title`, "讨论问题", { x: 0.08, y: 0.28, w: 0.16, h: 0.05 }),
    textBox(
      `${scene.sceneId}_discuss_questions`,
      "worksheet",
      prompts
        .map((block, index) => {
          const context = normalizeForDisplay(block.context || "", 72);
          const question = normalizeForDisplay(block.question || "", 180);
          const task = normalizeForDisplay(block.task || "", 120);
          return `${index + 1}. ${question}${context ? `\n   背景：${context}` : ""}${task ? `\n   要求：${task}` : ""}`;
        })
        .join("\n\n"),
      { x: 0.08, y: 0.35, w: 0.80, h: 0.36 },
      TYPE_SCALE.bodyCompact,
    ),
    textBox(`${scene.sceneId}_discuss_instruction`, "support", "先独立思考，再在小组内交流观点和依据。", { x: 0.08, y: 0.76, w: 0.80, h: 0.05 }, TYPE_SCALE.note, {
      color: COLORS.muted,
    }),
    ghostBoard(`${scene.sceneId}_discuss_board`, { x: 0.08, y: 0.90, w: 0.01, h: 0.01 }),
  ];
}

function discussLectureLayout(scene: Scene) {
  const block = findBlock(scene.contentBlocks, "practiceSet");
  const tasks = block?.tasks ?? [];
  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_discuss_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_discuss_question_title`, "讨论问题", { x: 0.08, y: 0.28, w: 0.16, h: 0.05 }),
    textBox(`${scene.sceneId}_discuss_questions`, "worksheet", numberedLines(tasks, "围绕教案中的核心问题开展讨论。", 3, 420), { x: 0.08, y: 0.35, w: 0.80, h: 0.36 }, TYPE_SCALE.bodyCompact),
    ...(block?.instructions
      ? [
          textBox(`${scene.sceneId}_discuss_instruction`, "support", block.instructions, { x: 0.08, y: 0.76, w: 0.80, h: 0.05 }, TYPE_SCALE.note, {
            color: COLORS.muted,
          }),
        ]
      : []),
    ghostBoard(`${scene.sceneId}_discuss_board`, { x: 0.08, y: 0.90, w: 0.01, h: 0.01 }),
  ];
}

function discussLayout(scene: Scene) {
  const practice = findBlock(scene.contentBlocks, "practiceSet");
  if (practice?.tasks.length) {
    return discussLectureLayout(scene);
  }
  return discussPromptLayout(scene);
}

function buildPresentGuide(steps: string[]) {
  const joined = steps.join(" ");
  const items: string[] = [];
  if (/坐标|图|能量/.test(joined)) {
    items.push("图示要标清纵轴“能量”和横轴“反应过程”。");
  }
  if (/公式|判断/.test(joined)) {
    items.push("判断吸热、放热时要把公式和依据一起说完整。");
  }
  if (/互评|纠错/.test(joined)) {
    items.push("讲评时先肯定结论，再指出规范问题和易错点。");
  }
  return items.length ? items.join("\n\n") : "展示结束后，老师要把结论、依据和规范要求一起收束。";
}

function presentLayout(scene: Scene) {
  const process = findBlock(scene.contentBlocks, "processSteps");
  const steps = process?.steps ?? [];
  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_present_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_present_title`, "展示内容", { x: 0.08, y: 0.23, w: 0.18, h: 0.05 }),
    textBox(`${scene.sceneId}_present_tasks`, "body", numberedLines(steps, "按照教案要求组织展示。", 3, 360), { x: 0.08, y: 0.30, w: 0.80, h: 0.40 }, TYPE_SCALE.bodyCompact),
    ...(process?.note
      ? [
          textBox(`${scene.sceneId}_present_note`, "support", process.note, { x: 0.08, y: 0.76, w: 0.80, h: 0.05 }, TYPE_SCALE.note, {
            color: COLORS.muted,
          }),
        ]
      : []),
  ];
}

function chartElement(id: string, chartKind: string, frame: Frame, data: Record<string, unknown>) {
  return place(
    makeElement({
      id,
      type: "chart",
      role: "diagram",
      content: "",
      style: {
        fill: "#FFFDF9",
        borderColor: COLORS.line,
        borderWidth: 1,
        color: COLORS.text,
        fontSize: TYPE_SCALE.bodyCompact,
      },
      data: { chartKind, ...data },
    }),
    "diagram",
    frame,
  );
}

function inferPresentDiagramSpec(steps: string[], scene: Scene) {
  const joined = `${scene.title} ${steps.join(" ")}`;
  if (/坐标图|坐标轴|能量变化图|能量台阶|吸热反应|放热反应|反应过程|能量变化/u.test(joined)) {
    return {
      chartKind: "coordinateComparison",
      title: "能量变化图示",
      leftTitle: "放热反应",
      rightTitle: "吸热反应",
      xLabel: "反应过程",
      yLabel: "能量",
      leftStart: "反应物",
      leftEnd: "生成物",
      rightStart: "反应物",
      rightEnd: "生成物",
      leftTrend: "down",
      rightTrend: "up",
      note: "先看坐标轴，再比较前后高低。",
    };
  }
  if (/时间线|年代|先后|发展历程|过程/u.test(joined)) {
    return { chartKind: "timeline", title: "过程梳理", note: "按先后顺序说明关键节点。" };
  }
  if (/流程|步骤|程序|操作|路径/u.test(joined)) {
    return { chartKind: "flow", title: "流程图示", note: "按步骤说明每一步的作用。" };
  }
  if (/分类|比较|对比|归纳|异同/u.test(joined)) {
    return { chartKind: "compare", title: "对比归纳", note: "先列标准，再比较异同。" };
  }
  return null;
}

function richerPresentLayout(scene: Scene) {
  const process = findBlock(scene.contentBlocks, "processSteps");
  const steps = process?.steps ?? [];
  const joined = steps.join(" ");
  const note = normalizeForDisplay(process?.note || buildPresentGuide(steps), 128);
  const diagramSpec = inferPresentDiagramSpec(steps, scene);
  const showDiagram = Boolean(diagramSpec);
  const explanationLines = [
    /断键|成键|公式|判断依据/u.test(joined)
      ? "判断时要同时比较断键吸收与成键释放的能量。"
      : diagramSpec?.note || "先看图示中的关键要素，再说明判断依据。",
    /吸热|放热|反应物|生成物/u.test(joined) ? "生成物总能量低于反应物时通常表现为放热，反之通常表现为吸热。" : "图示要服务于课堂结论，不替代讲解本身。",
    "图示服务于结论表达，最后仍要回到本课核心概念。",
  ];

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_present_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_present_title_rich`, "展示内容", { x: 0.08, y: 0.23, w: 0.18, h: 0.05 }),
    textBox(
      `${scene.sceneId}_present_tasks_rich`,
      "body",
      numberedLines(steps, "按照教案要求组织展示。", 3, 220),
      { x: 0.08, y: 0.30, w: showDiagram ? 0.30 : 0.42, h: 0.34 },
      TYPE_SCALE.bodyCompact,
    ),
    contentSummaryPanel(
      `${scene.sceneId}_present_summary`,
      showDiagram ? "展示后要说清" : "本页讲解重点",
      plainLines(explanationLines, "围绕展示内容完成课堂归纳。", 3, 66),
      showDiagram ? { x: 0.08, y: 0.66, w: 0.30, h: 0.14 } : { x: 0.52, y: 0.30, w: 0.36, h: 0.18 },
      "#FFF7EC",
    ),
    ...(diagramSpec
      ? [
          sectionLabel(`${scene.sceneId}_present_diagram_title`, String(diagramSpec.title), { x: 0.48, y: 0.23, w: 0.22, h: 0.05 }),
          chartElement(`${scene.sceneId}_present_diagram`, String(diagramSpec.chartKind), { x: 0.48, y: 0.30, w: 0.40, h: 0.34 }, diagramSpec),
          textBox(
            `${scene.sceneId}_present_guide`,
            "support",
            String(diagramSpec.note || "展示时先说明图示含义，再说清判断依据和结论。"),
            { x: 0.48, y: 0.66, w: 0.39, h: 0.05 },
            TYPE_SCALE.note,
            { color: COLORS.muted },
          ),
        ]
      : []),
    ...(note
      ? [
          textBox(`${scene.sceneId}_present_note_rich`, "support", note, { x: showDiagram ? 0.48 : 0.08, y: 0.76, w: showDiagram ? 0.39 : 0.80, h: 0.05 }, TYPE_SCALE.note, {
            color: COLORS.muted,
          }),
        ]
      : []),
  ];
}

function buildCheckGuide(scene: Scene, mainTask: string, hint: string) {
  if (/物理过程|化学变化/.test(mainTask)) {
    return `${hint}\n\n讲评重点：先区分物理变化和化学变化，再判断是否属于放热或吸热反应。`;
  }
  if (/图像|微观|化学键|能量/.test(mainTask)) {
    return `${hint}\n\n讲评重点：既要看宏观能量高低，也要回到断键吸能、成键放能来判断。`;
  }
  return hint;
}

function checkQuizLayout(scene: Scene) {
  const block = findBlock(scene.contentBlocks, "practiceSet");
  const tasks = block?.tasks.slice(0, 3) ?? [];
  const allTasks = tasks.map((item, index) => `${index + 1}. ${normalizeForDisplay(item, 800)}`).join("\n\n");

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_check_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_check_title`, "课堂检测", { x: 0.08, y: 0.28, w: 0.18, h: 0.05 }),
    textBox(`${scene.sceneId}_quiz_main`, "worksheet", allTasks || "1. 结合本课重点完成检测题。", { x: 0.08, y: 0.35, w: 0.80, h: 0.38 }, TYPE_SCALE.bodyCompact),
    ...(block?.instructions || block?.hint
      ? [
          textBox(
            `${scene.sceneId}_quiz_note`,
            "support",
            [block?.instructions, block?.hint].filter(Boolean).join("  "),
            { x: 0.08, y: 0.77, w: 0.80, h: 0.06 },
            TYPE_SCALE.note,
            { color: COLORS.muted },
          ),
        ]
      : []),
    ghostBoard(`${scene.sceneId}_quiz_board`, { x: 0.08, y: 0.90, w: 0.01, h: 0.01 }),
    textBox(`${scene.sceneId}_quiz_hint_panel`, "hintPanel", "", { x: 0.08, y: 0.90, w: 0.01, h: 0.01 }, TYPE_SCALE.small, {
      color: COLORS.background,
    }),
  ];
}

function exampleLayout(scene: Scene) {
  const block = findBlock(scene.contentBlocks, "workedExample");
  if (!block) {
    return safeTextLayout(scene);
  }

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_example_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    textBox(`${scene.sceneId}_problem`, "problem", `题目：${normalizeForDisplay(block.problem, 220)}`, { x: 0.08, y: 0.22, w: 0.82, h: 0.10 }, TYPE_SCALE.section, {
      bold: true,
    }),
    sectionLabel(`${scene.sceneId}_steps_title`, "分析步骤", { x: 0.08, y: 0.34, w: 0.16, h: 0.05 }),
    textBox(
      `${scene.sceneId}_steps`,
      "step",
      block.steps.slice(0, 3).map((item, index) => `${index + 1}. ${normalizeForDisplay(item, 120)}`).join("\n") || "1. 按照教案给出的步骤完成分析。",
      { x: 0.08, y: 0.41, w: 0.48, h: 0.28 },
      TYPE_SCALE.bodyCompact,
    ),
    divider(`${scene.sceneId}_example_split`, { x: 0.62, y: 0.36, w: 0.0025, h: 0.34 }),
    sectionLabel(`${scene.sceneId}_answer_title`, "结论", { x: 0.67, y: 0.34, w: 0.12, h: 0.05 }),
    textBox(`${scene.sceneId}_answer`, "answer", normalizeForDisplay(block.answer || "写出判断并说明依据。", 160), { x: 0.67, y: 0.41, w: 0.21, h: 0.18 }, TYPE_SCALE.bodyCompact, {
      color: COLORS.text,
    }),
    textBox(`${scene.sceneId}_reminder`, "support", block.keyReminder ? `提醒：${normalizeForDisplay(block.keyReminder, 96)}` : "", { x: 0.08, y: 0.76, w: 0.82, h: 0.05 }, TYPE_SCALE.note, {
      color: COLORS.muted,
    }),
  ];
}

function evaluateLayout(scene: Scene) {
  const block = findBlock(scene.contentBlocks, "summaryGrid");
  const title = String(scene.title ?? "");
  const knowledge = plainLines(block?.knowledge ?? [], "回看本课核心知识。", 3, 160);
  const methods = plainLines(block?.methods ?? [], "结合实例归纳判断方法。", 4, 160);
  const pitfalls = plainLines(block?.pitfalls ?? [], "提醒常见误区。", 4, 160);

  if (/分类|汇总/.test(title)) {
    const rows = [
      [methods.split("\n\n").join("\n"), pitfalls.split("\n\n").join("\n")],
    ];
    return [
      ...baseSceneElements(scene),
      ...stageBadge(scene),
      divider(`${scene.sceneId}_evaluate_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
      sectionLabel(`${scene.sceneId}_evaluate_intro_title`, "分类依据", { x: 0.08, y: 0.22, w: 0.16, h: 0.05 }),
      textBox(`${scene.sceneId}_evaluate_intro`, "body", knowledge, { x: 0.08, y: 0.29, w: 0.82, h: 0.08 }, TYPE_SCALE.bodyCompact),
      tableElement(
        `${scene.sceneId}_evaluate_table`,
        "table",
        ["放热反应", "吸热反应"],
        rows,
        { x: 0.08, y: 0.43, w: 0.80, h: 0.28 },
        TYPE_SCALE.bodyCompact,
      ),
      textBox(
        `${scene.sceneId}_evaluate_note`,
        "support",
        "分类时既要看常见实例，也要回扣判断依据，避免只背例子。",
        { x: 0.08, y: 0.76, w: 0.80, h: 0.05 },
        TYPE_SCALE.note,
        { color: COLORS.muted },
      ),
    ];
  }

  return [
    ...baseSceneElements(scene),
    ...stageBadge(scene),
    divider(`${scene.sceneId}_evaluate_divider`, { x: 0.08, y: 0.18, w: 0.82, h: 0.003 }),
    sectionLabel(`${scene.sceneId}_criteria_title`, "核心结论", { x: 0.08, y: 0.23, w: 0.16, h: 0.05 }),
    textBox(`${scene.sceneId}_criteria`, "body", knowledge, { x: 0.08, y: 0.30, w: 0.80, h: 0.16 }, TYPE_SCALE.bodyCompact),
    sectionLabel(`${scene.sceneId}_method_title`, "判断依据", { x: 0.08, y: 0.52, w: 0.16, h: 0.05 }),
    textBox(`${scene.sceneId}_method`, "body", methods, { x: 0.08, y: 0.59, w: 0.80, h: 0.14 }, TYPE_SCALE.bodyCompact),
    ...(pitfalls.trim()
      ? [
          sectionLabel(`${scene.sceneId}_pitfall_title`, "易错提醒", { x: 0.08, y: 0.76, w: 0.16, h: 0.05 }),
          textBox(`${scene.sceneId}_pitfall`, "support", pitfalls, { x: 0.08, y: 0.83, w: 0.80, h: 0.08 }, TYPE_SCALE.small),
        ]
      : []),
  ];
}

function genericLayout(scene: Scene) {
  if (scene.scenePedagogy === "intro") {
    return guideLayout(scene, []);
  }
  if (scene.scenePedagogy === "objective") {
    return thinkGoalLayout(scene);
  }
  if (scene.scenePedagogy === "exampleWorked") {
    return exampleLayout(scene);
  }
  if (scene.scenePedagogy === "practice") {
    return checkQuizLayout(scene);
  }
  if (scene.scenePedagogy === "summary") {
    return evaluateLayout(scene);
  }
  return thinkKnowledgeLayout(scene);
}

function renderScene(scene: Scene, reportItems: LayoutReportItem[]) {
  switch (scene.data?.stageKey) {
    case "guide":
      return guideLayout(scene, reportItems);
    case "think":
      return scene.data.templateId === "thinkGoalGrid"
        ? thinkGoalLayout(scene)
        : scene.data.templateId === "thinkTaskBoard"
          ? thinkTaskLectureLayout(scene)
          : thinkKnowledgeLayout(scene);
    case "discuss":
      return discussLayout(scene);
    case "present":
      return richerPresentLayout(scene);
    case "evaluate":
      return evaluateLayout(scene);
    case "check":
      return checkQuizLayout(scene);
    default:
      return genericLayout(scene);
  }
}

export function applyFixedTemplateLayout(input: SceneDocument, logger?: TaskLogger) {
  const sceneDocument = cloneDocument(input);
  const report: LayoutReport = {
    checkedAt: new Date().toISOString(),
    totalScenes: sceneDocument.scenes.length,
    items: [],
  };

  for (const scene of sceneDocument.scenes) {
    scene.data.templateId = resolveTemplateId({
      scenePedagogy: scene.scenePedagogy,
      stageKey: scene.data?.stageKey,
      stageSubtype: scene.data?.stageSubtype,
    });
    scene.data.layoutMode = "fixedTemplate";
    scene.data.layoutProfile = scene.data?.stageKey ? "referencePptLike" : "default";
    scene.elements = renderScene(scene, report.items);
  }

  if (report.items.length) {
    logger?.info("layout", "Applied reference-style fixed templates with stage-aware rendering.", { itemCount: report.items.length });
  } else {
    logger?.info("layout", "Applied reference-style fixed templates.");
  }

  return { sceneDocument, report };
}
