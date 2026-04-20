import { z } from "zod";

export const pageRangeSchema = z.object({
  min: z.number().int().min(1).default(8),
  max: z.number().int().min(1).default(12),
});

export const pageTypeDistributionSchema = z.object({
  lecture: z.number().int().min(0).default(4),
  example: z.number().int().min(0).default(2),
  practice: z.number().int().min(0).default(2),
  summary: z.number().int().min(0).default(1),
});

export const teachingSelectionSchema = z.object({
  subject: z.string().min(1),
  gradeStage: z.string().min(1),
  textbookVersion: z.string().min(1),
  chapter: z.string().min(1),
  lessonHours: z.string().min(1),
  lessonType: z.string().min(1),
  language: z.string().min(1).default("zh-CN"),
  pageRange: pageRangeSchema,
  pageTypeDistribution: pageTypeDistributionSchema,
});

export const generationConfigSchema = z.object({
  outlinesModel: z.string().default("qwen-plus-2025-07-28"),
  contentModel: z.string().default("qwen-plus-2025-07-28"),
  actionsModel: z.string().default("qwen-plus-2025-07-28"),
  imageProvider: z.string().default("pexels"),
  lessonFlowMode: z.enum(["auto", "generic", "6plus1"]).default("auto"),
  layoutProfile: z.enum(["default", "referencePptLike"]).default("default"),
});

export const providerCredentialsSchema = z.object({
  dashscopeApiKey: z.string().trim().min(1).optional(),
  kimiApiKey: z.string().trim().min(1).optional(),
});

export const generateRequestSchema = z.object({
  selection: teachingSelectionSchema,
  lessonPlanText: z.string().optional(),
  fileId: z.string().optional(),
  generateActions: z.boolean().default(false),
  generateImages: z.boolean().default(false),
  generationConfig: generationConfigSchema,
  providerCredentials: providerCredentialsSchema.optional(),
});

export const lessonPlanEvidenceChunkSchema = z.object({
  id: z.string(),
  heading: z.string(),
  content: z.string(),
  summary: z.string(),
  keywords: z.array(z.string()).default([]),
});

export const stageKeySchema = z.enum(["guide", "think", "discuss", "present", "evaluate", "check"]);

export const stageSubsectionSchema = z.object({
  label: z.string(),
  summary: z.string().default(""),
  items: z.array(z.string()).default([]),
  evidenceIds: z.array(z.string()).default([]),
});

export const stageSectionSchema = z.object({
  stageKey: stageKeySchema,
  stageLabel: z.string(),
  order: z.number().int().positive(),
  summary: z.string().default(""),
  evidenceIds: z.array(z.string()).default([]),
  subsections: z.array(stageSubsectionSchema).default([]),
});

export const lessonPlanContextSchema = z.object({
  sourceType: z.enum(["html", "pdf", "docx", "text"]),
  lessonTitle: z.string().default(""),
  rawText: z.string(),
  normalizedText: z.string(),
  summary: z.string(),
  lessonFlowMode: z.enum(["generic", "6plus1"]).default("generic"),
  subjectHints: z.array(z.string()).default([]),
  teachingObjectives: z.array(z.string()).default([]),
  keyPoints: z.array(z.string()).default([]),
  difficultPoints: z.array(z.string()).default([]),
  teachingFlow: z.array(z.string()).default([]),
  teachingStages: z.array(z.string()).default([]),
  stageSections: z.array(stageSectionSchema).default([]),
  blackboardDesign: z.array(z.string()).default([]),
  examplesAndExercises: z.array(z.string()).default([]),
  classroomQuestions: z.array(z.string()).default([]),
  teacherTips: z.array(z.string()).default([]),
  evidenceChunks: z.array(lessonPlanEvidenceChunkSchema).default([]),
});

export const conflictRecordSchema = z.object({
  field: z.string(),
  lessonPlanValue: z.string(),
  selectionValue: z.string(),
  resolvedValue: z.string(),
  reason: z.string(),
  sourceEvidenceIds: z.array(z.string()).default([]),
});

export const scenePedagogySchema = z.enum(["intro", "objective", "concept", "exampleWorked", "practice", "summary"]);
export const visualSpecSchema = z.enum(["realPhoto", "diagram", "process", "comparisonTable", "boardStyle", "none"]);
export const templateIdSchema = z.enum([
  "introQuestion",
  "objectiveGrid",
  "conceptFocus",
  "exampleWorked",
  "exampleWorkedSteps",
  "practiceTask",
  "summaryReview",
  "guideHeroDoubleVisual",
  "thinkGoalGrid",
  "thinkKnowledgeFocus",
  "thinkTaskBoard",
  "discussQuestionBoard",
  "presentShowcase",
  "evaluateCriteria",
  "checkQuiz",
]);

const questionPromptBlockSchema = z.object({
  kind: z.literal("questionPrompt"),
  context: z.string().default(""),
  question: z.string().default(""),
  task: z.string().default(""),
});

const objectiveListBlockSchema = z.object({
  kind: z.literal("objectiveList"),
  title: z.string().default("学习目标"),
  items: z.array(z.string()).default([]),
  successCriteria: z.array(z.string()).default([]),
});

const conceptGroupBlockSchema = z.object({
  kind: z.literal("conceptGroup"),
  title: z.string().default("核心概念"),
  points: z.array(z.string()).default([]),
  emphasis: z.string().default(""),
});

const processStepsBlockSchema = z.object({
  kind: z.literal("processSteps"),
  title: z.string().default("过程拆解"),
  steps: z.array(z.string()).default([]),
  note: z.string().default(""),
});

const workedExampleBlockSchema = z.object({
  kind: z.literal("workedExample"),
  problem: z.string().default(""),
  steps: z.array(z.string()).default([]),
  answer: z.string().default(""),
  keyReminder: z.string().default(""),
});

const practiceSetBlockSchema = z.object({
  kind: z.literal("practiceSet"),
  title: z.string().default("课堂练习"),
  instructions: z.string().default(""),
  tasks: z.array(z.string()).default([]),
  hint: z.string().default(""),
});

const summaryGridBlockSchema = z.object({
  kind: z.literal("summaryGrid"),
  knowledge: z.array(z.string()).default([]),
  methods: z.array(z.string()).default([]),
  pitfalls: z.array(z.string()).default([]),
});

const visualNoteBlockSchema = z.object({
  kind: z.literal("visualNote"),
  title: z.string().default(""),
  description: z.string().default(""),
  items: z.array(z.string()).default([]),
});

export const contentBlockSchema = z.discriminatedUnion("kind", [
  questionPromptBlockSchema,
  objectiveListBlockSchema,
  conceptGroupBlockSchema,
  processStepsBlockSchema,
  workedExampleBlockSchema,
  practiceSetBlockSchema,
  summaryGridBlockSchema,
  visualNoteBlockSchema,
]);

export const sceneOutlineSchema = z.object({
  sceneId: z.string(),
  order: z.number().int().positive(),
  title: z.string(),
  sceneType: z.enum(["cover", "lecture", "example", "practice", "summary", "transition"]),
  scenePedagogy: scenePedagogySchema,
  stageKey: stageKeySchema.optional(),
  stageLabel: z.string().default(""),
  stageOrder: z.number().int().positive().default(1),
  stageSubtype: z.string().default(""),
  sourceStrictness: z.enum(["lessonPlanOnly", "normal"]).default("normal"),
  teachingGoal: z.string().default(""),
  pageIntent: z.string().default(""),
  keyPoints: z.array(z.string()).default([]),
  mustInclude: z.array(z.string()).default([]),
  suggestedAssets: z.array(z.string()).default([]),
  recommendedVisual: z.string().default(""),
  layoutHint: z.string().default(""),
  evidenceIds: z.array(z.string()).default([]),
  mustShowProblem: z.boolean().default(false),
  mustShowWorkedSteps: z.boolean().default(false),
  visualSpec: visualSpecSchema.default("none"),
});

export const sceneElementSchema = z.object({
  id: z.string(),
  type: z.enum(["text", "image", "table", "chart", "latex", "shape", "background"]),
  role: z.string(),
  content: z.string().default(""),
  x: z.number().min(0).max(1).default(0.1),
  y: z.number().min(0).max(1).default(0.1),
  w: z.number().min(0).max(1).default(0.8),
  h: z.number().min(0).max(1).default(0.2),
  style: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  data: z.record(z.string(), z.any()).default({}),
});

export const sceneDataSchema = z.object({
  templateId: templateIdSchema.default("conceptFocus"),
  layoutMode: z.enum(["fixedTemplate", "freeform"]).default("fixedTemplate"),
  layoutProfile: z.enum(["default", "referencePptLike"]).default("default"),
  stageKey: stageKeySchema.optional(),
  stageSubtype: z.string().optional(),
  layoutWarnings: z.array(z.string()).default([]),
});

export const traceSourceSchema = z.object({
  refType: z.enum(["lessonPlan", "selection"]),
  refId: z.string(),
  snippet: z.string(),
});

export const sceneContentSchema = z.object({
  sceneId: z.string(),
  order: z.number().int().positive(),
  title: z.string(),
  sceneType: sceneOutlineSchema.shape.sceneType,
  scenePedagogy: scenePedagogySchema,
  narration: z.array(z.string()).default([]),
  visualSpec: visualSpecSchema.default("none"),
  contentBlocks: z.array(contentBlockSchema).default([]),
  elements: z.array(sceneElementSchema).default([]),
  evidenceIds: z.array(z.string()).default([]),
  data: sceneDataSchema.default({
    templateId: "conceptFocus",
    layoutMode: "fixedTemplate",
    layoutWarnings: [],
  }),
  trace: z.object({
    sources: z.array(traceSourceSchema).default([]),
    priorityDecision: z.enum(["lessonPlan", "selection", "fallback"]),
  }),
});

export const actionItemSchema = z.object({
  type: z.enum(["speech", "spotlight", "discussion"]),
  targetElementId: z.string().optional(),
  text: z.string(),
});

export const sceneActionSchema = z.object({
  sceneId: z.string(),
  actions: z.array(actionItemSchema).default([]),
});

export const sceneSchema = z.object({
  sceneId: z.string(),
  order: z.number().int().positive(),
  title: z.string(),
  sceneType: sceneOutlineSchema.shape.sceneType,
  scenePedagogy: scenePedagogySchema,
  elements: z.array(sceneElementSchema),
  narration: z.array(z.string()),
  visualSpec: visualSpecSchema.default("none"),
  contentBlocks: z.array(contentBlockSchema).default([]),
  actions: z.array(actionItemSchema).default([]),
  data: sceneDataSchema.default({
    templateId: "conceptFocus",
    layoutMode: "fixedTemplate",
    layoutWarnings: [],
  }),
  trace: sceneContentSchema.shape.trace,
});

export const generationLogEntrySchema = z.object({
  timestamp: z.string(),
  stage: z.string(),
  level: z.enum(["info", "warn", "error"]),
  message: z.string(),
  meta: z.record(z.string(), z.any()).optional(),
});

export const sceneDocumentSchema = z.object({
  taskId: z.string(),
  selection: teachingSelectionSchema,
  lessonPlanContext: lessonPlanContextSchema,
  conflicts: z.array(conflictRecordSchema),
  scenes: z.array(sceneSchema),
});

export const generateResponseSchema = z.object({
  taskId: z.string(),
  sceneDocument: sceneDocumentSchema,
  conflicts: z.array(conflictRecordSchema),
  logs: z.array(generationLogEntrySchema),
  modelWarnings: z.array(z.string()).optional(),
  artifactUrls: z.object({
    scene: z.string(),
    outlines: z.string(),
    pptx: z.string(),
    logs: z.string(),
    lessonPlan: z.string(),
    qualityReport: z.string().optional(),
    assetsDir: z.string().optional(),
  }),
});

export const uploadLessonPlanResponseSchema = z.object({
  fileId: z.string(),
  fileName: z.string(),
  extractedText: z.string(),
  summary: z.string(),
  paragraphCount: z.number().int().min(0),
});

export type TeachingSelection = z.infer<typeof teachingSelectionSchema>;
export type GenerateRequest = z.infer<typeof generateRequestSchema>;
export type LessonPlanContext = z.infer<typeof lessonPlanContextSchema>;
export type ConflictRecord = z.infer<typeof conflictRecordSchema>;
export type StageKey = z.infer<typeof stageKeySchema>;
export type ScenePedagogy = z.infer<typeof scenePedagogySchema>;
export type VisualSpec = z.infer<typeof visualSpecSchema>;
export type TemplateId = z.infer<typeof templateIdSchema>;
export type SceneContentBlock = z.infer<typeof contentBlockSchema>;
export type SceneOutline = z.infer<typeof sceneOutlineSchema>;
export type SceneElement = z.infer<typeof sceneElementSchema>;
export type SceneContent = z.infer<typeof sceneContentSchema>;
export type SceneAction = z.infer<typeof sceneActionSchema>;
export type Scene = z.infer<typeof sceneSchema>;
export type SceneDocument = z.infer<typeof sceneDocumentSchema>;
export type GenerationConfig = z.infer<typeof generationConfigSchema>;
export type ProviderCredentials = z.infer<typeof providerCredentialsSchema>;
export type GenerationLogEntry = z.infer<typeof generationLogEntrySchema>;
export type GenerateResponse = z.infer<typeof generateResponseSchema>;
export type UploadLessonPlanResponse = z.infer<typeof uploadLessonPlanResponseSchema>;
