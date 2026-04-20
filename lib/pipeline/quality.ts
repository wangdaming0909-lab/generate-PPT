import { TaskLogger } from "../logger";
import { SceneDocument, VisualSpec } from "../types";
import {
  buildFallbackContentBlocks,
  resolveTemplateId,
  sanitizeContentBlocksWithReport,
  sanitizeNarrationLines,
  sanitizeSceneTitle,
  sceneSemanticIssues,
  summarizeSemanticScene,
} from "./teaching";

type Scene = SceneDocument["scenes"][number];

export type QualityReportItem = {
  sceneId: string;
  order: number;
  issue: string;
  action: string;
  elementId?: string;
};

export type QualityReport = {
  checkedAt: string;
  totalScenes: number;
  items: QualityReportItem[];
  metrics: {
    bulletHeavySlides: number;
    emptyExampleSlides: number;
    introWithoutQuestionSlides: number;
    decorativeVisualFallbackCount: number;
    dirtyLabelHits: number;
    trimmedSlides: number;
    fallbackSlides: number;
    overflowRiskSlides: number;
  };
};

function cloneDocument(document: SceneDocument): SceneDocument {
  return JSON.parse(JSON.stringify(document)) as SceneDocument;
}

function extractSceneBlockText(blocks: Scene["contentBlocks"], mode: "keyPoints" | "mustInclude") {
  return blocks.flatMap((block) => {
    switch (block.kind) {
      case "questionPrompt":
        return mode === "mustInclude" ? [block.question, block.task] : [block.context, block.question, block.task];
      case "objectiveList":
        return mode === "mustInclude" ? [...block.items] : [...block.items, ...block.successCriteria];
      case "conceptGroup":
        return mode === "mustInclude" ? [...block.points] : [...block.points, block.emphasis];
      case "processSteps":
        return [...block.steps, ...(mode === "mustInclude" ? [] : [block.note])];
      case "workedExample":
        return mode === "mustInclude" ? [block.problem, ...block.steps, block.answer] : [...block.steps, block.answer, block.keyReminder];
      case "practiceSet":
        return mode === "mustInclude" ? [...block.tasks] : [block.instructions, ...block.tasks, block.hint];
      case "summaryGrid":
        return [...block.knowledge, ...block.methods, ...block.pitfalls];
      case "visualNote":
        return mode === "mustInclude" ? [block.description, ...block.items] : [block.title, block.description, ...block.items];
    }
  }).filter(Boolean);
}

function sanitizeScene(scene: Scene, document: SceneDocument, reportItems: QualityReportItem[]) {
  const originalContentBlocks = JSON.parse(JSON.stringify(scene.contentBlocks ?? []));
  const sanitized = sanitizeContentBlocksWithReport(scene.contentBlocks ?? []);

  scene.title = sanitizeSceneTitle(String(scene.title ?? "").trim(), `第 ${scene.order} 页`);
  scene.narration = sanitizeNarrationLines(scene.narration ?? []);
  scene.contentBlocks = sanitized.blocks;
  if (scene.data?.stageKey === "present") {
    const processBlock = scene.contentBlocks.find(
      (block): block is Extract<Scene["contentBlocks"][number], { kind: "processSteps" }> => block.kind === "processSteps",
    );
    if (processBlock?.title) {
      scene.title = sanitizeSceneTitle(processBlock.title, scene.title);
    }
  }
  scene.data = {
    templateId: resolveTemplateId({
      scenePedagogy: scene.scenePedagogy,
      stageKey: scene.data?.stageKey,
      stageSubtype: scene.data?.stageSubtype,
    }),
    layoutMode: "fixedTemplate",
    layoutProfile: scene.data?.layoutProfile ?? (scene.data?.stageKey ? "referencePptLike" : "default"),
    stageKey: scene.data?.stageKey,
    stageSubtype: scene.data?.stageSubtype ?? "",
    layoutWarnings: [
      ...(Array.isArray(scene.data?.layoutWarnings) ? scene.data.layoutWarnings : []),
      ...(sanitized.report.trimmedBlockCount > 0 ? ["contentTrimmedForLayout"] : []),
      ...(sanitized.report.overflowRiskBlockCount > 0 ? ["contentNearCapacity"] : []),
    ],
  };

  if (sanitized.report.dirtyLabelHits > 0) {
    reportItems.push({
      sceneId: scene.sceneId,
      order: scene.order,
      issue: "dirty_student_text",
      action: "sanitized_text",
    });
  }

  if (sanitized.report.trimmedBlockCount > 0) {
    reportItems.push({
      sceneId: scene.sceneId,
      order: scene.order,
      issue: "content_exceeded_template_capacity",
      action: "trimmed_for_layout",
    });
  }

  const issues = sceneSemanticIssues({ scenePedagogy: scene.scenePedagogy, contentBlocks: scene.contentBlocks });
  const conceptOnlyBlocks = scene.contentBlocks.filter((block) => block.kind === "conceptGroup");
  if (
    conceptOnlyBlocks.length > 0 &&
    conceptOnlyBlocks.every((block) => block.points.length === 0) &&
    !scene.contentBlocks.some((block) => block.kind === "processSteps")
  ) {
    issues.push("concept_points_empty");
  }
  if (
    scene.data?.stageKey === "check" &&
    !scene.contentBlocks.some((block) => block.kind === "practiceSet")
  ) {
    issues.push("check_not_practice_set");
  }
  if (
    scene.data?.stageKey === "present" &&
    !scene.contentBlocks.some((block) => block.kind === "processSteps" && block.steps.length >= 2)
  ) {
    issues.push("present_missing_showcase_steps");
  }
  if (issues.length > 0) {
    const fallback = buildFallbackContentBlocks(
      {
        sceneId: scene.sceneId,
        order: scene.order,
        title: scene.title,
        sceneType: scene.sceneType,
        scenePedagogy: scene.scenePedagogy,
        stageKey: scene.data?.stageKey,
        stageLabel: scene.data?.stageKey ?? "",
        stageOrder: scene.order,
        stageSubtype: scene.data?.stageSubtype ?? "",
        sourceStrictness: scene.data?.stageKey ? "lessonPlanOnly" : "normal",
        teachingGoal: scene.narration?.[0] ?? "",
        pageIntent: scene.narration?.[1] ?? "",
        keyPoints: extractSceneBlockText(scene.contentBlocks, "keyPoints"),
        mustInclude: extractSceneBlockText(originalContentBlocks as Scene["contentBlocks"], "mustInclude"),
        suggestedAssets: [],
        recommendedVisual: scene.visualSpec,
        layoutHint: scene.data.templateId,
        evidenceIds: scene.trace.sources.map((source) => source.refId),
        mustShowProblem: scene.scenePedagogy === "intro" || scene.scenePedagogy === "exampleWorked" || scene.scenePedagogy === "practice",
        mustShowWorkedSteps: scene.scenePedagogy === "exampleWorked",
        visualSpec: scene.visualSpec,
      },
      document.lessonPlanContext,
    );

    const fallbackSanitized = sanitizeContentBlocksWithReport(fallback.contentBlocks).blocks;
    const currentSummary = summarizeSemanticScene(scene.contentBlocks);
    const fallbackSummary = summarizeSemanticScene(fallbackSanitized);
    if (scene.data?.stageKey === "check" || !currentSummary || fallbackSummary.length > currentSummary.length) {
      scene.contentBlocks = fallbackSanitized;
    }
    scene.narration = Array.from(new Set([...scene.narration, ...sanitizeNarrationLines(fallback.narration)]));
    scene.visualSpec = fallback.visualSpec as VisualSpec;
    reportItems.push({
      sceneId: scene.sceneId,
      order: scene.order,
      issue: issues.join(","),
      action: "replaced_with_pedagogy_fallback",
    });
  }

  scene.elements = [];
}

function countBulletHeavySlides(scene: Scene) {
  return scene.contentBlocks.some((block) => {
    if (block.kind === "conceptGroup") {
      return block.points.length > 4;
    }
    if (block.kind === "practiceSet") {
      return block.tasks.length > 4;
    }
    return false;
  });
}

function countDecorativeFallbacks(scene: Scene) {
  return scene.elements.filter((element) => Boolean(element.data?.renderAsConceptCard)).length;
}

function hasEvaluateFormulaBucket(scene: Scene) {
  if (scene.data?.stageKey !== "evaluate") {
    return false;
  }

  const summary = scene.contentBlocks.find((block): block is Extract<Scene["contentBlocks"][number], { kind: "summaryGrid" }> => block.kind === "summaryGrid");
  if (!summary) {
    return false;
  }

  const lines = [...summary.knowledge, ...summary.methods];
  const formulaLikeCount = lines.filter((line) =>
    /Q_\{|E_\{|\\rightarrow|断键吸热|成键放热|反应物总能量|生成物总能量/u.test(String(line ?? "")),
  ).length;
  return formulaLikeCount >= Math.max(2, Math.ceil(lines.length / 2));
}

function hasCheckMetaMixedIntoTask(scene: Scene) {
  if (scene.data?.stageKey !== "check") {
    return false;
  }

  const practice = scene.contentBlocks.find((block): block is Extract<Scene["contentBlocks"][number], { kind: "practiceSet" }> => block.kind === "practiceSet");
  if (!practice) {
    return false;
  }

  return practice.tasks.some((item) => /分层检测|基础题扫清|加餐题综合考察/u.test(String(item ?? "")));
}

export function normalizeSceneDocumentForTeaching(input: SceneDocument, logger?: TaskLogger) {
  const sceneDocument = cloneDocument(input);
  const report: QualityReport = {
    checkedAt: new Date().toISOString(),
    totalScenes: sceneDocument.scenes.length,
    items: [],
    metrics: {
      bulletHeavySlides: 0,
      emptyExampleSlides: 0,
      introWithoutQuestionSlides: 0,
      decorativeVisualFallbackCount: 0,
      dirtyLabelHits: 0,
      trimmedSlides: 0,
      fallbackSlides: 0,
      overflowRiskSlides: 0,
    },
  };

  for (const scene of sceneDocument.scenes) {
    sanitizeScene(scene, sceneDocument, report.items);
    const issues = sceneSemanticIssues({ scenePedagogy: scene.scenePedagogy, contentBlocks: scene.contentBlocks });
    const sceneItems = report.items.filter((item) => item.sceneId === scene.sceneId);

    if (scene.scenePedagogy === "intro" && issues.includes("intro_missing_question")) {
      report.metrics.introWithoutQuestionSlides += 1;
    }
    if (scene.scenePedagogy === "exampleWorked" && issues.includes("example_incomplete")) {
      report.metrics.emptyExampleSlides += 1;
    }
    if (countBulletHeavySlides(scene)) {
      report.metrics.bulletHeavySlides += 1;
    }
    if (scene.data.layoutWarnings.includes("contentTrimmedForLayout")) {
      report.metrics.trimmedSlides += 1;
    }
    if (scene.data.layoutWarnings.includes("contentNearCapacity")) {
      report.metrics.overflowRiskSlides += 1;
    }

    report.metrics.decorativeVisualFallbackCount += countDecorativeFallbacks(scene);
    report.metrics.dirtyLabelHits += sceneItems.filter((item) => item.issue === "dirty_student_text").length;
    report.metrics.fallbackSlides += sceneItems.filter((item) => item.action === "replaced_with_pedagogy_fallback").length;

    if (!summarizeSemanticScene(scene.contentBlocks)) {
      report.items.push({
        sceneId: scene.sceneId,
        order: scene.order,
        issue: "empty_student_facing_content",
        action: "fallback_summary_added",
      });
      scene.narration.push("请围绕本页核心任务进行口头讲解。");
    }
    if (hasEvaluateFormulaBucket(scene) || hasCheckMetaMixedIntoTask(scene)) {
      const fallback = buildFallbackContentBlocks(
        {
          sceneId: scene.sceneId,
          order: scene.order,
          title: scene.title,
          sceneType: scene.sceneType,
          scenePedagogy: scene.scenePedagogy,
          stageKey: scene.data?.stageKey,
          stageLabel: scene.data?.stageKey ?? "",
          stageOrder: scene.order,
          stageSubtype: scene.data?.stageSubtype ?? "",
          sourceStrictness: "lessonPlanOnly",
          teachingGoal: scene.narration?.[0] ?? "",
          pageIntent: scene.narration?.[1] ?? "",
          keyPoints: extractSceneBlockText(scene.contentBlocks, "keyPoints"),
          mustInclude: extractSceneBlockText(scene.contentBlocks, "mustInclude"),
          suggestedAssets: [],
          recommendedVisual: scene.visualSpec,
          layoutHint: scene.data.templateId,
          evidenceIds: scene.trace.sources.map((source) => source.refId),
          mustShowProblem: scene.scenePedagogy === "practice",
          mustShowWorkedSteps: false,
          visualSpec: scene.visualSpec,
        },
        sceneDocument.lessonPlanContext,
      );

      scene.contentBlocks = sanitizeContentBlocksWithReport(fallback.contentBlocks).blocks;
      scene.elements = [];
      report.items.push({
        sceneId: scene.sceneId,
        order: scene.order,
        issue: hasEvaluateFormulaBucket(scene) ? "evaluate_formula_bucket" : "check_meta_mixed_into_task",
        action: "replaced_with_teaching_fallback",
      });
    }
  }

  if (report.items.length) {
    logger?.info("quality", "Applied semantic content guardrails and classroom validation.", { itemCount: report.items.length });
  } else {
    logger?.info("quality", "Semantic content guardrails checked with no changes.");
  }

  return { sceneDocument, report };
}
