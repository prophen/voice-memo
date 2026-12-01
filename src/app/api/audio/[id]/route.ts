import { serveAudio } from "~/server/http/audio";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return serveAudio(request, (await params).id);
}
