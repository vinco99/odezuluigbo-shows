import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";

type PaystackVerify = {
  status: boolean;
  data?: {
    status: string;
    amount: number;   // kobo
    reference: string;
    metadata?: Record<string, unknown>;
  };
};

async function markPaymentPaid(
  db: Prisma.TransactionClient,
  paymentId: string,
): Promise<boolean> {
  const updated = await db.payment.updateMany({
    where: { id: paymentId, status: "PENDING" },
    data: { status: "PAID" },
  });

  if (updated.count === 1) return true;

  const current = await db.payment.findUnique({
    where: { id: paymentId },
    select: { status: true },
  });

  if (current?.status === "PAID") return false;
  throw new Error("PAYMENT_STATUS_CHANGED");
}

/**
 * Verify a Paystack reference and complete a vote-related purchase.
 * Handles kind = "money_vote" | "credit_purchase".
 * Safe to call repeatedly with the same reference.
 */
export async function fulfillVotePayment(reference: string) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    console.error("fulfillVotePayment: PAYSTACK_SECRET_KEY missing");
    return null;
  }

  // ---- 1. Verify with Paystack ------------------------------------------
  let payload: PaystackVerify;
  try {
    const res = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${secret}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (!res.ok) {
      console.warn("fulfillVotePayment: paystack HTTP error", {
        reference,
        status: res.status,
      });
      return null;
    }
    payload = (await res.json()) as PaystackVerify;
  } catch (err) {
    console.error("fulfillVotePayment: paystack fetch threw", err);
    return null;
  }

  if (!payload.status || payload.data?.status !== "success") {
    console.warn("fulfillVotePayment: payment not successful", {
      reference,
      status: payload.data?.status,
    });
    return null;
  }

  const tx = payload.data;
  if (tx.reference !== reference) {
    console.warn("fulfillVotePayment: Paystack reference mismatch", {
      reference,
      verifiedReference: tx.reference,
    });
    return null;
  }

  const meta = (tx.metadata ?? {}) as Record<string, unknown>;
  const kind = typeof meta.kind === "string" ? meta.kind : null;

  if (kind !== "money_vote" && kind !== "credit_purchase" && kind !== "credit_package_purchase") {
    console.warn("fulfillVotePayment: wrong payment kind", {
      reference,
      kind,
    });
    return null;
  }

  // ---- 2. Idempotency: already fulfilled? -------------------------------
  const existing = await prisma.payment.findUnique({
    where: { reference },
    select: { id: true, status: true, userId: true, amount: true, type: true },
  });
  if (existing?.status === "PAID") {
    return { ok: true as const, paymentId: existing.id, kind };
  }
  if (!existing) {
    // Payment row should exist (we created it at init). Missing = tampered ref.
    console.warn("fulfillVotePayment: no Payment row for reference", {
      reference,
    });
    return null;
  }

  const expectedPaymentType = kind === "money_vote" ? "VOTE" : "CREDIT_PURCHASE";
  if (existing.type !== expectedPaymentType) {
    console.warn("fulfillVotePayment: payment type mismatch", {
      reference,
      kind,
      paymentType: existing.type,
    });
    return null;
  }

  // ---- 3. Reload canonical amounts from DB ------------------------------
  const paidAmount = tx.amount / 100;
  if (paidAmount < Number(existing.amount)) {
    console.warn("fulfillVotePayment: amount mismatch", {
      reference,
      paid: paidAmount,
      expected: Number(existing.amount),
    });
    return null;
  }

  try {
    if (kind === "money_vote") {
      return await prisma.$transaction(async (db) => {
        const vote = await db.vote.findUniqueOrThrow({
          where: { reference },
          select: {
            id: true,
            contestantId: true,
            eventId: true,
            quantity: true,
            amount: true,
            status: true,
            contestant: {
              select: {
                name: true,
                event: { select: { status: true, isVotingOpen: true } },
              },
            },
          },
        });

        if (vote.status === "PAID") {
          await markPaymentPaid(db, existing.id);
          return { ok: true as const, paymentId: existing.id, kind };
        }

        // Contestant's event must still be open.
        if (
          vote.contestant.event.status !== "LIVE" ||
          !vote.contestant.event.isVotingOpen
        ) {
          throw new Error("VOTING_CLOSED");
        }

        if (paidAmount < vote.amount) {
          throw new Error("AMOUNT_MISMATCH");
        }

        const claimed = await markPaymentPaid(db, existing.id);
        if (!claimed) {
          return { ok: true as const, paymentId: existing.id, kind };
        }

        const updatedVote = await db.vote.updateMany({
          where: { reference, status: "PENDING" },
          data: { status: "PAID" },
        });
        if (updatedVote.count !== 1) throw new Error("VOTE_STATUS_CHANGED");

        return { ok: true as const, paymentId: existing.id, kind };
      });
    }


    // Kind is credit_package_purchase
    if (kind === "credit_package_purchase") {
      const packageId = typeof meta.packageId === "string" ? meta.packageId : null;

      const creditsRaw = meta.credits;
      const credits =
        typeof creditsRaw === "number"
          ? creditsRaw
          : typeof creditsRaw === "string"
            ? Number(creditsRaw)
            : NaN;

      if (!packageId) {
        throw new Error("INVALID_PACKAGE_ID");
      }

      if (!Number.isInteger(credits) || credits <= 0) {
        throw new Error("INVALID_CREDITS");
      }

      if (!existing.userId) {
        throw new Error("MISSING_PAYMENT_USER");
      }

      const pkg = await prisma.creditPackage.findUnique({
        where: { id: packageId  },
        select: {
          id: true,
          credits: true,
        },
      });

      if (!pkg) {
        throw new Error("PACKAGE_NOT_FOUND");
      }

      if (pkg.credits !== credits) {
        throw new Error("PACKAGE_CREDITS_MISMATCH");
      }

      return await prisma.$transaction(async (db) => {
        const claimed = await markPaymentPaid(db, existing.id);
        if (!claimed) {
          return { ok: true as const, paymentId: existing.id, kind };
        }

        await db.user.update({
          where: { id: existing.userId! },
          data: {
            creditBalance: {
              increment: pkg.credits,
            },
          },
        });

        await db.creditTransaction.create({
          data: {
            userId: existing.userId!,
            amount: pkg.credits,
            type: "PURCHASE",
            title: `Purchased ${pkg.credits.toLocaleString()} vote credits — ${packageId}`,
            detail: `Credit package · ₦${Number(existing.amount).toLocaleString()} · ref ${reference}`,
            reference,
            status: "COMPLETED",
          },
        });

        return {
          ok: true as const,
          paymentId: existing.id,
          kind,
        };

      });
    }


    // kind === "credit_purchase"
    const creditsRaw = meta.credits;
    const credits =
      typeof creditsRaw === "number"
        ? creditsRaw
        : typeof creditsRaw === "string"
          ? Number(creditsRaw)
          : NaN;

    if (!Number.isInteger(credits) || credits <= 0) {
      throw new Error("INVALID_CREDITS");
    }

    if (!existing.userId) {
      throw new Error("MISSING_PAYMENT_USER");
    }

    return await prisma.$transaction(async (db) => {
      const claimed = await markPaymentPaid(db, existing.id);
      if (!claimed) {
        return { ok: true as const, paymentId: existing.id, kind };
      }

      await db.user.update({
        where: { id: existing.userId! },
        data: { creditBalance: { increment: credits } },
      });

      await db.creditTransaction.create({
        data: {
          userId: existing.userId!,
          amount: credits,
          type: "PURCHASE",
          title: `Purchased ${credits} vote credit${credits === 1 ? "" : "s"}`,
          detail: `₦${paidAmount.toLocaleString()} · ref ${reference}`,
          reference,
          status: "COMPLETED",
        },
      });

      return { ok: true as const, paymentId: existing.id, kind };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (
      [
        "VOTING_CLOSED",
        "AMOUNT_MISMATCH",
        "INVALID_CREDITS",
        "INVALID_PACKAGE_ID",
        "PACKAGE_NOT_FOUND",
        "PACKAGE_CREDITS_MISMATCH",
        "MISSING_PAYMENT_USER",
        "PAYMENT_STATUS_CHANGED",
        "VOTE_STATUS_CHANGED",
      ].includes(msg)
    ) {
      console.warn("fulfillVotePayment: rejected", {
        reference,
        msg,
      });
    } else {
      console.error("fulfillVotePayment: transaction failed", err);
    }

    return null;

  }
}