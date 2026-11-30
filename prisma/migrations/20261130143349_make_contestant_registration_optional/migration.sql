-- DropForeignKey
ALTER TABLE "Contestant" DROP CONSTRAINT "Contestant_paymentId_fkey";

-- AlterTable
ALTER TABLE "Contestant" ALTER COLUMN "paymentId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "Contestant" ADD CONSTRAINT "Contestant_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
