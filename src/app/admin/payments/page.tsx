
import Link from "next/link";
import { requireRole } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { PaymentTable } from "./_components/PaymentsTable";
import { CreditLedgerTable } from "./_components/CreditPurchasesTable";
import { reconcileAdminPendingPayments } from "@/lib/payments/reconcile-admin-pending";

export const dynamic = "force-dynamic";

const TYPES = [
  "CREDIT_PURCHASE",
  "EVENT_TICKET",
  "CONTESTANT_REGISTRATION",
  "VOTE",
] as const;

const STATUSES = ["PAID", "PENDING", "FAILED"] as const;

const PAGE_SIZE = 10;

type Props = {
  searchParams: Promise<{
    q?: string;
    type?: string;
    status?: string;
    paymentPage?: string;
    creditPage?: string;
  }>;
};

function getPage(value?: string) {
  return Math.max(1, Number(value) || 1);
}

export default async function AdminPaymentPage({ searchParams }: Props) {
  await requireRole(["ADMIN"], "/");
  await reconcileAdminPendingPayments();

  const params = await searchParams;

  const q = params.q?.trim() ?? "";

  const type = TYPES.includes(params.type as (typeof TYPES)[number])
    ? params.type!
    : "";

  const status = STATUSES.includes(params.status as (typeof STATUSES)[number])
    ? params.status!
    : "";

  const requestedPaymentPage = getPage(params.paymentPage);
  const requestedCreditPage = getPage(params.creditPage);

  // Payment filters
  const where: Prisma.PaymentWhereInput = {
    ...(type && { type: type as never }),
    ...(status && { status: status as never }),
    ...(q && {
      OR: [
        {
          reference: {
            contains: q,
            mode: "insensitive",
          },
        },
        {
          user: {
            is: {
              OR: [
                {
                  name: {
                    contains: q,
                    mode: "insensitive",
                  },
                },
                {
                  email: {
                    contains: q,
                    mode: "insensitive",
                  },
                },
              ],
            },
          },
        },
      ],
    }),
  };

  // Dashboard statistics and payment pagination
  const paymentCount = await prisma.payment.count({ where });
  
  const totalPaymentPages = Math.max(
    1,
    Math.ceil(paymentCount / PAGE_SIZE),
  );

  const paymentPage = Math.min(
    requestedPaymentPage, totalPaymentPages
  );

  const [
  payments,
  revenue,
  paymentStats,
  totalVotes,
  purchases,
  earned,
  users,
] = await Promise.all([
  prisma.payment.findMany({
    where,
    include: {
      user: {
        select: {
          name: true,
          email: true,
        },
      },
      event: {
        select: {
          title: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
    skip: (paymentPage - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  }),

  prisma.payment.aggregate({
    where: { status: "PAID" },
    _sum: { amount: true },
  }),

  prisma.payment.groupBy({
    by: ["type"],
    where: { status: "PAID" },
    _count: { _all: true },
    _sum: { amount: true },
  }),

  prisma.vote.aggregate({
    where: { status: "PAID" },
    _sum: { quantity: true },
  }),

  prisma.creditTransaction.groupBy({
    by: ["userId"],
    where: {
      type: "PURCHASE",
      status: "COMPLETED",
    },
    _sum: { amount: true },
    _count: { _all: true },
  }),

  prisma.creditTransaction.groupBy({
    by: ["userId"],
    where: {
      type: "BONUS",
      status: "COMPLETED",
    },
    _sum: { amount: true },
    _count: { _all: true },
  }),

  prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      creditBalance: true,
    },
  }),
]);

  const statsMap = new Map(
    paymentStats.map((item) => [item.type, item]),
  );

  const registrations =
    statsMap.get("CONTESTANT_REGISTRATION")?._count._all ?? 0;

  const votePayments =
    statsMap.get("VOTE")?._count._all ?? 0;

  const creditSales =
    statsMap.get("CREDIT_PURCHASE")?._sum.amount ?? 0;

  // Credit ledger
  const purchaseMap = new Map(
    purchases.map((r) => [r.userId, r]),
  );

  const earnedMap = new Map(
    earned.map((r) => [r.userId, r]),
  );

  const rows = users
    .map((u) => ({
      user: u,
      balance: u.creditBalance,
      creditsPurchased: purchaseMap.get(u.id)?._sum.amount ?? 0,
      purchaseCount: purchaseMap.get(u.id)?._count._all ?? 0,
      creditsEarned: earnedMap.get(u.id)?._sum.amount ?? 0,
      earnCount: earnedMap.get(u.id)?._count._all ?? 0,
    }))
    .filter(
      (r) => r.creditsPurchased > 0 || r.creditsEarned > 0,
    )
    .sort(
      (a, b) =>
        b.creditsPurchased - a.creditsPurchased,
    );

  const totalCreditPages = Math.max(
    1,
    Math.ceil(rows.length / PAGE_SIZE),
  );

  const creditPage = Math.min(
    requestedCreditPage,
    totalCreditPages,
  );

  const paginatedCreditRows = rows.slice(
    (creditPage - 1) * PAGE_SIZE,
    creditPage * PAGE_SIZE,
  );

  // Preserve filters when changing pages
  const buildPageUrl = (
    pageParam: "paymentPage" | "creditPage",
    page: number,
  ) => {
    const search = new URLSearchParams();

    if (q) search.set("q", q);
    if (type) search.set("type", type);
    if (status) search.set("status", status);

    search.set("paymentPage", String(
      pageParam === "paymentPage" ? page : paymentPage,
    ));

    search.set("creditPage", String(
      pageParam === "creditPage" ? page : creditPage,
    ));

    return `?${search.toString()}`;
  };

  return (
    <main className="page active">
      <div className="section-header">
        <span className="section-badge">Finance</span>
        <h1 className="section-title">
          Payments & Voting Activity
        </h1>
        <p className="section-sub">
          Live payment records and vote totals.
        </p>
      </div>

      {/* Statistics */}
      <div className="tv-show-stats" style={{ marginBottom: "28px" }}>
        <div className="tv-stat">
          <span className="tv-val">
            ₦{Number(revenue._sum.amount ?? 0).toLocaleString()}
          </span>
          <small>Paid Revenue</small>
        </div>

        <div className="tv-stat">
          <span className="tv-val">{registrations}</span>
          <small>Registrations</small>
        </div>

        <div className="tv-stat">
          <span className="tv-val">{votePayments}</span>
          <small>Vote Payments</small>
        </div>

        <div className="tv-stat">
          <span className="tv-val">
            ₦{Number(creditSales).toLocaleString()}
          </span>
          <small>Vote Credit Sales</small>
        </div>

        <div className="tv-stat">
          <span className="tv-val">
            {(totalVotes._sum.quantity ?? 0).toLocaleString()}
          </span>
          <small>Votes Cast</small>
        </div>
      </div>

      {/* Payment filters */}
      <form
        method="get"
        className="form-box"
        style={{
          display: "flex",
          gap: "10px",
          flexWrap: "wrap",
          alignItems: "flex-end",
          marginBottom: "16px",
        }}
      >
        <div
          className="form-group"
          style={{ flex: "2 1 220px", margin: 0 }}
        >
          <label htmlFor="q">Search</label>
          <input
            id="q"
            name="q"
            defaultValue={q}
            placeholder="Reference, name or email"
          />
        </div>

        <div
          className="form-group"
          style={{ flex: "1 1 180px", margin: 0 }}
        >
          <label htmlFor="type">Payment Type</label>
          <select
            id="type"
            name="type"
            defaultValue={type}
          >
            <option value="">All Types</option>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {t.replaceAll("_", " ").toLowerCase()}
              </option>
            ))}
          </select>
        </div>

        <div
          className="form-group"
          style={{ flex: "1 1 150px", margin: 0 }}
        >
          <label htmlFor="status">Status</label>
          <select
            id="status"
            name="status"
            defaultValue={status}
          >
            <option value="">All Statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <button className="btn btn-gold btn-sm" type="submit">
          Filter
        </button>

        {(q || type || status) && (
          <Link
            className="btn btn-ghost btn-sm"
            href="/admin/deposits"
          >
            Clear
          </Link>
        )}
      </form>

      {/* Payments */}
      <PaymentTable payments={payments} />

      <div style={paginationStyle}>
        <span style={paginationTextStyle}>
          Showing {paymentCount === 0 ? 0 : (paymentPage - 1) * PAGE_SIZE + 1}
          {" – "}
          {Math.min(paymentPage * PAGE_SIZE, paymentCount)}
          {" of "}
          {paymentCount} payments
        </span>

        <div style={paginationButtonsStyle}>
          <Link
            href={buildPageUrl("paymentPage", paymentPage - 1)}
            className="btn btn-outline btn-xs"
            aria-disabled={paymentPage <= 1}
            style={{
              pointerEvents: paymentPage <= 1 ? "none" : "auto",
              opacity: paymentPage <= 1 ? 0.4 : 1,
            }}
          >
            Previous
          </Link>

          <span style={paginationTextStyle}>
            {paymentPage} / {totalPaymentPages}
          </span>

          <Link
            href={buildPageUrl("paymentPage", paymentPage + 1)}
            className="btn btn-outline btn-xs"
            aria-disabled={paymentPage >= totalPaymentPages}
            style={{
              pointerEvents:
                paymentPage >= totalPaymentPages ? "none" : "auto",
              opacity:
                paymentPage >= totalPaymentPages ? 0.4 : 1,
            }}
          >
            Next
          </Link>
        </div>
      </div>

      {/* Credit ledger */}
      <section style={{ marginTop: "28px" }}>
        <div
          className="section-header"
          style={{ marginBottom: "12px" }}
        >
          <span className="section-badge">Wallet</span>
          <h2 className="section-title">
            Credit Purchases by User
          </h2>
          <p className="section-sub">
            Total vote credits bought per individual.
          </p>
        </div>

        <CreditLedgerTable rows={paginatedCreditRows} />

        <div style={paginationStyle}>
          <span style={paginationTextStyle}>
            Showing {rows.length === 0 ? 0 : (creditPage - 1) * PAGE_SIZE + 1}
            {" – "}
            {Math.min(creditPage * PAGE_SIZE, rows.length)}
            {" of "}
            {rows.length} users
          </span>

          <div style={paginationButtonsStyle}>
            <Link
              href={buildPageUrl("creditPage", creditPage - 1)}
              className="btn btn-outline btn-xs"
              aria-disabled={creditPage <= 1}
              style={{
                pointerEvents: creditPage <= 1 ? "none" : "auto",
                opacity: creditPage <= 1 ? 0.4 : 1,
              }}
            >
              Previous
            </Link>

            <span style={paginationTextStyle}>
              {creditPage} / {totalCreditPages}
            </span>

            <Link
              href={buildPageUrl("creditPage", creditPage + 1)}
              className="btn btn-outline btn-xs"
              aria-disabled={creditPage >= totalCreditPages}
              style={{
                pointerEvents:
                  creditPage >= totalCreditPages ? "none" : "auto",
                opacity:
                  creditPage >= totalCreditPages ? 0.4 : 1,
              }}
            >
              Next
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

const paginationStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  flexWrap: "wrap" as const,
  gap: "12px",
  padding: "16px 0",
};

const paginationButtonsStyle = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
};

const paginationTextStyle = {
  color: "var(--w30)",
  fontSize: ".8rem",
};
