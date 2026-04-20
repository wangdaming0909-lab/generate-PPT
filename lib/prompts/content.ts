import { ConflictRecord, LessonPlanContext, SceneOutline, TeachingSelection } from "../types";

export function buildContentSystemPrompt() {
  return `You generate classroom-ready slide content for a lesson PPT.
Rules:
1. Do not invent facts beyond the lesson plan.
2. Return JSON only.
3. The response must include scenePedagogy, visualSpec, and contentBlocks.
4. Do not use filler labels like placeholder, fallback, visual, teachingComponent, KEY IDEAS.
5. Student-facing content must be concise but information-dense and directly teachable.
6. Intro slides must contain a real question or task, not a decorative cover.
7. If outline.stageKey exists, follow that stage strictly and do not drift into other stages.
8. Do not turn normal lecture pages into all-card layouts, filler cards, or stage-label placeholders.
9. exampleWorked slides must include problem, steps[], answer, and keyReminder.
10. practice slides must show visible tasks, not just a title.
11. summary slides must organize knowledge, methods, and pitfalls.
12. Each slide should still feel like a complete teaching page even without narration.
13. Avoid empty or low-density pages. A normal lecture slide should usually expose at least 3 meaningful teaching points.
14. elements should be provided when possible so the exported PPT keeps the intended information density, but do not force decorative cards.
15. Do not add transition sentences, extension sections, or cross-stage narration that is not supported by the current outline and lesson-plan evidence.
16. If outline.stageKey exists, write only the content needed for that stage and do not preview or summarize later stages.
17. Target style is a teacher classroom PPT shown to students, not a worksheet, dashboard, or design showcase.
18. Objective pages such as 教学目标 / 重难点 should usually read like normal lecture slides with clear headings and complete sentences, not boxed fragments.
19. Keep wording classroom-ready: complete enough to teach from directly, but do not simply paste raw lesson-plan notes.
20. Keep a stable font hierarchy in mind: title, section heading, body, and note should feel consistent from slide to slide.`;
}

export function buildContentUserPrompt(input: {
  selection: TeachingSelection;
  lessonPlanContext: LessonPlanContext;
  conflicts: ConflictRecord[];
  outline: SceneOutline;
}) {
  const evidence = input.lessonPlanContext.evidenceChunks
    .filter((chunk) => input.outline.evidenceIds.includes(chunk.id))
    .slice(0, 4)
    .map((chunk) => ({
      id: chunk.id,
      summary: chunk.summary,
      keywords: chunk.keywords.slice(0, 6),
    }));

  return JSON.stringify(
    {
      instruction: "Generate a content-rich classroom slide for the current outline.",
      selection: {
        subject: input.selection.subject,
        chapter: input.selection.chapter,
        gradeStage: input.selection.gradeStage,
      },
      lessonTitle: input.lessonPlanContext.lessonTitle,
      lessonSummary: input.lessonPlanContext.summary,
      outline: {
        sceneId: input.outline.sceneId,
        order: input.outline.order,
        title: input.outline.title,
        sceneType: input.outline.sceneType,
        scenePedagogy: input.outline.scenePedagogy,
        stageKey: input.outline.stageKey ?? "",
        stageLabel: input.outline.stageLabel ?? "",
        stageSubtype: input.outline.stageSubtype ?? "",
        keyPoints: input.outline.keyPoints.slice(0, 5),
        mustInclude: input.outline.mustInclude.slice(0, 4),
        suggestedAssets: input.outline.suggestedAssets.slice(0, 4),
        visualSpec: input.outline.visualSpec,
      },
      evidence,
      classroomQuestions: input.lessonPlanContext.classroomQuestions.slice(0, 5),
      examplesAndExercises: input.lessonPlanContext.examplesAndExercises.slice(0, 5),
      requirements: {
        scenePedagogy: input.outline.scenePedagogy,
        mustShowProblem: input.outline.mustShowProblem,
        mustShowWorkedSteps: input.outline.mustShowWorkedSteps,
        stageKey: input.outline.stageKey ?? "",
        stageLabel: input.outline.stageLabel ?? "",
        stageSubtype: input.outline.stageSubtype ?? "",
        sourceStrictness: input.outline.sourceStrictness ?? "normal",
        visibleTextMustBeShort: true,
        visibleTextMustBeSubstantial: true,
        pageGoals: [
          "Do not output generic filler pages",
          "Prefer classroom expressions over outline bullets, but keep enough concrete content",
          "If outline.stageKey exists, keep the content inside that exact stage only",
          "Do not add transitional or extended content beyond the current stage",
          "When the lesson flow is 6+1, the page should read like a direct teaching page from the uploaded document",
          "Do not default to whole-slide knowledge cards or empty stage labels",
          "If the outline is exampleWorked, the slide must look teachable without extra editing",
          "Keep worked examples complete enough to be used directly in class",
          "Keep practice pages concrete enough that students can answer from the slide",
          "If a page would otherwise be too thin, expand with evidence-based explanation, steps, examples, or contrast points",
          "For think pages, do not only paste the task text; turn it into observable points, judgment clues, comparison rows, or explanation steps",
          "When content naturally forms categories, process steps, or observation-to-conclusion relations, prefer table/process/contrast structure over plain bullet dumping",
          "For objectives, key points, and difficult points, prefer plain teaching composition over decorative panel splitting",
          "For evaluate pages, explain conclusions and methods like a teacher's recap slide, not a mechanical summary bucket",
        ],
      },
      outputSchema: {
        sceneId: input.outline.sceneId,
        order: input.outline.order,
        title: input.outline.title,
        sceneType: input.outline.sceneType,
        scenePedagogy: input.outline.scenePedagogy,
        visualSpec: input.outline.visualSpec,
        narration: ["Teacher narration only"],
        contentBlocks: [
          {
            kind: "questionPrompt",
            context: "Context sentence",
            question: "Visible classroom question",
            task: "What students should do now",
          },
        ],
        elements: [
          {
            id: "el_title",
            type: "text",
            role: "title",
            content: "Slide title",
            x: 0.07,
            y: 0.08,
            w: 0.84,
            h: 0.1,
            style: { fontSize: 24, bold: true, color: "#1F2A35" },
            data: {},
          },
          {
            id: "el_body",
            type: "text",
            role: "body",
            content: "Three or more meaningful teaching points",
            x: 0.08,
            y: 0.22,
            w: 0.46,
            h: 0.52,
            style: { fontSize: 17, color: "#243444" },
            data: {},
          },
        ],
        evidenceIds: input.outline.evidenceIds,
        data: {
          templateId: input.outline.layoutHint,
          layoutMode: "freeform",
          layoutWarnings: [],
        },
        trace: {
          sources: [
            {
              refType: "lessonPlan",
              refId: input.outline.evidenceIds[0] ?? "lp_001",
              snippet: "Supporting evidence summary",
            },
          ],
          priorityDecision: "lessonPlan",
        },
      },
    },
    null,
    2,
  );
}
