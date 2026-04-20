import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AppError, errorCodes } from "../errors";
import { TaskLogger } from "../logger";
import { ensureDir } from "../storage";
import { GenerationConfig, LessonPlanContext, SceneDocument } from "../types";

type Scene = SceneDocument["scenes"][number];
type ImageElement = Scene["elements"][number];

type PexelsPhoto = {
  id: number;
  alt: string;
  src: {
    original?: string;
    large2x?: string;
    large?: string;
    medium?: string;
  };
};

const ABSTRACT_VISUAL_HINTS = [
  "diagram",
  "chart",
  "table",
  "worksheet",
  "boardstyle",
  "comparisontable",
  "process",
  "步骤",
  "流程",
  "结构",
  "对比",
  "板演",
  "知识图",
  "表格",
  "示意",
];

const REAL_WORLD_PHOTO_HINTS = [
  "生活",
  "情境",
  "蛋糕",
  "苹果",
  "米饭",
  "自热",
  "冷敷",
  "实验现象",
  "火焰",
  "实物",
  "rice",
  "cold pack",
  "flame",
];

const NEGATIVE_STOCK_PHOTO_HINTS = ["classroom", "office", "meeting", "desk", "workspace"];

const REAL_PHOTO_QUERY_MAP: Array<{ pattern: RegExp; queries: string[]; acceptHints: string[] }> = [
  {
    pattern: /自热米饭|自热食品|自热火锅|加热包|放热现象/u,
    queries: [
      "self heating rice meal",
      "self heating hot pot meal",
      "flameless ration heater meal",
      "steaming food container",
    ],
    acceptHints: ["meal", "food", "rice", "steam", "container", "heater", "hot pot"],
  },
  {
    pattern: /化学冷敷袋|冷敷袋|冰袋|降温|吸热现象/u,
    queries: ["instant cold pack", "chemical cold pack", "ice pack sports injury", "cold compress pack"],
    acceptHints: ["cold", "ice", "pack", "injury", "compress", "sports"],
  },
  {
    pattern: /燃烧|火焰|蜡烛|酒精灯/u,
    queries: ["flame combustion experiment", "burning candle flame", "chemistry flame experiment"],
    acceptHints: ["flame", "fire", "burning", "candle", "experiment"],
  },
  {
    pattern: /镁条|盐酸|试管|实验现象/u,
    queries: ["chemistry test tube reaction", "laboratory chemical reaction test tube", "magnesium hydrochloric acid reaction"],
    acceptHints: ["chemistry", "laboratory", "test tube", "reaction", "experiment"],
  },
];

function slugify(input: string) {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "image";
}

function normalizeLookupText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function isRemoteImageSource(value: string) {
  return /^https?:\/\//i.test(value);
}

function isLocalImageSource(value: string) {
  return /\.(png|jpe?g|webp|gif|svg)$/i.test(value) || value.startsWith("assets/") || value.startsWith("artifacts/");
}

function shouldSearchInsteadOfDownloading(source: string) {
  try {
    const url = new URL(source);
    return url.hostname === "example.com" || url.hostname.endsWith(".example.com");
  } catch {
    return false;
  }
}

function extensionFromUrl(value: string) {
  try {
    const url = new URL(value);
    const extension = path.extname(url.pathname).toLowerCase();
    if ([".jpg", ".jpeg", ".webp", ".png"].includes(extension)) {
      return extension === ".jpeg" ? ".jpg" : extension;
    }
  } catch {
    // ignore
  }
  return ".jpg";
}

function buildElementIntentText(scene: Scene, element: ImageElement) {
  return normalizeLookupText([
    scene.title,
    scene.scenePedagogy,
    scene.visualSpec,
    element.role,
    element.content,
    ...(Array.isArray(element.data.keywords) ? element.data.keywords.map(String) : []),
  ].join(" "));
}

function hasAnyHint(text: string, hints: string[]) {
  return hints.some((hint) => text.includes(hint));
}

function mappedPhotoIntent(value: string) {
  return REAL_PHOTO_QUERY_MAP.find((item) => item.pattern.test(value));
}

function intentKeywords(element: ImageElement) {
  return Array.isArray(element.data.keywords) ? element.data.keywords.map(String).filter(Boolean) : [];
}

function isAbstractTeachingVisual(scene: Scene, element: ImageElement) {
  const visualIntent = normalizeLookupText(String(element.data.visualIntent ?? scene.visualSpec ?? ""));
  if (scene.visualSpec !== "realPhoto") {
    return true;
  }
  if (visualIntent && hasAnyHint(visualIntent, ABSTRACT_VISUAL_HINTS)) {
    return true;
  }
  return hasAnyHint(buildElementIntentText(scene, element), ABSTRACT_VISUAL_HINTS);
}

export function shouldSearchForRealPhoto(scene: Scene, element: ImageElement) {
  if (scene.scenePedagogy !== "intro" && scene.visualSpec !== "realPhoto") {
    return false;
  }

  const text = buildElementIntentText(scene, element);
  if (isAbstractTeachingVisual(scene, element)) {
    return false;
  }

  return hasAnyHint(text, REAL_WORLD_PHOTO_HINTS) || scene.visualSpec === "realPhoto";
}

function buildSearchQueries(params: {
  sceneTitle: string;
  selection: SceneDocument["selection"];
  lessonPlanContext: LessonPlanContext;
  element: ImageElement;
  scene: Scene;
}) {
  const chapter = params.selection.chapter.trim();
  const subject = params.selection.subject.trim();
  const lessonTitle = params.lessonPlanContext.lessonTitle.trim();
  const elementKeywords = intentKeywords(params.element);
  const compactIntent = [params.element.content, ...elementKeywords, params.sceneTitle].join(" ");
  const mapped = mappedPhotoIntent(compactIntent);
  const questionLike = params.scene.contentBlocks
    .flatMap((block) => (block.kind === "questionPrompt" ? [block.question, block.context] : []))
    .join(" ");

  const queries = [
    ...(mapped?.queries ?? []),
    ...elementKeywords,
    params.element.content,
    `${subject} ${chapter}`,
    params.sceneTitle,
    `${lessonTitle} ${questionLike}`,
  ];

  return Array.from(new Set(queries.map((item) => item.replace(/\s+/g, " ").trim()).filter((item) => item && item.length <= 80)));
}

async function saveBufferAsset(targetPath: string, buffer: Buffer) {
  await ensureDir(path.dirname(targetPath));
  await writeFile(targetPath, buffer);
}

async function downloadImage(source: string, targetPath: string) {
  const response = await fetch(source);
  if (!response.ok) {
    throw new Error(`Image request failed: ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  await saveBufferAsset(targetPath, Buffer.from(arrayBuffer));
}

async function searchPexelsPhotos(query: string, logger: TaskLogger) {
  const apiKey = process.env.PEXELS_API_KEY;
  if (!apiKey) {
    throw new AppError(
      errorCodes.aiGenerationFailed,
      "已启用自动配图，但当前环境没有配置 PEXELS_API_KEY，无法搜索真实图片。",
      500,
    );
  }

  logger.info("images", "开始搜索真实图片", { query });

  const response = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=6&orientation=landscape`, {
    headers: { Authorization: apiKey },
  });

  if (!response.ok) {
    throw new Error(`Pexels search failed: ${response.status}`);
  }

  const payload = (await response.json()) as { photos?: PexelsPhoto[] };
  return payload.photos ?? [];
}

function tokenizeMatchWords(value: string) {
  return value
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter((item) => item.length >= 2);
}

function pickPhoto(photos: PexelsPhoto[], element: ImageElement, query: string) {
  const contentWords = Array.from(new Set([...tokenizeMatchWords(element.content), ...tokenizeMatchWords(query)]));
  const mapped = mappedPhotoIntent(`${element.content} ${intentKeywords(element).join(" ")} ${query}`);

  if (!contentWords.length) {
    return null;
  }

  const ranked = photos
    .map((photo) => {
      const alt = normalizeLookupText(photo.alt ?? "");
      const mappedScore = mapped ? mapped.acceptHints.filter((word) => alt.includes(word)).length : 0;
      const positiveScore = contentWords.filter((word) => alt.includes(word)).length + mappedScore * 2;
      const negativeScore = NEGATIVE_STOCK_PHOTO_HINTS.filter((word) => alt.includes(word)).length;
      return { photo, score: positiveScore * 2 - negativeScore * 3 };
    })
    .sort((left, right) => right.score - left.score);

  const best = ranked[0];
  if (mapped && best && best.score >= 0 && !NEGATIVE_STOCK_PHOTO_HINTS.some((word) => normalizeLookupText(best.photo.alt ?? "").includes(word))) {
    return best.photo;
  }
  if (!best || best.score < 1) {
    return null;
  }

  return best.photo;
}

export function buildConceptFallbackDescription(scene: Scene, element: ImageElement) {
  const text = buildElementIntentText(scene, element);

  if (scene.scenePedagogy === "practice" || scene.visualSpec === "boardStyle") {
    return "按题目要求写出步骤、依据和结论。";
  }

  if (scene.visualSpec === "comparisonTable") {
    return "比较核心知识点、条件和结论之间的关系。";
  }

  if (scene.visualSpec === "process") {
    return "按顺序梳理知识形成过程、解题路径或实验步骤。";
  }

  if (scene.scenePedagogy === "intro" || hasAnyHint(text, REAL_WORLD_PHOTO_HINTS)) {
    return "观察生活现象，思考其中的能量变化。";
  }

  return `${scene.title}：抓住本页核心关系，尝试用一句话说明理由。`;
}

function markAsConceptCard(scene: Scene, element: ImageElement, reason: string) {
  element.data.renderAsConceptCard = true;
  element.data.imageResolution = reason;
  element.data.cardTitle = scene.title;
  element.data.cardDescription = buildConceptFallbackDescription(scene, element);
}

function hideImageElement(element: ImageElement, reason: string) {
  element.data.imageResolution = reason;
  element.data.imageOmitted = true;
  element.w = 0;
  element.h = 0;
  element.content = "";
}

async function materializeExistingImage(params: {
  taskDir: string;
  sceneTitle: string;
  element: ImageElement;
  logger: TaskLogger;
}) {
  const source = params.element.content.trim();
  const extension = path.extname(source) || ".png";
  const fileName = `${slugify(params.sceneTitle)}-${slugify(params.element.id)}${extension}`;
  const relativePath = path.posix.join("assets", "images", fileName);
  const targetPath = path.join(params.taskDir, "assets", "images", fileName);

  if (isRemoteImageSource(source)) {
    if (shouldSearchInsteadOfDownloading(source)) {
      return null;
    }
    await downloadImage(source, targetPath);
    params.logger.info("images", "远程图片已下载到任务目录", {
      sceneTitle: params.sceneTitle,
      elementId: params.element.id,
      source,
      targetPath,
    });
    return relativePath;
  }

  if (isLocalImageSource(source)) {
    const sourcePath = path.isAbsolute(source) ? source : path.join(process.cwd(), source);
    const file = await readFile(sourcePath);
    await saveBufferAsset(targetPath, file);
    params.logger.info("images", "本地图片已复制到任务目录", {
      sceneTitle: params.sceneTitle,
      elementId: params.element.id,
      sourcePath,
      targetPath,
    });
    return relativePath;
  }

  return null;
}

async function searchAndDownloadImage(params: {
  taskDir: string;
  sceneTitle: string;
  scene: Scene;
  selection: SceneDocument["selection"];
  lessonPlanContext: LessonPlanContext;
  element: ImageElement;
  generationConfig: GenerationConfig;
  logger: TaskLogger;
}) {
  const queries = buildSearchQueries({
    sceneTitle: params.sceneTitle,
    scene: params.scene,
    selection: params.selection,
    lessonPlanContext: params.lessonPlanContext,
    element: params.element,
  });

  for (const query of queries) {
    const photos = await searchPexelsPhotos(query, params.logger);
    const photo = pickPhoto(photos, params.element, query);
    const imageUrl = photo?.src.large2x ?? photo?.src.large ?? photo?.src.medium ?? photo?.src.original;
    if (!photo || !imageUrl) {
      continue;
    }

    const extension = extensionFromUrl(imageUrl);
    const fileName = `${slugify(params.sceneTitle)}-${slugify(params.element.id)}${extension}`;
    const relativePath = path.posix.join("assets", "images", fileName);
    const targetPath = path.join(params.taskDir, "assets", "images", fileName);

    await downloadImage(imageUrl, targetPath);
    params.logger.info("images", "已找到并下载真实图片", {
      sceneTitle: params.sceneTitle,
      elementId: params.element.id,
      query,
      photoId: photo.id,
      imageUrl,
      targetPath,
      provider: params.generationConfig.imageProvider,
    });
    return relativePath;
  }

  return null;
}

export async function materializeSceneImages(params: {
  taskId: string;
  taskDir: string;
  sceneDocument: SceneDocument;
  lessonPlanContext: LessonPlanContext;
  generationConfig: GenerationConfig;
  logger: TaskLogger;
}) {
  const nextDocument: SceneDocument = JSON.parse(JSON.stringify(params.sceneDocument));

  for (const scene of nextDocument.scenes) {
    for (const element of scene.elements) {
      if (element.type !== "image") {
        continue;
      }

      try {
        const existingImagePath = await materializeExistingImage({
          taskDir: params.taskDir,
          sceneTitle: scene.title,
          element,
          logger: params.logger,
        });

        if (existingImagePath) {
          element.content = existingImagePath;
          continue;
        }

        if (!shouldSearchForRealPhoto(scene, element)) {
          hideImageElement(element, "abstract_teaching_visual");
          params.logger.info("images", "当前元素更适合教学图示或问题引导，不再搜索真实照片", {
            sceneTitle: scene.title,
            elementId: element.id,
          });
          continue;
        }

        const searchedImagePath = await searchAndDownloadImage({
          taskDir: params.taskDir,
          sceneTitle: scene.title,
          scene,
          selection: nextDocument.selection,
          lessonPlanContext: params.lessonPlanContext,
          element,
          generationConfig: params.generationConfig,
          logger: params.logger,
        });

        if (searchedImagePath) {
          element.content = searchedImagePath;
          continue;
        }

        hideImageElement(element, "no_relevant_photo_found");
        params.logger.warn("images", "未找到合适的真实图片，当前页保留文字内容，不再插入占位图", {
          sceneTitle: scene.title,
          elementId: element.id,
          query: element.content,
        });
      } catch (error) {
        hideImageElement(element, "image_search_failed");
        params.logger.warn("images", "真实图片处理失败，当前页保留文字内容，不再插入占位图", {
          sceneTitle: scene.title,
          elementId: element.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return nextDocument;
}
