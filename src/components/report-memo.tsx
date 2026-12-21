"use client";

import { useState } from "react";
import { reportReasons } from "~/lib/report";
import { api } from "~/trpc/react";

export function ReportMemo({ token }: { token: string }) {
  const report = api.memos.report.useMutation();
  const [reason, setReason] = useState<(typeof reportReasons)[number]>();
  return (
    <details className="panel detail-section">
      <summary>Report this memo</summary>
      {report.isSuccess ? (
        <p role="status">Thank you. Your report is recorded for review.</p>
      ) : (
        <fieldset disabled={report.isPending}>
          <legend>What’s wrong?</legend>
          {reportReasons.map((option) => (
            <p key={option}>
              <label>
                <input
                  type="radio"
                  name="reason"
                  checked={reason === option}
                  onChange={() => setReason(option)}
                />{" "}
                {option}
              </label>
            </p>
          ))}
          <p>Support receives the public link and your selected reason.</p>
          <button
            type="button"
            className="btn"
            disabled={!reason}
            onClick={() => reason && report.mutate({ token, reason })}
          >
            {report.isPending ? "Sending…" : "Send report"}
          </button>
          {report.error && <p role="alert">{report.error.message}</p>}
        </fieldset>
      )}
      <p>
        For additional details, email{" "}
        <a href="mailto:nikema@mail.grokbot.com">nikema@mail.grokbot.com</a>.
      </p>
    </details>
  );
}
