import { rpc } from "./rpc";
import { contentFields } from "./content";

export type StudentPlan = "free" | "premium";
export type SupportQuery = { purpose: string; search: string; plan_filter?: StudentPlan };
export type StudentSummary = { total: number; premium: number };

export async function getStudentSummary(signal?: AbortSignal): Promise<StudentSummary> {
  const { total, premium } = contentFields(await rpc("admin_student_summary", {}, signal));
  if (typeof total !== "number" || typeof premium !== "number") throw new Error("Invalid student summary.");
  return { total, premium };
}

type StudentRow = { id: string; name: string; email: string | null; plan: StudentPlan; status: "active" | "suspended" };

export type StudentDetail = StudentRow & {
  joinedAt: string;
  examDate: string | null;
  dailyGoal: number;
  rawGoalCorrect: number | null;
  rawGoalTotal: number | null;
  manualGrants: { id: string; validUntil: string }[];
  progress: { questions: number; checked: number; stages: number; mocks: number; words: number; mastered: number; lastActivity: string | null };
};

export async function listStudents(query: SupportQuery, cursor?: string) {
  return await rpc("admin_students", { ...query, after_id: cursor }) as unknown as { items: StudentRow[]; nextCursor: string | null };
}

export async function getStudent(id: string, purpose: string) {
  return await rpc("admin_get_student", { target_account_id: id, purpose }) as unknown as StudentDetail;
}
