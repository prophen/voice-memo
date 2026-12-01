import "server-only";
// Emit only bounded, allowlisted diagnostics. Provider messages/bodies can carry
// credentials, URLs or private transcript text and must never reach logs.
export function logFailure(operation: string, error: unknown, memoId?: string) {
  const status =
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
      ? error.status
      : undefined;
  const known = [
    "APIError",
    "APIConnectionError",
    "APIConnectionTimeoutError",
    "AuthenticationError",
    "RateLimitError",
    "HarakumoError",
    "ZodError",
    "TimeoutError",
    "AbortError",
  ];
  const category =
    error instanceof Error && known.includes(error.name)
      ? error.name
      : "OperationError";
  console.error("[memo failure]", { operation, memoId, category, status });
}
