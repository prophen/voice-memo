"use client";
/* eslint-disable @next/next/no-img-element -- Private sheets use session cookies and local object URLs. */
import { useState } from "react";

const root = "/api/story/avatars/";
const accept = "image/jpeg,image/png,image/webp";

type Draft = { sheet: Blob; photo?: File; label: string };
export function AvatarLibrary({
  unlimitedImages,
  avatars,
  disabled,
  refresh,
}: {
  unlimitedImages: boolean;
  avatars: { id: string; label: string }[];
  disabled: boolean;
  refresh: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState("photo");
  const [description, setDescription] = useState("");
  const generate = mode !== "sheet";
  const prompt = mode === "prompt";
  const promptField = (
    <label>
      Describe your character
      <textarea
        name="description"
        required
        maxLength={1000}
        rows={4}
        placeholder="A woman in her forties with close-cropped curls, silver hoops, a burgundy sweater and dark jeans."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
    </label>
  );
  const [draft, setDraft] = useState<Draft>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function run(message: string, action: () => Promise<void>) {
    setError("");
    setNotice("");
    setPending(message);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setPending("");
    }
  }
  async function send(
    action: "describe" | "generate" | "save" | "remove",
    file?: Blob,
    label = "",
    id: string = crypto.randomUUID(),
  ) {
    const res = await fetch(root + action + "/" + id, {
      method: "POST",
      body: file,
      headers: {
        "x-voice-memo": "1",
        ...(file
          ? {
              "content-type": file.type,
              "x-label": encodeURIComponent(label),
              "x-permission": "yes",
            }
          : {}),
      },
    });
    if (res.status === 429)
      throw Error(
        unlimitedImages
          ? "This request was already processed."
          : "Image limit reached or request already processed. Daily limits reset at midnight UTC.",
      );
    if (res.status === 409)
      throw Error("Your library is full. Remove an avatar to save another.");
    if (!res.ok)
      throw Error(
        action === "describe"
          ? "Could not create a sheet. Review your description and try again."
          : action === "generate"
            ? "Could not create a sheet. Check the photo and try again."
            : "Could not update My Avatars. Please try again.",
      );
    return res;
  }
  async function describe(label: string) {
    const text = description.trim();
    if (!text || !label) throw Error("Enter an avatar name and description.");
    const res = await send(
      "describe",
      new Blob([text], { type: "text/plain" }),
    );
    setDraft({ sheet: await res.blob(), label });
  }
  async function create(photo: File, label: string) {
    const res = await send("generate", photo);
    setDraft({ sheet: await res.blob(), photo, label });
  }
  return (
    <details className="avatar-library">
      <summary>
        My Avatars{avatars.length ? " (" + avatars.length + ")" : ""}
      </summary>
      <p className="note">
        Private cartoon character sheets for all your videos. Choose Cartoon
        under Illustrated memories, then add a saved avatar under People and
        character sheets.
      </p>
      {(pending || notice) && <p role="status">{pending || notice}</p>}
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={disabled || !!pending}>
        {draft ? (
          <div className="avatar-review">
            <h3>Review {draft.label}</h3>
            <img
              ref={(node) => {
                if (!node) return;
                const url = URL.createObjectURL(draft.sheet);
                node.src = url;
                return () => URL.revokeObjectURL(url);
              }}
              alt={"Draft character sheet for " + draft.label}
            />
            <p>
              Check the face, hair and outfit across views. This draft will be
              lost if you leave before saving.
            </p>
            <button
              type="button"
              className="btn primary"
              onClick={() =>
                void run("Saving avatar…", async () => {
                  await send("save", draft.sheet, draft.label);
                  setDraft(undefined);
                  setDescription("");
                  setNotice("Avatar saved. Choose it in a cartoon video.");
                  await refresh();
                })
              }
            >
              Approve and save
            </button>{" "}
            {prompt && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run("Creating another sheet…", () =>
                    describe(draft.label),
                  );
                }}
              >
                {promptField}
                <p className="note">
                  Edit the description and generate again to replace this draft.
                  Approve and save keeps the image shown above.
                </p>
                <button className="btn">
                  Regenerate from description · 1 image
                </button>
              </form>
            )}
            {draft.photo && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const photo = draft.photo;
                  if (photo)
                    void run("Creating another sheet…", () =>
                      create(photo, draft.label),
                    );
                }}
              >
                Regenerate from photo · 1 image
              </button>
            )}{" "}
            <button
              type="button"
              className="btn"
              onClick={() => {
                setDraft(undefined);
                setDescription("");
                setError("");
              }}
            >
              Discard draft
            </button>
          </div>
        ) : avatars.length >= 20 ? (
          <p>Your library holds up to 20 avatars.</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const file = form.get("file"),
                rawLabel = form.get("label"),
                label = typeof rawLabel === "string" ? rawLabel.trim() : "";
              if (prompt) {
                void run("Creating your cartoon sheet…", () => describe(label));
                return;
              }
              if (
                !label ||
                !(file instanceof File) ||
                !file.size ||
                file.size > 8388608 ||
                !accept.split(",").includes(file.type)
              ) {
                setError(
                  "Enter a name and choose a JPEG, PNG or WebP up to 8 MB.",
                );
                return;
              }
              setError("");
              setNotice("");
              if (generate)
                void run("Creating your cartoon sheet…", () =>
                  create(file, label),
                );
              else setDraft({ label, sheet: file });
            }}
          >
            <h3>Create avatar</h3>
            <label>
              Start with{" "}
              <select
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  setError("");
                }}
              >
                <option value="photo">Photo → cartoon character sheet</option>
                <option value="prompt">Text description</option>
                <option value="sheet">Existing character sheet</option>
              </select>
            </label>
            <label>
              Avatar name <input name="label" required maxLength={80} />
            </label>
            {prompt ? (
              promptField
            ) : (
              <label>
                {generate ? "Clear photo of one person" : "Character sheet"}{" "}
                <input
                  key={mode}
                  type="file"
                  name="file"
                  accept={accept}
                  required
                />
              </label>
            )}
            <p className="note">
              {prompt
                ? "Include the features, colors and clothing you want to keep across scenes. "
                : "JPEG, PNG or WebP up to 8 MB. "}
              {generate
                ? (unlimitedImages
                    ? "OpenAI charges apply."
                    : "Each generation uses one of your 30 daily images.") +
                  (prompt
                    ? " Thoughtjar saves only the approved sheet and name."
                    : " Your source photo is temporary. Only approved sheets enter the library.")
                : "Review your sheet here without an AI request."}
            </p>
            <label>
              <input key={mode} type="checkbox" required />{" "}
              {prompt ? (
                "Send my description to OpenAI to create a cartoon sheet"
              ) : (
                <>
                  I have permission to use this image
                  {generate
                    ? " and send the photo to OpenAI to create a cartoon sheet"
                    : ""}
                </>
              )}
              . When I illustrate assigned scenes, the sheet goes to OpenAI.
            </label>
            <button className="btn primary">
              {generate ? "Generate cartoon sheet" : "Review sheet"}
            </button>
          </form>
        )}
        {avatars.map((a) => (
          <div className="avatar-entry" key={a.id}>
            <img
              loading="lazy"
              src={root + "sheet/" + a.id}
              alt={a.label + " character sheet"}
            />
            <strong>{a.label}</strong>
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (
                  confirm(
                    "Delete " +
                      a.label +
                      " from My Avatars? Copies already added to videos remain private in those videos.",
                  )
                )
                  void run("Deleting avatar…", async () => {
                    await send("remove", undefined, "", a.id);
                    await refresh();
                  });
              }}
            >
              Delete from library
            </button>
          </div>
        ))}
      </fieldset>
    </details>
  );
}
