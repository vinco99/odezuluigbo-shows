
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/permissions";
import { UsersManager } from "./_components/UsersManager";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 10;

type Props = {
  searchParams: Promise<{
    page?: string;
    q?: string;
  }>;
};

export default async function AdminUsersPage({ searchParams }: Props) {
  await requireRole(["ADMIN"], "/");

  const params = await searchParams;

  const page = Math.max(1, Number(params.page) || 1);
  const query = params.q?.trim() ?? "";

  const where = query
    ? {
        OR: [
          { name: { contains: query, mode: "insensitive" as const } },
          { email: { contains: query, mode: "insensitive" as const } },
        ],
      }
    : {};

  const [users, totalUsers] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        creditBalance: true,
        suspended: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.user.count({ where }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalUsers / PAGE_SIZE));

  return (
    <div className="admin-tab-content active" id="admin-tab-users">
      <div className="section-header">
        <span className="section-badge">Directory</span>
        <h2 className="section-title">Manage Users</h2>
        <p className="section-sub">
          Voters, contestants, organizers, judges and staff accounts
        </p>
      </div>

      <div className="form-box">
        <UsersManager
          users={users}
          currentPage={page}
          totalPages={totalPages}
          totalUsers={totalUsers}
          query={query}
        />
      </div>
    </div>
  );
}
