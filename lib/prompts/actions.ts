import { LessonPlanContext, SceneContent } from "../types";

export function buildActionsSystemPrompt() {
  return `You generate slide presentation actions. Return JSON only.`;
}

export function buildActionsUserPrompt(input: { sceneContent: SceneContent; lessonPlanContext: LessonPlanContext }) {
  return JSON.stringify(
    {
      instruction: "Generate speech / spotlight / discussion actions for the current slide.",
      scene: input.sceneContent,
      lessonPlanSummary: input.lessonPlanContext.summary,
      outputSchema: {
        sceneId: input.sceneContent.sceneId,
        actions: [
          {
            type: "speech",
            targetElementId: "el_title",
            text: "Guide students to focus on the key point of this slide.",
          },
        ],
      },
    },
    null,
    2,
  );
}
