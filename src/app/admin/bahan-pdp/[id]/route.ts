import { requireAdminView } from "@/lib/session";
import { prisma } from "@/lib/prisma";

export async function GET(_request: Request, ctx: RouteContext<"/admin/bahan-pdp/[id]">) {
  await requireAdminView();
  const { id } = await ctx.params;
  const file = await prisma.pdpMaterial.findUnique({ where: { id }, select: { title: true, content: true } });
  if (!file) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(file.content), { headers: {
    "Content-Type": "application/pdf", "Cache-Control": "private, no-store",
    "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(file.title + ".pdf"),
    "X-Content-Type-Options": "nosniff",
  } });
}
