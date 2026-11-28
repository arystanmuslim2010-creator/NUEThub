import { useSyncExternalStore, type ReactNode } from "react";
import type {
  AdminTab,
  BankFilters,
  DemoState,
  Page,
  PracticeSession,
  VocabularySession,
} from "../domain/types";
import { localRepository } from "../services/localRepository";
const db = localRepository.load();
export const store: { db: DemoState } = { db };
interface ViewState {
  view: Page;
  admin: boolean;
  adminTab: AdminTab;
  bank: BankFilters;
  pathSubject: number;
  mockFilter: string;
  practice: PracticeSession | null;
  vsession: VocabularySession | null;
  adminSearch: string;
  reviewFilter: string;
  modal: ReactNode;
  modalKey: number;
  toastMessage: string;
}
export const ui: ViewState = {
  view:
    db.exam?.status === "active" || db.exam?.status === "between"
      ? "exam"
      : "dashboard",
  admin: false,
  adminTab: "overview",
  bank: {
    subject: "all",
    topic: "all",
    difficulty: "all",
    status: "all",
    search: "",
  },
  pathSubject: db.subject ?? 0,
  mockFilter: "all",
  practice: null,
  vsession: null,
  adminSearch: "",
  reviewFilter: "all",
  modal: null,
  modalKey: 0,
  toastMessage: "",
};
let revision = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const render = () => {
  revision++;
  listeners.forEach((listener) => listener());
};
export function useWorkspace() {
  useSyncExternalStore(
    subscribe,
    () => revision,
    () => revision,
  );
  return { store, ui };
}
export const save = () => localRepository.persist(store.db);
export function showModal(content: ReactNode) {
  ui.modal = content;
  ui.modalKey++;
  render();
}
export function closeModal() {
  ui.modal = null;
  render();
}
let toastTimeout: ReturnType<typeof setTimeout> | undefined;
export function toast(message: string) {
  ui.toastMessage = message;
  render();
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    ui.toastMessage = "";
    render();
  }, 2600);
}
