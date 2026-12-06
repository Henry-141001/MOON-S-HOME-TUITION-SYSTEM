"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { fail, ok, handleError } from "@/lib/action";
import { adminActor, logActivity } from "@/lib/activity";
import type { ActionState } from "@/lib/action-state";

const KIND_LABEL = { RPH: "RPH", NOTA: "Nota pembelajaran" } as const;

export async function createSection(_prev: ActionState, data: FormData) {
  const admin = await requireAdmin();
  const subjectId = String(data.get("subjectId") ?? "");
  try {
    const subject = await prisma.subject.findFirst({ where: { id: subjectId, isActive: true }, select: { name: true } });
    if (!subject) return fail("Pilih subjek aktif.");
    await prisma.pdpSection.create({ data: { subjectId } });
    await logActivity(adminActor(admin), "pdp.section", `Menambah bahagian Bahan PdP: ${subject.name}`);
  } catch (error) { return handleError(error, "Bahagian subjek ini telah wujud."); }
  revalidatePath("/admin/bahan-pdp");
  return ok("Bahagian subjek ditambah.");
}

export async function uploadMaterial(subjectId: string, _prev: ActionState, data: FormData) {
  const admin = await requireAdmin();
  const title = String(data.get("title") ?? "").trim();
  const kind = data.get("kind");
  const file = data.get("file");
  if (!title || title.length > 120 || (kind !== "RPH" && kind !== "NOTA"))
    return fail("Masukkan tajuk (maksimum 120 aksara) dan jenis bahan.");
  if (!(file instanceof File) || !file.size || file.size > 1024 * 1024)
    return fail("Pilih fail PDF sehingga 1 MB.");
  const content = new Uint8Array(await file.arrayBuffer());
  if (Buffer.from(content.subarray(0, 5)).toString() !== "%PDF-")
    return fail("Fail mestilah dalam format PDF.");
  try {
    const section = await prisma.pdpSection.findUnique({ where: { subjectId }, select: { subject: { select: { name: true } } } });
    if (!section) return fail("Bahagian subjek tidak dijumpai. Muat semula halaman.");
    await prisma.pdpMaterial.create({ data: { subjectId, title, kind, content } });
    await logActivity(adminActor(admin), "pdp.upload", `Memuat naik ${KIND_LABEL[kind]} "${title}" (${section.subject.name})`);
  } catch (error) { return handleError(error); }
  revalidatePath("/admin/bahan-pdp");
  return ok("Bahan berjaya dimuat naik.");
}

/** Removes one uploaded file (e.g. a wrong or outdated PDF). */
export async function deleteMaterial(materialId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    const m = await prisma.pdpMaterial.delete({
      where: { id: materialId },
      select: { title: true, kind: true, section: { select: { subject: { select: { name: true } } } } },
    });
    const kind = m.kind === "NOTA" ? KIND_LABEL.NOTA : KIND_LABEL.RPH;
    await logActivity(adminActor(admin), "pdp.delete", `Memadam ${kind} "${m.title}" (${m.section.subject.name})`);
  } catch (error) { return handleError(error); }
  revalidatePath("/admin/bahan-pdp");
  return ok("Bahan telah dipadam.");
}
