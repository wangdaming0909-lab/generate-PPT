import { ConflictRecord, LessonPlanContext, TeachingSelection } from "../types";

export function buildOutlinesSystemPrompt() {
  return `You generate lesson slide outlines for a classroom-ready PPT.
Priority rule: lesson plan content > UI selections > general knowledge.
Return JSON only. No markdown. No explanation.
Requirements:
1. Build a full teaching deck with substantial student-facing content on each slide.
2. Prefer 10-11 slides when the requested page range allows it. Never collapse a normal lesson into 6-7 thin slides.
3. intro must be question-driven, not a decorative cover.
4. Avoid empty stage-label pages such as only “基础感知 / 合作讨论 / 展示交流 / 课堂评价”.
5. Every slide title must describe actual teaching content, not only a process label.
6. Include enough concept, example, practice, application, and summary pages to match a real classroom PPT.
7. practice/discussion/check pages must show visible tasks, questions, or exercises.
8. summary/evaluation pages must organize review content, not repeat previous bullets.
9. Use visualSpec to distinguish realPhoto vs teaching diagrams/tables.
10. Do not create filler pages or pages whose visible content would be less than 3 meaningful teaching points.
11. If the lesson plan contains explicit stages such as 导/思/议/展/评/检, do not invent extra transition or extension stages.
12. Titles must stay close to the lesson plan wording and classroom tasks, not free-form storytelling.`;
}

export function buildOutlinesUserPrompt(input: {
  selection: TeachingSelection;
  lessonPlanContext: LessonPlanContext;
  conflicts: ConflictRecord[];
}) {
  return JSON.stringify(
    {
      instruction: "Generate SceneOutline[] for a high-information classroom PPT with explicit pedagogy and visual strategy.",
      selection: input.selection,
      lessonPlanContext: input.lessonPlanContext,
      lessonPlanSummary: input.lessonPlanContext.summary,
      teachingObjectives: input.lessonPlanContext.teachingObjectives,
      keyPoints: input.lessonPlanContext.keyPoints,
      difficultPoints: input.lessonPlanContext.difficultPoints,
      teachingFlow: input.lessonPlanContext.teachingFlow,
      teachingStages: input.lessonPlanContext.teachingStages,
      examplesAndExercises: input.lessonPlanContext.examplesAndExercises,
      classroomQuestions: input.lessonPlanContext.classroomQuestions,
      teacherTips: input.lessonPlanContext.teacherTips,
      evidenceChunks: input.lessonPlanContext.evidenceChunks.slice(0, 10),
      conflicts: input.conflicts,
      requirements: {
        pageRange: input.selection.pageRange,
        pageTypeDistribution: input.selection.pageTypeDistribution,
        outlineQualityRules: [
          "prefer 10-11 slides when pageRange allows",
          "if the lesson plan is 6+1, preserve the exact document stage order and stay inside those stages only",
          "if the lesson plan is 6+1, do not add transition, extension, motivation, bridge, or wrap-up pages unless they are explicitly in the document",
          "avoid decorative filler slides and empty process-label slides",
          "intro page must show a real classroom question",
          "do not add pages that are not supported by lesson plan evidence",
          "practice or discussion pages must contain explicit student tasks",
          "evaluation or summary pages must support structured review",
          "include enough pages for key concepts, worked examples, exercises, applications, and summary",
          "titles should read like real lesson pages, not workflow placeholders",
        ],
        outputSchema: {
          outlines: [
            {
              sceneId: "scene_1",
              order: 1,
              title: "问题导入：示例标题",
              sceneType: "cover",
              scenePedagogy: "intro",
              stageKey: "guide",
              stageLabel: "导",
              stageOrder: 1,
              stageSubtype: "guidePrompt",
              sourceStrictness: "lessonPlanOnly",
              teachingGoal: "What students should learn on this slide",
              pageIntent: "Why this page exists in the lesson flow",
              keyPoints: ["Key point 1"],
              mustInclude: ["Visible question or task"],
              suggestedAssets: ["真实情境"],
              recommendedVisual: "realPhoto",
              layoutHint: "introQuestion",
              evidenceIds: ["lp_001"],
              mustShowProblem: true,
              mustShowWorkedSteps: false,
              visualSpec: "realPhoto",
            },
          ],
        },
      },
    },
    null,
    2,
  );
}
