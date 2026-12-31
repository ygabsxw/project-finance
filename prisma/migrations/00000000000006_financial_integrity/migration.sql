-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "balanceObservedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "accountCurrency" TEXT,
ADD COLUMN     "fxDate" TIMESTAMP(3),
ADD COLUMN     "fxRate" DECIMAL(20,10),
ADD COLUMN     "fxSource" TEXT,
ADD COLUMN     "manualFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "matchedAt" TIMESTAMP(3),
ADD COLUMN     "matchedId" TEXT,
ADD COLUMN     "originalAmount" DECIMAL(14,2),
ADD COLUMN     "originalCurrency" TEXT,
ADD COLUMN     "reconciliation" TEXT NOT NULL DEFAULT 'CONFIRMED',
ADD COLUMN     "reviewDismissedAt" TIMESTAMP(3),
ADD COLUMN     "settledAmount" DECIMAL(14,2),
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'LEGACY';

-- AlterTable
ALTER TABLE "Asset" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "costCurrency" TEXT,
ADD COLUMN     "costKnown" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "priceAt" TIMESTAMP(3),
ADD COLUMN     "sourceItemId" TEXT;

-- AlterTable
ALTER TABLE "NetWorthSnapshot" ADD COLUMN     "fxDate" TIMESTAMP(3),
ADD COLUMN     "grossBrl" DECIMAL(14,2),
ADD COLUMN     "liabilitiesBrl" DECIMAL(14,2),
ADD COLUMN     "positions" JSONB,
ADD COLUMN     "quality" TEXT NOT NULL DEFAULT 'LEGACY',
ALTER COLUMN "totalUsd" DROP NOT NULL,
ALTER COLUMN "usdBrlRate" DROP NOT NULL;

-- CreateTable
CREATE TABLE "GoalContribution" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoalContribution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncRun" (
    "id" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "state" TEXT NOT NULL,
    "stages" JSONB NOT NULL,

    CONSTRAINT "SyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncLease" (
    "id" TEXT NOT NULL,
    "owner" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncLease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuleApplication" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revertedAt" TIMESTAMP(3),
    "changes" JSONB NOT NULL,

    CONSTRAINT "RuleApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonthlyClose" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detail" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "final" BOOLEAN NOT NULL,

    CONSTRAINT "MonthlyClose_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GoalContribution_goalId_idx" ON "GoalContribution"("goalId");

-- CreateIndex
CREATE INDEX "SyncRun_startedAt_idx" ON "SyncRun"("startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyClose_month_version_key" ON "MonthlyClose"("month", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Transaction_matchedId_key" ON "Transaction"("matchedId");

-- CreateIndex
CREATE INDEX "Transaction_accountId_date_type_amount_idx" ON "Transaction"("accountId", "date", "type", "amount");

-- CreateIndex
CREATE INDEX "Transaction_source_reconciliation_date_idx" ON "Transaction"("source", "reconciliation", "date");

-- AddForeignKey
ALTER TABLE "GoalContribution" ADD CONSTRAINT "GoalContribution_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "FinancialGoal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "GoalContribution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SyncRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SyncLease" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RuleApplication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MonthlyClose" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "GoalContribution", "SyncRun", "SyncLease", "RuleApplication", "MonthlyClose" FROM anon, authenticated, PUBLIC;

-- Existing automated decisions have no field-level provenance. Preserve them until review.
UPDATE "Transaction" SET "manualFields" = ARRAY['category','description','explanation','isInternalTransfer','recurrenceType','isRecurring']
WHERE "source" = 'LEGACY';
