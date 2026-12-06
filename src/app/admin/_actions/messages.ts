"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { fail, handleError, ok, parse, text } from "@/lib/action";
import { notifyParents } from "@/lib/push";
import { adminActor, logActivity } from "@/lib/activity";
import type { ActionState } from "@/lib/action-state";

const messageSchema = z.object({
  title: z.string().trim().max(60, "Tajuk terlalu panjang (maksimum 60 aksara).").optional(),
  body: text("Mesej", 300),
});

const DEFAULT_TITLE = "Peringatan daripada Cikgu";

/**
 * The teacher's own reminder (e.g. "Jangan lupa buat kerja rumah") to the parents of
 * the CHOSEN students only — in the app and on their phones.
 */
export async function sendTeacherMessage(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = parse(messageSchema, { title: formData.get("title") ?? undefined, body: formData.get("body") });
  if (parsed.error) return parsed.error;
  const studentIds = [...new Set(formData.getAll("studentIds").map(String).filter(Boolean))];
  if (studentIds.length === 0) return fail("Sila pilih sekurang-kurangnya seorang murid.", { studentIds: "Pilih murid." });
  const title = parsed.data.title || DEFAULT_TITLE;
  const body = parsed.data.body;
  try {
    const students = await prisma.student.findMany({
      where: { id: { in: studentIds }, isActive: true },
      select: { id: true, fullName: true, parents: { where: { parent: { isActive: true } }, select: { parentId: true } } },
      orderBy: { fullName: "asc" },
    });
    if (students.length === 0) return fail("Murid yang dipilih tidak dijumpai.");

    // A parent with two chosen children gets ONE message naming both.
    const childrenByParent = new Map<string, string[]>();
    for (const s of students) {
      for (const { parentId } of s.parents) childrenByParent.set(parentId, [...(childrenByParent.get(parentId) ?? []), s.fullName]);
    }
    if (childrenByParent.size === 0) return fail("Murid yang dipilih belum mempunyai akaun ibu bapa yang aktif.");

    const { pushed } = await notifyParents(
      [...childrenByParent.entries()].map(([parentId, names]) => ({
        parentId,
        title,
        body: `${body} (Untuk: ${names.join(", ")})`,
        link: "/ibu-bapa/notifikasi",
      })),
    );
    const names = students.map((s) => s.fullName).join(", ");
    await prisma.teacherMessage.create({
      data: { title, body, studentNames: names.slice(0, 2000), parentCount: childrenByParent.size, createdById: admin.id },
    });
    await logActivity(adminActor(admin), "message.send", `Menghantar peringatan "${body.slice(0, 80)}" kepada ibu bapa ${students.length} murid`);
    revalidatePath("/", "layout");
    return ok(
      `Dihantar kepada ${childrenByParent.size} ibu bapa (${students.length} murid). ${pushed} menerima di telefon; yang lain akan nampak dalam aplikasi.`,
    );
  } catch (e) {
    return handleError(e);
  }
}
