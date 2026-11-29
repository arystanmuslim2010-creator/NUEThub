import { rpc } from "./rpc";

export type StudentPlan = "free" | "premium";
export type SupportQuery = { purpose: string; search: string; plan_filter?: StudentPlan };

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
