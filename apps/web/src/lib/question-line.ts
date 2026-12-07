/**
 * The questions a page asks in pop-ups, one at a time (`useConfirm`). Asking a new question cancels the
 * one still open; an answer counts only for the question it belongs to. So a dialog that closes after
 * its answer cannot answer, and so cancel, the question its handler asked right after it.
 */
export function questionLine<T>() {
  let open: { id: number; resolve: (answer: T | null) => void } | null = null;
  let last = 0;
  return {
    /** Opens a question; `show` gets its id (to render the dialog). Resolves with the answer, or null. */
    ask(show: (id: number) => void): Promise<T | null> {
      open?.resolve(null);
      const id = ++last;
      return new Promise<T | null>((resolve) => {
        open = { id, resolve };
        show(id);
      });
    },
    /** Answers question `id` if it is the one open; false for an old or already answered one. */
    settle(id: number, answer: T | null): boolean {
      if (!open || open.id !== id) return false;
      const { resolve } = open;
      open = null;
      resolve(answer);
      return true;
    },
  };
}
