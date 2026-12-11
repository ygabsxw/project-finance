-- CreateTable
CREATE TABLE "MonthlyInsight" (
    "id" TEXT NOT NULL,
    "monthKey" TEXT NOT NULL,
    "summaryJson" JSONB NOT NULL,
    "wentWell" TEXT NOT NULL,
    "watchOut" TEXT NOT NULL,
    "actionPlan" TEXT NOT NULL,
    "modelUsed" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthlyInsight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketIndicatorCache" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketIndicatorCache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MonthlyInsight_monthKey_key" ON "MonthlyInsight"("monthKey");

-- CreateIndex
CREATE UNIQUE INDEX "MarketIndicatorCache_key_key" ON "MarketIndicatorCache"("key");

-- Row Level Security (RLS)
ALTER TABLE "MonthlyInsight" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MarketIndicatorCache" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "MonthlyInsight" FROM anon, authenticated;
REVOKE ALL ON TABLE "MarketIndicatorCache" FROM anon, authenticated;
