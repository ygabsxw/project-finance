-- Row Level Security (RLS) hardening for Supabase PostgreSQL
-- Blocks anonymous and authenticated PostgREST access while allowing Prisma (postgres owner role)

ALTER TABLE "Account" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Transaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClassificationRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Asset" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AllocationTarget" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BudgetLimit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NetWorthSnapshot" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "Account" FROM anon, authenticated;
REVOKE ALL ON TABLE "Transaction" FROM anon, authenticated;
REVOKE ALL ON TABLE "ClassificationRule" FROM anon, authenticated;
REVOKE ALL ON TABLE "Asset" FROM anon, authenticated;
REVOKE ALL ON TABLE "AllocationTarget" FROM anon, authenticated;
REVOKE ALL ON TABLE "BudgetLimit" FROM anon, authenticated;
REVOKE ALL ON TABLE "NetWorthSnapshot" FROM anon, authenticated;
