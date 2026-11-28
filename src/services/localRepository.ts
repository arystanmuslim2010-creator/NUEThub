import type { DemoState } from "../domain/types";
export const STORAGE_KEY = "nuet-enpf-v1";
export const initial: DemoState = {
  adaptive: false,
  subject: 0,
  attempts: [],
  bookmarks: [],
  done: [],
  words: {},
  custom: [],
  customStages: [],
  customMocks: [],
  customWords: [],
  archived: [],
  pendingPractice: null,
  reports: [],
  mocks: [],
  exam: null,
  profile: {
    name: "Demo Student",
    date: "",
    goal: 20,
    target: 180,
    dark: false,
  },
  daily: [],
};
/** Local demo persistence. This is NOT a production authorization or grading boundary. */
export interface DemoRepository {
  load(): DemoState;
  persist(state: DemoState): void;
}
export const localRepository: DemoRepository = {
  load() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return {
        ...structuredClone(initial),
        ...stored,
        profile: { ...initial.profile, ...stored.profile },
      };
    } catch {
      return structuredClone(initial);
    }
  },
  persist(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage unavailable */
    }
  },
};
