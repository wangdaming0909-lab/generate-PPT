import { ConflictRecord, LessonPlanContext, TeachingSelection } from "../types";

type CandidateField = keyof Pick<TeachingSelection, "subject" | "chapter" | "gradeStage" | "textbookVersion">;

const fieldMatchers: Record<CandidateField, RegExp[]> = {
  subject: [/语文|数学|英语|物理|化学|历史|地理|生物|道德与法治/g],
  chapter: [],
  gradeStage: [/小学|初中|高中|一年级|二年级|三年级|四年级|五年级|六年级|七年级|八年级|九年级/g],
  textbookVersion: [/人教版|北师大版|苏教版|沪教版|外研版/g],
};

function detectFromLessonPlan(field: CandidateField, lessonPlanContext: LessonPlanContext) {
  if (field === "chapter") {
    const firstLine = lessonPlanContext.normalizedText.split("\n")[0] ?? "";
    const match = firstLine.match(/课题[:：]\s*(.+)$/) ?? firstLine.match(/^(.+)$/);
    return match?.[1]?.trim();
  }

  for (const pattern of fieldMatchers[field]) {
    const match = lessonPlanContext.normalizedText.match(pattern);
    if (match?.[0]) {
      return match[0];
    }
  }

  return undefined;
}

export function detectConflicts(selection: TeachingSelection, lessonPlanContext: LessonPlanContext): ConflictRecord[] {
  const fields: CandidateField[] = ["subject", "gradeStage", "textbookVersion", "chapter"];
  const conflicts: ConflictRecord[] = [];

  for (const field of fields) {
    const lessonPlanValue = detectFromLessonPlan(field, lessonPlanContext);
    const selectionValue = selection[field];

    if (lessonPlanValue && selectionValue && lessonPlanValue !== selectionValue) {
      conflicts.push({
        field,
        lessonPlanValue,
        selectionValue,
        resolvedValue: lessonPlanValue,
        reason: "教案内容与界面选择冲突，按教案优先级规则采用教案值。",
        sourceEvidenceIds: lessonPlanContext.evidenceChunks.slice(0, 2).map((chunk) => chunk.id),
      });
    }
  }

  return conflicts;
}

export function applyPriorityPolicy(selection: TeachingSelection, conflicts: ConflictRecord[]): TeachingSelection {
  const nextSelection = { ...selection };

  for (const conflict of conflicts) {
    if (conflict.field in nextSelection) {
      (nextSelection as Record<string, unknown>)[conflict.field] = conflict.resolvedValue;
    }
  }

  return nextSelection;
}
