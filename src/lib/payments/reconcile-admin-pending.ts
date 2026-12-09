import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { fulfillVotePayment } from "@/lib/voting/fulfill";

type PendingPayment = Prisma.PaymentGetPayload<{
  select: {
    id: true;
    reference: true;
    type: true;
    amount: true;
    userId: true;
    eventId: true;
  };
}>;

type PaystackVerification = {
  status: boolean;
  data?: {
    status?: string;
    amount?: number;
    reference?: string;
    metadata?: Record<string, unknown>;
  };
};

const RECONCILE_CONCURRENCY = 8;

async function reconcileContestantRegistrationPayment(
  payment: PendingPayment,
  secret: string,
) {
  if (!payment.userId || !payment.eventId) {
    console.warn("Admin payment reconciliation: incomplete contestant payment", {
      reference: payment.reference,
    });
    return;
  }

  let response: Response;
  try {
    response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(payment.reference)}`,
      {
        headers: { Authorization: `Bearer ${secret}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      },
    );
  } catch (error) {
    console.error("Admin payment reconciliation: Paystack request failed", {
      reference: payment.reference,
      error,
    });
    return;
  }

  if (!response.ok) {
    console.warn("Admin payment reconciliation: Paystack HTTP error", {
      reference: payment.reference,
      status: response.status,
    });
    return;
  }

  let payload: PaystackVerification;
  try {
    payload = (await response.json()) as PaystackVerification;
  } catch (error) {
    console.error("Admin payment reconciliation: invalid Paystack response", {
      reference: payment.reference,
      error,
    });
    return;
  }

  const transaction = payload.data;
  if (
    !payload.status ||
    transaction?.status !== "success" ||
    transaction.reference !== payment.reference
  ) {
    return;
  }

  const metadata = transaction.metadata ?? {};
  if (
    metadata.type !== "CONTESTANT_REGISTRATION" ||
    metadata.paymentId !== payment.id ||
    metadata.userId !== payment.userId ||
    metadata.eventId !== payment.eventId
  ) {
    console.warn("Admin payment reconciliation: contestant metadata mismatch", {
      reference: payment.reference,
    });
    return;
  }

  const paidAmount = Number(transaction.amount) / 100;
  if (
    !Number.isFinite(paidAmount) ||
    paidAmount < Number(payment.amount)
  ) {
    console.warn("Admin payment reconciliation: contestant amount mismatch", {
      reference: payment.reference,
      paidAmount,
      expectedAmount: Number(payment.amount),
    });
    return;
  }

  // Keep this refresh path status-only. The existing verification callback
  // remains responsible for creating the contestant.
  await prisma.payment.updateMany({
    where: {
      id: payment.id,
      reference: payment.reference,
      status: "PENDING",
    },
    data: { status: "PAID" },
  });
}

async function reconcilePayment(
  payment: PendingPayment,
  secret: string,
) {
  if (payment.type === "VOTE" || payment.type === "CREDIT_PURCHASE") {
    await fulfillVotePayment(payment.reference);
    return;
  }

  if (payment.type === "CONTESTANT_REGISTRATION") {
    await reconcileContestantRegistrationPayment(payment, secret);
  }
}

export async function reconcileAdminPendingPayments() {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    console.error("Admin payment reconciliation: PAYSTACK_SECRET_KEY missing");
    return;
  }

  const pendingPayments = await prisma.payment.findMany({
    where: {
      status: "PENDING",
      type: {
        in: ["VOTE", "CREDIT_PURCHASE", "CONTESTANT_REGISTRATION"],
      },
    },
    select: {
      id: true,
      reference: true,
      type: true,
      amount: true,
      userId: true,
      eventId: true,
    },
    orderBy: { createdAt: "asc" },
  });

  for (let i = 0; i < pendingPayments.length; i += RECONCILE_CONCURRENCY) {
    const batch = pendingPayments.slice(i, i + RECONCILE_CONCURRENCY);
    await Promise.all(
      batch.map(async (payment) => {
        try {
          await reconcilePayment(payment, secret);
        } catch (error) {
          console.error("Admin payment reconciliation failed", {
            reference: payment.reference,
            error,
          });
        }
      }),
    );
  }
}
