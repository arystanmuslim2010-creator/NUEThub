import { useEffect, useRef, type ReactNode } from "react";

export function WorkspaceDialog({ title, children, onClose, busy }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog ref={dialog} className="modal" aria-label={title} style={{ color: "inherit" }}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
