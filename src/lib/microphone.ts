/** getUserMedia may stay pending forever when a permission prompt is ignored. */
export async function openMicrophone(signal: AbortSignal, timeoutMs = 12_000) {
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  try {
    return await Promise.race([
      navigator.mediaDevices.getUserMedia({ audio: true }).then((media) => {
        if (expired || signal.aborted) {
          media.getTracks().forEach((track) => track.stop());
          throw new Error("Microphone request cancelled.");
        }
        return media;
      }),
      new Promise<never>((_, reject) => {
        cancel = () => reject(new Error("Microphone request cancelled."));
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) cancel();
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "The microphone did not respond. Connect a microphone, check browser permissions, and try Record again.",
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    expired = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}
export function microphoneError(error: unknown) {
  const name =
    error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Microphone access was denied. Allow it in your browser and try Record again.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError")
    return "No microphone found. Connect a microphone and try Record again, or upload an audio file.";
  if (name === "NotReadableError" || name === "TrackStartError")
    return "Your microphone is unavailable or in use. Close other recording apps and try Record again.";
  return error instanceof Error
    ? error.message
    : "Could not start recording. Try Record again.";
}
