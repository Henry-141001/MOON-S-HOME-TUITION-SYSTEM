import { BellRing, Smartphone } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireAdminView } from "@/lib/session";
import { formatDateTime } from "@/lib/dates";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { MessageForm, type MessageStudent } from "./message-form";

export const metadata = { title: "Hantar Peringatan" };

export default async function AdminNotificationsPage() {
  const viewer = await requireAdminView();
  const [students, parents, history] = await Promise.all([
    prisma.student.findMany({
      where: { isActive: true },
      orderBy: { fullName: "asc" },
      select: {
        id: true,
        fullName: true,
        studentCode: true,
        parents: { where: { parent: { isActive: true } }, select: { parent: { select: { _count: { select: { pushDevices: true } } } } } },
      },
    }),
    prisma.parent.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, parentCode: true, _count: { select: { pushDevices: true } } },
    }),
    prisma.teacherMessage.findMany({ orderBy: { createdAt: "desc" }, take: 20 }),
  ]);

  const list: MessageStudent[] = students.map((s) => ({
    id: s.id,
    name: s.fullName,
    code: s.studentCode,
    hasParent: s.parents.length > 0,
    phone: s.parents.some((p) => p.parent._count.pushDevices > 0),
  }));
  const withPhone = parents.filter((p) => p._count.pushDevices > 0);

  return (
    <>
      <PageHeader
        title="Hantar Peringatan"
        description="Hantar mesej kepada ibu bapa murid yang dipilih sahaja. Mesej masuk ke telefon ibu bapa yang menghidupkan notifikasi telefon, dan juga dalam aplikasi."
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {!viewer.readOnly && (
            <Card>
              <CardHeader title="Mesej Baharu" icon={<BellRing className="size-4" />} />
              <CardBody>
                <MessageForm students={list} />
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="Mesej Dihantar" description="20 terkini" />
            {history.length === 0 ? (
              <EmptyState title="Belum ada mesej dihantar" />
            ) : (
              <ul className="divide-y divide-line">
                {history.map((m) => (
                  <li key={m.id} className="px-5 py-3.5">
                    <p className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-semibold text-ink">{m.title}</span>
                      <time className="text-xs text-muted">{formatDateTime(m.createdAt)}</time>
                    </p>
                    <p className="mt-0.5 text-sm text-ink-soft">{m.body}</p>
                    <p className="mt-1 text-xs text-muted">
                      Kepada {m.parentCount} ibu bapa · {m.studentNames}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader
            title="Notifikasi Telefon"
            description={`${withPhone.length} daripada ${parents.length} ibu bapa telah menghidupkannya`}
            icon={<Smartphone className="size-4" />}
          />
          <CardBody className="space-y-3 text-sm">
            <p className="text-ink-soft">
              Ibu bapa menghidupkan notifikasi telefon di portal mereka: <strong>Notifikasi → Hidupkan notifikasi telefon</strong>. Pengguna iPhone
              perlu <strong>Add to Home Screen</strong> dahulu.
            </p>
            {withPhone.length > 0 ? (
              <ul className="space-y-1">
                {withPhone.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{p.name}</span>
                    <span className="shrink-0 text-xs text-muted">{p._count.pushDevices} peranti</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">Belum ada ibu bapa yang menghidupkan notifikasi telefon.</p>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
