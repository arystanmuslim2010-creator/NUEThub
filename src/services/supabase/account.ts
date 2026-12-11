import type { Json } from "./database";
import { normalizeApiError } from "./apiError";

export type AccountRole = "student" | "editor" | "admin" | "owner";
export type Feature = "bank" | "fixed_path" | "adaptive_path" | "mock" | "custom_mock" | "vocab" | "analytics";
export interface AccessInfo {
  plan: "free" | "premium";
  planVersionId: string;
  paidThrough: string | null;
  cancellationScheduled: boolean;
  features: { code: Feature; enabled: boolean; limit: number | null; used: number | null; resetAt: string | null }[];
}

export interface WorkspaceAccount {
  id: string;
  roles: AccountRole[];
  profile: {
    display_name: string;
    exam_date: string | null;
    daily_goal: number;
    raw_goal_correct: number | null;
    raw_goal_total: number | null;
    dark_theme: boolean;
    timezone?: string;
    revision: number;
  };
  access: AccessInfo;
}

function fields(value: Json | undefined) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function isRole(value: Json): value is AccountRole {
  return value === "student" || value === "editor" || value === "admin" || value === "owner";
}

const features: readonly string[] = ["bank", "fixed_path", "adaptive_path", "mock", "custom_mock", "vocab", "analytics"];

export function readAccess(value: Json | undefined): AccessInfo {
  const access = fields(value);
  if ((access.plan !== "free" && access.plan !== "premium") ||
    typeof access.planVersionId !== "string" || typeof access.cancellationScheduled !== "boolean" ||
    (access.paidThrough !== null && typeof access.paidThrough !== "string") || !Array.isArray(access.features)) {
    throw new Error("Your access could not be loaded. Try again.");
  }
  const rules = access.features.map((value) => {
    const rule = fields(value);
    if (typeof rule.code !== "string" || !features.includes(rule.code) || typeof rule.enabled !== "boolean" ||
      (rule.limit !== null && typeof rule.limit !== "number") || (rule.used !== null && typeof rule.used !== "number") ||
      (rule.resetAt !== null && typeof rule.resetAt !== "string")) {
      throw new Error("Your access could not be loaded. Try again.");
    }
    return {
      code: rule.code as Feature, enabled: rule.enabled,
      limit: typeof rule.limit === "number" ? rule.limit : null,
      used: typeof rule.used === "number" ? rule.used : null,
      resetAt: typeof rule.resetAt === "string" ? rule.resetAt : null,
    };
  });
  return {
    plan: access.plan, planVersionId: access.planVersionId,
    paidThrough: typeof access.paidThrough === "string" ? access.paidThrough : null,
    cancellationScheduled: access.cancellationScheduled, features: rules,
  };
}

export function readData(envelope: Json) {
  const response = fields(envelope);
  if (response.ok !== true) {
    const error = fields(response.error);
    throw normalizeApiError(error.code, fields(error.details));
  }
  return response.data;
}

export function readAccount(envelope: Json, expectedActor: string): WorkspaceAccount {
  const account = fields(readData(envelope));
  const profile = fields(account.profile);
  const { display_name, exam_date, daily_goal, raw_goal_correct, raw_goal_total, dark_theme, revision } = profile;
  if (account.id !== expectedActor || account.status !== "active" ||
    !Array.isArray(account.roles) || !account.roles.every(isRole) ||
    typeof display_name !== "string" || (exam_date !== null && typeof exam_date !== "string") ||
    typeof daily_goal !== "number" || (raw_goal_correct !== null && typeof raw_goal_correct !== "number") ||
    (raw_goal_total !== null && typeof raw_goal_total !== "number") ||
    typeof dark_theme !== "boolean" || typeof revision !== "number") {
    throw new Error("Your account could not be loaded. Try again.");
  }
  return {
    id: expectedActor, roles: account.roles,
    access: readAccess(account.access),
    profile: {
      display_name, daily_goal, dark_theme, revision,
      timezone: typeof profile.timezone === "string" ? profile.timezone : undefined,
      exam_date: typeof exam_date === "string" ? exam_date : null,
      raw_goal_correct: typeof raw_goal_correct === "number" ? raw_goal_correct : null,
      raw_goal_total: typeof raw_goal_total === "number" ? raw_goal_total : null,
    },
  };
}
