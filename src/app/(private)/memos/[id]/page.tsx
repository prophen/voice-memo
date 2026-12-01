import { notFound } from "next/navigation";
import { z } from "zod";
import { MemoDetail } from "~/components/memo-detail";
export const metadata = { title: "Memo" };
export default async function MemoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  return <MemoDetail id={id} />;
}
