import { readFile } from "node:fs/promises";
import path from "node:path";
import PptxGenJS from "pptxgenjs";
import { SceneDocument } from "../types";
import { buildRichTextSvgDataUri, containsInlineMath, toPlainTextWithInlineMath } from "./math";
import { repairPptxPackage } from "./package";

type Theme = {
  background: string;
  accent: string;
  text: string;
  muted: string;
  soft: string;
  line: string;
  success: string;
  successLine: string;
  warning: string;
  warningLine: string;
};

type Scene = SceneDocument["scenes"][number];
type SceneElement = Scene["elements"][number];

const SLIDE_WIDTH = 13.333;
const SLIDE_HEIGHT = 7.5;

function resolveTheme(subject: string): Theme {
  if (subject.includes("数学")) {
    return {
      background: "F7F4EF",
      accent: "D66A2B",
      text: "17324D",
      muted: "5B6A79",
      soft: "FFF1DD",
      line: "D66A2B",
      success: "EAF6EA",
      successLine: "4B8C52",
      warning: "FFF6DA",
      warningLine: "C7991B",
    };
  }
  if (subject.includes("英语")) {
    return {
      background: "F1F7FF",
      accent: "2E8BC0",
      text: "17324D",
      muted: "607081",
      soft: "E8F5FF",
      line: "2E8BC0",
      success: "EAF6EA",
      successLine: "4B8C52",
      warning: "FFF6DA",
      warningLine: "C7991B",
    };
  }
  return {
    background: "FFF8F1",
    accent: "B45A3C",
    text: "1F2A35",
    muted: "6A7684",
    soft: "FFF0E3",
    line: "B45A3C",
    success: "EAF6EA",
    successLine: "4B8C52",
    warning: "FFF6DA",
    warningLine: "C7991B",
  };
}

function toPptColor(value: unknown, fallback: string) {
  return String(value ?? fallback).replace(/^#/, "");
}

function contentTypeForExtension(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".png") return "image/png";
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".gif") return "image/gif";
  if (extension === ".webp") return "image/webp";
  if (extension === ".svg") return "image/svg+xml";
  return "application/octet-stream";
}

function bufferToDataUri(buffer: Buffer, mimeType: string) {
  return `data:${mimeType};base64,${buffer.toString("base64")}`;
}

function truncateText(value: string, maxLength: number) {
  return value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

async function loadImageSourceData(source: string, baseDir?: string) {
  if (!source) {
    return null;
  }

  if (source.startsWith("data:image/")) {
    return source;
  }

  if (/^https?:\/\//i.test(source)) {
    const response = await fetch(source);
    if (!response.ok) {
      throw new Error(`Image request failed: ${response.status}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const mimeType = response.headers.get("content-type") ?? contentTypeForExtension(source);
    return bufferToDataUri(Buffer.from(arrayBuffer), mimeType);
  }

  const resolvedPath = path.isAbsolute(source)
    ? source
    : baseDir
      ? path.join(baseDir, source)
      : path.join(process.cwd(), source);
  const file = await readFile(resolvedPath);
  return bufferToDataUri(file, contentTypeForExtension(resolvedPath));
}

function buildImagePlaceholderData(element: SceneElement, theme: Theme, reason?: string) {
  const title = truncateText(String(element.data.cardTitle || element.data.cardLabel || "知识提示"), 28);
  const description = truncateText(String(element.data.cardDescription || element.content || "观察现象，联系本课知识解释原因。"), 72);
  const note = truncateText(reason ? "联系本课知识解释原因。" : "观察现象，提出解释。", 40);
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="720" viewBox="0 0 1200 720">
      <rect x="0" y="0" width="1200" height="720" rx="28" fill="#FFFFFF" stroke="#${theme.line}" stroke-width="4" />
      <rect x="0" y="0" width="1200" height="18" fill="#${theme.accent}" />
      <text x="90" y="190" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="42" font-weight="700" fill="#${theme.text}">${title}</text>
      <text x="90" y="300" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="31" fill="#${theme.text}">${description}</text>
      <text x="90" y="435" font-family="Segoe UI, Microsoft YaHei, sans-serif" font-size="24" fill="#${theme.muted}">${note}</text>
    </svg>
  `.trim();

  return bufferToDataUri(Buffer.from(svg, "utf8"), "image/svg+xml");
}

async function addImageElement(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme, baseDir?: string) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;

  let data: string;
  try {
    const loadedData = await loadImageSourceData(element.content, baseDir);
    data = loadedData ?? buildImagePlaceholderData(element, theme);
  } catch (error) {
    data = buildImagePlaceholderData(element, theme, error instanceof Error ? error.message : String(error));
  }

  slide.addImage({ data, x, y, w, h });
}

function addCardLabel(slide: PptxGenJS.Slide, element: SceneElement, x: number, y: number, w: number, theme: Theme) {
  const label = String(element.data.cardLabel ?? "").trim();
  if (!label) {
    return;
  }

  slide.addText(label, {
    x: x + 0.18,
    y: y + 0.12,
    w: Math.max(0.4, w - 0.36),
    h: 0.18,
    fontSize: 9.5,
    bold: true,
    color: theme.accent,
    margin: 0,
  });
}

function addTextElement(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;
  const content = String(element.content ?? "");
  const fontSize = Number(element.style.fontSize ?? (element.role === "title" ? 24 : 16));
  const align = String(element.style.textAlign ?? (element.role === "question" ? "center" : "left"));
  const color = toPptColor(element.style.color, theme.text);
  const usePlainTextMath = containsInlineMath(content) && (content.length > 90 || /\n/.test(content) || /body|worksheet|support/.test(element.role));

  if (containsInlineMath(content) && !usePlainTextMath) {
    const data = buildRichTextSvgDataUri(content, {
      width: Math.max(220, Math.round(w * 96)),
      height: Math.max(80, Math.round(h * 96)),
      fontSize,
      color: `#${color}`,
      align: align === "center" ? "center" : "left",
      bold: Boolean(element.style.bold ?? element.role === "title"),
      italic: Boolean(element.style.italic ?? false),
    });
    slide.addImage({ data, x, y, w, h });
    return;
  }

  slide.addText(usePlainTextMath ? toPlainTextWithInlineMath(content) : content, {
    x,
    y,
    w,
    h,
    color,
    fontSize,
    bold: Boolean(element.style.bold ?? element.role === "title"),
    italic: Boolean(element.style.italic ?? false),
    margin: Number(element.style.padding ?? 0.04),
    valign: (element.role === "title" ? "mid" : "top") as never,
    fit: element.role === "title" || element.role === "question" ? ("shrink" as never) : undefined,
    breakLine: true,
    align: align as never,
    fontFace: /title|section/.test(element.role) ? "Microsoft YaHei" : "Microsoft YaHei",
  });
}

function addShapeElement(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;
  const fill = toPptColor(element.style.fill ?? element.style.fillColor, theme.soft);
  const border = toPptColor(element.style.borderColor, theme.line);
  const fontSize = Number(element.style.fontSize ?? 14);
  const content = String(element.content ?? "");
  const contentX = x + 0.18;
  const contentY = y + (element.data.cardLabel ? 0.34 : 0.16);
  const contentW = Math.max(0.3, w - 0.36);
  const contentH = Math.max(0.2, h - (element.data.cardLabel ? 0.44 : 0.28));

  slide.addShape("roundRect", {
    x,
    y,
    w,
    h,
    rectRadius: 0.04,
    fill: { color: fill },
    line: { color: border, width: Number(element.style.borderWidth ?? 0.8) },
  });

  addCardLabel(slide, element, x, y, w, theme);

  if (containsInlineMath(content) && content.length <= 72 && !/\n/.test(content)) {
    const data = buildRichTextSvgDataUri(content, {
      width: Math.max(220, Math.round(contentW * 96)),
      height: Math.max(80, Math.round(contentH * 96)),
      fontSize,
      color: `#${toPptColor(element.style.color, theme.text)}`,
      align: String(element.style.textAlign ?? "left") === "center" ? "center" : "left",
    });
    slide.addImage({ data, x: contentX, y: contentY, w: contentW, h: contentH });
    return;
  }

  slide.addText(containsInlineMath(content) ? toPlainTextWithInlineMath(content) : content, {
    x: contentX,
    y: contentY,
    w: contentW,
    h: contentH,
    color: toPptColor(element.style.color, theme.text),
    fontSize,
    valign: "top" as never,
    align: String(element.style.textAlign ?? "left") as never,
    fit: undefined,
    margin: 0,
    breakLine: true,
    fontFace: "Microsoft YaHei",
  });
}

function getTableRows(element: SceneElement) {
  const headers = Array.isArray(element.data.headers) ? element.data.headers : [];
  const rows = Array.isArray(element.data.rows) ? element.data.rows : [];

  if (headers.length || rows.length) {
    return [
      headers.map((header) => ({ text: containsInlineMath(String(header)) ? toPlainTextWithInlineMath(String(header)) : String(header) })),
      ...rows.map((row) =>
        Array.isArray(row)
          ? row.map((cell) => {
              const text = String(cell);
              return { text: containsInlineMath(text) ? toPlainTextWithInlineMath(text) : text };
            })
          : [{ text: containsInlineMath(String(row)) ? toPlainTextWithInlineMath(String(row)) : String(row) }],
      ),
    ];
  }

  return [[{ text: element.content || "核心信息" }, { text: "请补充" }]];
}

function addCoordinateComparisonChart(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;
  const titleColor = toPptColor(element.style.color, theme.text);
  const borderColor = toPptColor(element.style.borderColor, theme.line);
  const accent = theme.accent;
  const blue = "2E6F95";

  slide.addShape("roundRect" as never, {
    x,
    y,
    w,
    h,
    rectRadius: 0.04,
    fill: { color: toPptColor(element.style.fill ?? element.style.fillColor, theme.background) },
    line: { color: borderColor, width: 0.8 },
  });

  const panelW = w * 0.40;
  const panelGap = w * 0.08;
  const leftX = x + w * 0.07;
  const rightX = leftX + panelW + panelGap;
  const axisY = y + h * 0.78;
  const axisTop = y + h * 0.18;
  const innerBottom = y + h * 0.12;

  for (const [panelX, label, trend, color] of [
    [leftX, String(element.data.leftTitle || "图示一"), String(element.data.leftTrend || "down"), accent],
    [rightX, String(element.data.rightTitle || "图示二"), String(element.data.rightTrend || "up"), blue],
  ] as const) {
    slide.addText(label, {
      x: panelX,
      y: y + h * 0.02,
      w: panelW,
      h: 0.2,
      fontSize: 13,
      bold: true,
      color: titleColor,
      align: "center" as never,
      margin: 0,
      fontFace: "Microsoft YaHei",
    });
    slide.addShape("line" as never, { x: panelX + 0.20, y: axisY, w: panelW - 0.30, h: 0, line: { color: borderColor, width: 1.3 } });
    slide.addShape("line" as never, { x: panelX + 0.20, y: axisY, w: 0, h: axisTop - axisY, line: { color: borderColor, width: 1.3 } });
    slide.addText(String(element.data.xLabel || "过程"), {
      x: panelX + panelW - 0.6,
      y: axisY + 0.02,
      w: 0.55,
      h: 0.16,
      fontSize: 9,
      color: theme.muted,
      margin: 0,
      fontFace: "Microsoft YaHei",
    });
    slide.addText(String(element.data.yLabel || "量"), {
      x: panelX - 0.02,
      y: innerBottom,
      w: 0.35,
      h: 0.16,
      fontSize: 9,
      color: theme.muted,
      margin: 0,
      fontFace: "Microsoft YaHei",
    });

    const startY = trend === "down" ? y + h * 0.35 : y + h * 0.58;
    const endY = trend === "down" ? y + h * 0.58 : y + h * 0.35;
    slide.addShape("line" as never, { x: panelX + 0.46, y: startY, w: 0.62, h: 0, line: { color, width: 2.8 } });
    slide.addShape("line" as never, { x: panelX + 1.10, y: endY, w: 0.68, h: 0, line: { color, width: 2.8 } });
    slide.addShape("line" as never, { x: panelX + 1.08, y: startY, w: 0, h: endY - startY, line: { color, width: 1.6 } });
    slide.addText(String(trend === "down" ? element.data.leftStart || "反应物" : element.data.rightStart || "反应物"), {
      x: panelX + 0.38,
      y: startY - 0.23,
      w: 0.7,
      h: 0.18,
      fontSize: 10,
      color: titleColor,
      margin: 0,
      fontFace: "Microsoft YaHei",
    });
    slide.addText(String(trend === "down" ? element.data.leftEnd || "生成物" : element.data.rightEnd || "生成物"), {
      x: panelX + 1.08,
      y: endY - 0.23,
      w: 0.7,
      h: 0.18,
      fontSize: 10,
      color: titleColor,
      margin: 0,
      fontFace: "Microsoft YaHei",
    });
  }
}

function addTimelineChart(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;
  const titleColor = toPptColor(element.style.color, theme.text);
  const borderColor = toPptColor(element.style.borderColor, theme.line);
  slide.addShape("roundRect" as never, {
    x, y, w, h,
    rectRadius: 0.04,
    fill: { color: toPptColor(element.style.fill ?? element.style.fillColor, theme.background) },
    line: { color: borderColor, width: 0.8 },
  });
  slide.addShape("line" as never, { x: x + 0.45, y: y + h * 0.56, w: w - 0.90, h: 0, line: { color: borderColor, width: 1.4 } });
  ["起点", "发展", "结果"].forEach((label, index) => {
    const nodeX = x + 0.70 + index * ((w - 1.4) / 2);
    slide.addShape("ellipse" as never, {
      x: nodeX, y: y + h * 0.49, w: 0.16, h: 0.16,
      fill: { color: theme.accent }, line: { color: theme.accent, width: 0.8 },
    });
    slide.addText(label, {
      x: nodeX - 0.16, y: y + h * 0.30, w: 0.48, h: 0.16,
      fontSize: 11, bold: true, align: "center" as never, color: titleColor, margin: 0, fontFace: "Microsoft YaHei",
    });
  });
}

function addFlowChart(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;
  const titleColor = toPptColor(element.style.color, theme.text);
  const borderColor = toPptColor(element.style.borderColor, theme.line);
  slide.addShape("roundRect" as never, {
    x, y, w, h,
    rectRadius: 0.04,
    fill: { color: toPptColor(element.style.fill ?? element.style.fillColor, theme.background) },
    line: { color: borderColor, width: 0.8 },
  });
  const boxW = 1.0;
  const gap = 0.25;
  const startX = x + 0.40;
  ["步骤一", "步骤二", "步骤三"].forEach((label, index) => {
    const boxX = startX + index * (boxW + gap);
    slide.addShape("roundRect" as never, {
      x: boxX, y: y + h * 0.42, w: boxW, h: 0.42,
      rectRadius: 0.02,
      fill: { color: index === 1 ? theme.soft : theme.background },
      line: { color: borderColor, width: 0.8 },
    });
    slide.addText(label, {
      x: boxX + 0.05, y: y + h * 0.54, w: boxW - 0.10, h: 0.12,
      fontSize: 11, bold: true, align: "center" as never, color: titleColor, margin: 0, fontFace: "Microsoft YaHei",
    });
    if (index < 2) {
      slide.addShape("line" as never, { x: boxX + boxW, y: y + h * 0.63, w: gap - 0.04, h: 0, line: { color: theme.accent, width: 1.4 } });
    }
  });
}

function addCompareChart(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;
  const titleColor = toPptColor(element.style.color, theme.text);
  const borderColor = toPptColor(element.style.borderColor, theme.line);
  slide.addShape("roundRect" as never, {
    x, y, w, h,
    rectRadius: 0.04,
    fill: { color: toPptColor(element.style.fill ?? element.style.fillColor, theme.background) },
    line: { color: borderColor, width: 0.8 },
  });
  slide.addShape("line" as never, { x: x + w / 2, y: y + 0.34, w: 0, h: h - 0.68, line: { color: borderColor, width: 1.0 } });
  slide.addText("对象A", {
    x: x + 0.18, y: y + 0.10, w: w * 0.35, h: 0.14,
    fontSize: 12, bold: true, align: "center" as never, color: titleColor, margin: 0, fontFace: "Microsoft YaHei",
  });
  slide.addText("对象B", {
    x: x + w * 0.55, y: y + 0.10, w: w * 0.27, h: 0.14,
    fontSize: 12, bold: true, align: "center" as never, color: titleColor, margin: 0, fontFace: "Microsoft YaHei",
  });
  slide.addText("标准一\n标准二\n标准三", {
    x: x + 0.18, y: y + 0.42, w: w * 0.28, h: h - 0.60,
    fontSize: 11, color: titleColor, margin: 0.02, fontFace: "Microsoft YaHei",
  });
  slide.addText("异同点\n依据\n结论", {
    x: x + w * 0.56, y: y + 0.42, w: w * 0.24, h: h - 0.60,
    fontSize: 11, color: titleColor, margin: 0.02, fontFace: "Microsoft YaHei",
  });
}

function addGenericChartElement(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const kind = String(element.data.chartKind || "");
  if (kind === "coordinateComparison") {
    addCoordinateComparisonChart(slide, element, theme);
    return;
  }
  if (kind === "timeline") {
    addTimelineChart(slide, element, theme);
    return;
  }
  if (kind === "flow") {
    addFlowChart(slide, element, theme);
    return;
  }
  if (kind === "compare") {
    addCompareChart(slide, element, theme);
    return;
  }

  addShapeElement(slide, { ...element, type: "shape" }, theme);
}

function addTableElement(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme) {
  const x = element.x * SLIDE_WIDTH;
  const y = element.y * SLIDE_HEIGHT;
  const w = element.w * SLIDE_WIDTH;
  const h = element.h * SLIDE_HEIGHT;

  slide.addTable(getTableRows(element), {
    x,
    y,
    w,
    h,
    border: { color: toPptColor(element.style.borderColor, theme.line), pt: Number(element.style.borderWidth ?? 1) },
    fill: { color: toPptColor(element.style.fill ?? element.style.fillColor, theme.background) },
    color: toPptColor(element.style.color, theme.text),
    fontSize: Number(element.style.fontSize ?? 15),
    margin: 0.08,
    valign: "top" as never,
    bold: Boolean(element.style.bold ?? false),
    fontFace: "Microsoft YaHei",
  });
}

async function addElement(slide: PptxGenJS.Slide, element: SceneElement, theme: Theme, baseDir?: string) {
  if (element.type === "background") {
    slide.addShape("rect", {
      x: element.x * SLIDE_WIDTH,
      y: element.y * SLIDE_HEIGHT,
      w: element.w * SLIDE_WIDTH,
      h: element.h * SLIDE_HEIGHT,
      fill: { color: toPptColor(element.style.fill ?? element.style.fillColor, theme.background) },
      line: { color: toPptColor(element.style.fill ?? element.style.fillColor, theme.background), transparency: 100 },
    });
    return;
  }

  if (element.type === "image") {
    await addImageElement(slide, element, theme, baseDir);
    return;
  }

  if (element.type === "text" || element.type === "latex") {
    addTextElement(slide, element, theme);
    return;
  }

  if (element.type === "shape") {
    addShapeElement(slide, element, theme);
    return;
  }

  if (element.type === "chart") {
    addGenericChartElement(slide, element, theme);
    return;
  }

  if (element.type === "table") {
    addTableElement(slide, element, theme);
  }
}

export async function exportSceneDocumentToPptx(sceneDocument: SceneDocument, targetPath: string) {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "Codex";
  pptx.subject = sceneDocument.selection.chapter;
  pptx.title = `${sceneDocument.selection.subject} - ${sceneDocument.selection.chapter}`;
  pptx.company = "AI PPT Generator";
  const theme = resolveTheme(sceneDocument.selection.subject);
  const assetBaseDir = path.dirname(targetPath);

  for (const scene of sceneDocument.scenes) {
    const slide = pptx.addSlide();
    slide.background = { color: theme.background };
    slide.addShape("rect", {
      x: 0.78,
      y: 0.56,
      w: 11.5,
      h: 0.02,
      fill: { color: theme.line },
      line: { color: theme.line, transparency: 100 },
    });

    for (const element of scene.elements) {
      await addElement(slide, element, theme, assetBaseDir);
    }

    slide.addText(String(scene.order), {
      x: 12.55,
      y: 7.05,
      w: 0.35,
      h: 0.16,
      color: theme.muted,
      fontSize: 8,
      margin: 0,
      align: "right" as never,
      fontFace: "Microsoft YaHei",
    });
  }

  await pptx.writeFile({ fileName: targetPath });
  await repairPptxPackage(targetPath);
}
