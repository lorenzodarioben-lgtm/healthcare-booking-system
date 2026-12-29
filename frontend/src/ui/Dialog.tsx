import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The browser's own modal: it holds the focus, closes on Escape and gives focus back. */
export function Dialog({
  title,
  onClose,
  children,
  kind = "ask",
}: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  kind?: string;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    const from = document.activeElement as HTMLElement | null;
    if (!node.open) node.showModal();
    return () => {
      if (node.open) node.close();
      if (from?.isConnected) from.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={box}
      class={`dialog dialog--${kind}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => event.target === box.current && onClose()}
    >
      <div class="dialog__paper">{children}</div>
    </dialog>
  );
}
