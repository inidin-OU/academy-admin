"use client";

/** Review an exact MCP call using a browser session before issuing a short-lived single-use grant. */
import { useState } from "react";
import { Alert, button, field, heading } from "@/components/shell";
import { ConfirmAgain } from "@/components/confirm-again";
import { api, ApiError } from "@/lib/api";
import { errorText, t } from "@/lib/i18n";

interface Review {
  tokenId: string;
  tool: string;
  arguments: Record<string, unknown>;
}

/** JSON is displayed after parsing so the person sees exactly what the browser will submit. */
function readReview(text: string): Review | null {
  try {
    const value = JSON.parse(text);
    if (
      !value ||
      typeof value.tool !== "string" ||
      typeof value.tokenId !== "string" ||
      !value.arguments ||
      typeof value.arguments !== "object" ||
      Array.isArray(value.arguments) ||
      Object.keys(value).length !== 3
    )
      return null;
    return { tokenId: value.tokenId, tool: value.tool, arguments: value.arguments };
  } catch {
    return null;
  }
}

/** Show the person the named token and complete action before they authorize it for their assistant. */
export function McpApproval({ tokens }: { tokens: { id: string; name: string }[] }) {
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const review = readReview(text);
  const token = tokens.find((entry) => entry.id === review?.tokenId);
  async function approve() {
    if (!review || !token || busy) return;
    setBusy(true);
    setProblem("");
    try {
      await api("/mcp/approve", review);
      setText("");
      setMessage(t("mcp.reviewDone"));
    } catch (err) {
      setProblem(errorText(err instanceof ApiError ? err.code : "error"));
    } finally {
      setBusy(false);
    }
  }
  if (!tokens.length) return null;
  return (
    <section className="space-y-2">
      <h2 className={heading}>{t("mcp.reviewTitle")}</h2>
      <label className="grid gap-1">
        {t("mcp.reviewPaste")}
        <textarea
          className={field}
          rows={3}
          disabled={busy}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setMessage("");
            setProblem("");
          }}
        />
      </label>
      {text && (!review || !token) && <Alert text={t("mcp.reviewInvalid")} />}
      {review && token && (
        <>
          <p>
            {token.name} · <code>{review.tool}</code>
          </p>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words">
            {JSON.stringify(review.arguments, null, 2)}
          </pre>
          <ConfirmAgain hint={t("mcp.reviewExpiry")} />
          <button type="button" className={button} disabled={busy} onClick={() => void approve()}>
            {t("mcp.reviewAction")}
          </button>
        </>
      )}
      <Alert text={problem} />
      {message && <p role="status">{message}</p>}
    </section>
  );
}
