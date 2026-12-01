import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  getMemo: vi.fn(),
  presign: vi.fn(),
}));
vi.mock("~/server/route-auth", () => ({ routeUser: mocks.user }));
vi.mock("~/server/services/memos", () => ({ getMemo: mocks.getMemo }));
vi.mock("~/server/services/storage", () => ({ signPlayback: mocks.presign }));
import { GET } from "../src/app/api/audio/[id]/route";
const id = "ac8e387f-fb89-4a4e-94e0-12c53658c953";
const context = { params: Promise.resolve({ id }) };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "alice", verified: true });
  mocks.getMemo.mockResolvedValue({
    audio_key: "private/key",
    audio_bytes: 10,
    audio_content_type: "audio/webm",
  });
  mocks.presign.mockResolvedValue({ url: "https://storage.test/audio" });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementation(() => Promise.resolve(new Response("0123456789"))),
  );
});
describe("same-origin audio playback", () => {
  it("requires an authenticated owner before contacting storage", async () => {
    mocks.user.mockResolvedValue(null);
    expect(
      (await GET(new Request("http://localhost/api/audio/" + id), context))
        .status,
    ).toBe(401);
    expect(mocks.getMemo).not.toHaveBeenCalled();
    expect(mocks.presign).not.toHaveBeenCalled();
  });
  it("does not reveal another owner's audio", async () => {
    mocks.getMemo.mockRejectedValue({ code: "NOT_FOUND" });
    expect(
      (await GET(new Request("http://localhost/api/audio/" + id), context))
        .status,
    ).toBe(404);
    expect(mocks.getMemo).toHaveBeenCalledWith(id, "alice");
    expect(mocks.presign).not.toHaveBeenCalled();
  });
  it("serves byte ranges for browser seeking without redirecting to storage", async () => {
    const response = await GET(
      new Request("http://localhost/api/audio/" + id, {
        headers: { range: "bytes=2-5" },
      }),
      context,
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.has("location")).toBe(false);
    expect(await response.text()).toBe("2345");
  });
  it("rejects unsatisfiable ranges before fetching audio", async () => {
    expect(
      (
        await GET(
          new Request("http://localhost/api/audio/" + id, {
            headers: { range: "bytes=99-" },
          }),
          context,
        )
      ).status,
    ).toBe(416);
    expect(mocks.presign).not.toHaveBeenCalled();
  });
  it("returns a safe error if upstream audio fails", async () => {
    mocks.presign.mockRejectedValue(new Error("secret signed storage URL"));
    const response = await GET(
      new Request("http://localhost/api/audio/" + id),
      context,
    );
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("secret");
  });
});
