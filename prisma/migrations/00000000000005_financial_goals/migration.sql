-- CreateEnum
CREATE TYPE "GoalCategory" AS ENUM ('TRAVEL', 'VEHICLE', 'REAL_ESTATE', 'EMERGENCY', 'PURCHASE', 'CUSTOM');

-- CreateTable
CREATE TABLE "FinancialGoal" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "GoalCategory" NOT NULL DEFAULT 'CUSTOM',
    "targetAmount" DECIMAL(14,2) NOT NULL,
    "downPaymentPct" DECIMAL(5,2),
    "manualSavedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "monthlyContributionPlan" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "targetDate" TIMESTAMP(3) NOT NULL,
    "adjustForInflation" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinancialGoal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoalAssetLink" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "allocationPct" DECIMAL(5,2) NOT NULL DEFAULT 100,

    CONSTRAINT "GoalAssetLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinancialGoal_targetDate_idx" ON "FinancialGoal"("targetDate");

-- CreateIndex
CREATE INDEX "GoalAssetLink_assetId_idx" ON "GoalAssetLink"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "GoalAssetLink_goalId_assetId_key" ON "GoalAssetLink"("goalId", "assetId");

-- AddForeignKey
ALTER TABLE "GoalAssetLink" ADD CONSTRAINT "GoalAssetLink_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "FinancialGoal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoalAssetLink" ADD CONSTRAINT "GoalAssetLink_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security (RLS)
ALTER TABLE "FinancialGoal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GoalAssetLink" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "FinancialGoal" FROM anon, authenticated;
REVOKE ALL ON TABLE "GoalAssetLink" FROM anon, authenticated;
