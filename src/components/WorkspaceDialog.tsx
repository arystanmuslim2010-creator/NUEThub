import { useEffect, useRef, type ReactNode } from "react";

export function WorkspaceDialog({ title, children, onClose, busy, className }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog ref={dialog} className={className ? "modal " + className : "modal"} aria-label={title} style={{ color: "inherit" }}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
