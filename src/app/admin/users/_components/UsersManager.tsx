
"use client";

import { UserSearch } from "./UserSearch";
import { UsersTable, type AdminUser } from "./UsersTable";
import { useRouter, usePathname, useSearchParams } from "next/navigation";

export function UsersManager({
  users,
  currentPage,
  totalPages,
  totalUsers,
  query,
}: {
  users: AdminUser[];
  currentPage: number;
  totalPages: number;
  totalUsers: number;
  query: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function navigate(page: number, search = query) {
    const params = new URLSearchParams(searchParams.toString());

    params.set("page", String(page));

    if (search) {
      params.set("q", search);
    } else {
      params.delete("q");
    }

    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <>
      <UserSearch
        value={query}
        onChange={(value) => navigate(1, value)}
      />

      <UsersTable users={users} />

      {users.length === 0 ? (
        <p style={{
          color: "var(--w30)",
          fontSize: ".85rem",
          textAlign: "center",
          padding: "16px 0",
        }}>
          No users match that search.
        </p>
      ) : (
        <div style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          padding: "16px 0",
        }}>
          <span style={{
            color: "var(--w30)",
            fontSize: ".8rem",
          }}>
            Page {currentPage} of {totalPages} · {totalUsers.toLocaleString()} users
          </span>

          <div style={{
            display: "flex",
            gap: "8px",
            alignItems: "center",
          }}>
            <button
              className="btn btn-outline btn-xs"
              disabled={currentPage <= 1}
              onClick={() => navigate(currentPage - 1)}
            >
              Previous
            </button>

            <span style={{ color: "var(--white)", fontSize: ".8rem" }}>
              {currentPage} / {totalPages}
            </span>

            <button
              className="btn btn-outline btn-xs"
              disabled={currentPage >= totalPages}
              onClick={() => navigate(currentPage + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </>
  );
}
