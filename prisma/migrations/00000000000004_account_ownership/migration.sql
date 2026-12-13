-- CreateEnum
CREATE TYPE "AccountOwnership" AS ENUM ('PERSONAL', 'BENEFIT', 'THIRD_PARTY');

-- AlterTable
ALTER TABLE "Account"
  ADD COLUMN "ownership" "AccountOwnership" NOT NULL DEFAULT 'PERSONAL',
  ADD COLUMN "monthlyAllowance" DECIMAL(14,2);
