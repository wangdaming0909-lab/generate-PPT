import { ConflictRecord, LessonPlanContext, Scene, SceneAction, SceneContent, SceneDocument, TeachingSelection } from "../types";

export function composeSceneDocument(params: {
  taskId: string;
  selection: TeachingSelection;
  lessonPlanContext: LessonPlanContext;
  conflicts: ConflictRecord[];
  sceneContents: SceneContent[];
  sceneActions: SceneAction[];
}) {
  const actionMap = new Map(params.sceneActions.map((item) => [item.sceneId, item.actions]));
  const scenes: Scene[] = params.sceneContents.map((content) => ({
    sceneId: content.sceneId,
    order: content.order,
    title: content.title,
    sceneType: content.sceneType,
    scenePedagogy: content.scenePedagogy,
    elements: content.elements,
    narration: content.narration,
    visualSpec: content.visualSpec,
    contentBlocks: content.contentBlocks,
    actions: actionMap.get(content.sceneId) ?? [],
    data: content.data,
    trace: content.trace,
  }));

  const document: SceneDocument = {
    taskId: params.taskId,
    selection: params.selection,
    lessonPlanContext: params.lessonPlanContext,
    conflicts: params.conflicts,
    scenes,
  };

  return document;
}
