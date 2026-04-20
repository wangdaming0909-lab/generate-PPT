import { generateStructuredText } from "../ai/client";
import { parseAndRepairJson } from "../json/repair";
import { TaskLogger } from "../logger";
import { buildActionsSystemPrompt, buildActionsUserPrompt } from "../prompts/actions";
import { GenerationConfig, LessonPlanContext, ProviderCredentials, SceneAction, SceneContent, sceneActionSchema } from "../types";

export async function generateSceneActions(params: {
  sceneContent: SceneContent;
  lessonPlanContext: LessonPlanContext;
  generationConfig: GenerationConfig;
  providerCredentials?: ProviderCredentials;
  logger: TaskLogger;
}) {
  const raw = await generateStructuredText({
    stage: "actions",
    model: params.generationConfig.actionsModel,
    systemPrompt: buildActionsSystemPrompt(),
    userPrompt: buildActionsUserPrompt({
      sceneContent: params.sceneContent,
      lessonPlanContext: params.lessonPlanContext,
    }),
    providerCredentials: params.providerCredentials,
    logger: params.logger,
  });

  const parsed = parseAndRepairJson(raw, sceneActionSchema, "actions");
  const actions: SceneAction = {
    sceneId: params.sceneContent.sceneId,
    actions: parsed.actions ?? [],
  };

  params.logger.info("actions", "页面动作生成完成", { sceneId: actions.sceneId });
  return actions;
}
