/**
 * Target boundary for the future AXIOM/Supabase integration.
 * Interfaces only: no production backend is implemented in this prototype.
 * Do not send demo answer keys or the full local store to a remote client.
 */
import type {
  BankFilters,
  Profile,
  PublicQuestion,
  Stage,
  Word,
  WordProgress,
} from "../domain/types";
export interface PageOf<T> {
  items: T[];
  total: number;
  cursor?: string;
}
export interface QuestionReference {
  id: string;
  revisionId: string;
  number?: number;
}
export interface SessionQuestion extends PublicQuestion {
  revisionId: string;
}
export type PracticeMode = "fixed" | "adaptive" | "bank" | "generated";
export interface PracticeStart {
  mode: PracticeMode;
  subject?: number;
  stageId?: string;
  questionIds?: string[];
  filters?: BankFilters;
  count?: number;
}
export interface PracticeSnapshot {
  id: string;
  questions: SessionQuestion[];
  checked: Record<
    string,
    { choice: number; correct: boolean; explanation: string }
  >;
  index: number;
  status: "open" | "complete";
}
export interface GradeResult {
  correct: boolean;
  correctChoice: number;
  explanation: string;
  attemptId: string;
}
export interface MockOverview {
  id: string;
  title: string;
  kind: "full" | "math" | "thinking" | "custom";
  sections: {
    id: string;
    title: string;
    questionCount: number;
    durationSeconds: number;
  }[];
}
export interface ExamSnapshot {
  id: string;
  mockId: string;
  sectionId: string;
  sectionIndex: number;
  sectionCount: number;
  status: "active" | "between" | "results";
  serverNow: string;
  deadline: string | null;
  questions: SessionQuestion[];
  answers: Record<string, number>;
  flags: string[];
  index: number;
}
export interface RawExamResult {
  correct: number;
  total: number;
  answered: number;
  sections: {
    title: string;
    correct: number;
    total: number;
    answered: number;
  }[];
}
export interface ExamReviewItem {
  question: PublicQuestion;
  chosen: number | null;
  correctChoice: number;
  explanation: string;
  correct: boolean;
}
export interface AnalyticsSnapshot {
  uniqueQuestions: number;
  firstAttemptAccuracy: number | null;
  averagePracticeSeconds: number | null;
  topics: {
    subject: number;
    topic: string;
    attempts: number;
    accuracy: number | null;
  }[];
  weeklyActivity: { date: string; attempts: number }[];
  mocks: {
    id: string;
    title: string;
    correct: number;
    total: number;
    finishedAt: string;
  }[];
}
export interface PathSnapshot {
  adaptive: boolean;
  fixedCompletedIds: string[];
  stages: (Omit<Stage, "questions"> & {
    questionCount: number;
    state: "locked" | "ready" | "complete";
  })[];
  recommendation: { subject: number; topic: string; reason: string } | null;
}
export interface VocabularyCard
  extends Omit<Word, "answer" | "definition" | "translation"> {
  progress: WordProgress | null;
}
export interface NuetBackend {
  profile: {
    get(): Promise<Profile>;
    update(patch: Partial<Profile>): Promise<Profile>;
  };
  bank: {
    list(
      filters: BankFilters,
      cursor?: string,
    ): Promise<PageOf<PublicQuestion>>;
    toggleBookmark(questionId: string): Promise<boolean>;
    report(questionId: string, reason: string): Promise<void>;
  };
  path: {
    get(subject: number): Promise<PathSnapshot>;
    setAdaptive(enabled: boolean): Promise<void>;
  };
  practice: {
    start(input: PracticeStart): Promise<PracticeSnapshot>;
    resume(id: string): Promise<PracticeSnapshot>;
    grade(
      sessionId: string,
      questionId: string,
      revisionId: string,
      choice: number,
      idempotencyKey: string,
    ): Promise<GradeResult>;
    finish(
      sessionId: string,
    ): Promise<{ correct: number; total: number; stageCompleted: boolean }>;
  };
  exams: {
    list(): Promise<MockOverview[]>;
    start(mockId: string): Promise<ExamSnapshot>;
    startCustom(
      filters: BankFilters,
      count: number,
      minutes: number,
    ): Promise<ExamSnapshot>;
    resume(id: string): Promise<ExamSnapshot>;
    saveAnswer(
      id: string,
      sectionId: string,
      questionId: string,
      choice: number | null,
    ): Promise<void>;
    flag(
      id: string,
      sectionId: string,
      questionId: string,
      flagged: boolean,
    ): Promise<void>;
    submitSection(
      id: string,
      sectionId: string,
      idempotencyKey: string,
    ): Promise<ExamSnapshot>;
    startNext(id: string): Promise<ExamSnapshot>;
    result(id: string): Promise<RawExamResult>;
    review(id: string): Promise<ExamReviewItem[]>;
  };
  analytics: { get(): Promise<AnalyticsSnapshot> };
  vocabulary: {
    list(): Promise<VocabularyCard[]>;
    start(
      mode: "mixed" | "cards" | "context" | "review",
      minutes: 5 | 10,
    ): Promise<{ id: string; cards: VocabularyCard[] }>;
    reveal(
      sessionId: string,
      wordId: string,
    ): Promise<{ definition: string; translation: string }>;
    rateRecall(
      sessionId: string,
      wordId: string,
      known: boolean,
    ): Promise<WordProgress>;
    checkContext(
      sessionId: string,
      wordId: string,
      choice: number,
    ): Promise<{
      correct: boolean;
      correctWord: string;
      definition: string;
      progress: WordProgress;
    }>;
  };
}
