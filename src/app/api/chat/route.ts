import { AccountType, AssetClass, TransactionType } from "@prisma/client";
import { generateText, stepCountIs, tool } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveModelsForTask } from "@/lib/ai/provider";
import { sanitizeTransactionForAi } from "@/lib/ai/sanitizer";
import { requireAuthorizedUser, UnauthorizedError } from "@/lib/auth-guard";
import { toNumber } from "@/lib/engines/classifier";
import { evaluateGoalsOverview } from "@/lib/engines/goals";
import { ASSET_CLASS_LABELS } from "@/lib/format";
import { getAllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { fetchUsdBrlRate } from "@/lib/integrations/market-data";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(2000),
      }),
    )
    .min(1)
    .max(20),
});

const INTERNAL_CATEGORIES = new Set([
  "Transferência Interna",
  "Pagamento de Fatura",
  "Same person transfer",
]);

function buildFinanceTools() {
  return {
    getSpendingByCategory: tool({
      description:
        "Soma despesas reais (excluindo transferências internas) por categoria em BRL nos últimos N meses.",
      inputSchema: z.object({
        monthsBack: z.number().int().min(1).max(12).default(1),
        category: z.string().trim().max(80).optional(),
      }),
      execute: async ({ monthsBack, category }) => {
        const now = new Date();
        const startDate = new Date(
          Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth() - (monthsBack - 1),
            1,
            0,
            0,
            0,
            0,
          ),
        );

        const transactions = await prisma.transaction.findMany({
          where: {
            type: TransactionType.EXPENSE,
            isInternalTransfer: false,
            date: { gte: startDate },
            ...(category
              ? { category: { contains: category, mode: "insensitive" } }
              : {}),
          },
          select: {
            amount: true,
            category: true,
          },
        });

        const byCategory = new Map<string, { totalBrl: number; count: number }>();
        let totalBrl = 0;

        for (const tx of transactions) {
          if (INTERNAL_CATEGORIES.has(tx.category)) {
            continue;
          }
          const absAmount = Math.abs(toNumber(tx.amount));
          totalBrl += absAmount;
          const prev = byCategory.get(tx.category) ?? { totalBrl: 0, count: 0 };
          byCategory.set(tx.category, {
            totalBrl: prev.totalBrl + absAmount,
            count: prev.count + 1,
          });
        }

        const categories = Array.from(byCategory.entries())
          .sort((a, b) => b[1].totalBrl - a[1].totalBrl)
          .map(([cat, stats]) => ({
            category: cat,
            totalBrl: Number(stats.totalBrl.toFixed(2)),
            count: stats.count,
            sharePct:
              totalBrl > 0
                ? Number(((stats.totalBrl / totalBrl) * 100).toFixed(1))
                : 0,
          }));

        return {
          monthsBack,
          startDateIso: startDate.toISOString().slice(0, 10),
          totalExpenseBrl: Number(totalBrl.toFixed(2)),
          categories,
        };
      },
    }),

    getPortfolioAllocation: tool({
      description:
        "Retorna a alocação consolidada atual em BRL por classe de ativo comparada às metas, além das 10 maiores posições.",
      inputSchema: z.object({}),
      execute: async () => {
        const [assets, checkingAccounts, targets, usdBrlRate] = await Promise.all([
          prisma.asset.findMany(),
          prisma.account.findMany({
            where: { type: AccountType.CHECKING },
            select: { balance: true, currency: true },
          }),
          prisma.allocationTarget.findMany(),
          fetchUsdBrlRate().catch(() => 5.7),
        ]);

        const checkingBrl = checkingAccounts.reduce((sum, acc) => {
          const bal = Math.max(0, toNumber(acc.balance));
          return (
            sum + (acc.currency.toUpperCase() === "USD" ? bal * usdBrlRate : bal)
          );
        }, 0);

        const totalsByClass = new Map<AssetClass, number>();
        for (const cls of Object.values(AssetClass)) {
          totalsByClass.set(cls, 0);
        }
        totalsByClass.set(AssetClass.CASH, checkingBrl);

        const holdings = assets
          .map((asset) => {
            const nativeValue = Math.max(
              0,
              toNumber(asset.quantity) * toNumber(asset.currentPrice),
            );
            const valueBrl =
              asset.currency.toUpperCase() === "USD"
                ? nativeValue * usdBrlRate
                : nativeValue;
            totalsByClass.set(
              asset.assetClass,
              (totalsByClass.get(asset.assetClass) ?? 0) + valueBrl,
            );
            return {
              symbol: asset.symbol,
              name: asset.name,
              assetClass: ASSET_CLASS_LABELS[asset.assetClass],
              institution: asset.institution,
              valueBrl: Number(valueBrl.toFixed(2)),
              currency: asset.currency,
            };
          })
          .filter((item) => item.valueBrl > 0)
          .sort((a, b) => b.valueBrl - a.valueBrl)
          .slice(0, 10);

        const totalPortfolioBrl = Array.from(totalsByClass.values()).reduce(
          (sum, val) => sum + val,
          0,
        );

        const targetMap = new Map(
          targets.map((t) => [t.assetClass, toNumber(t.targetPercentage)]),
        );

        const allocation = Object.values(AssetClass).map((cls) => {
          const valueBrl = totalsByClass.get(cls) ?? 0;
          const currentPct =
            totalPortfolioBrl > 0 ? (valueBrl / totalPortfolioBrl) * 100 : 0;
          const targetPct = targetMap.get(cls) ?? 0;
          return {
            assetClass: cls,
            label: ASSET_CLASS_LABELS[cls],
            valueBrl: Number(valueBrl.toFixed(2)),
            currentPct: Number(currentPct.toFixed(1)),
            targetPct: Number(targetPct.toFixed(1)),
            deltaPct: Number((targetPct - currentPct).toFixed(1)),
          };
        });

        return {
          usdBrlRate: Number(usdBrlRate.toFixed(2)),
          totalPortfolioBrl: Number(totalPortfolioBrl.toFixed(2)),
          checkingCashBrl: Number(checkingBrl.toFixed(2)),
          allocation,
          topHoldings: holdings,
        };
      },
    }),

    searchTransactions: tool({
      description:
        "Busca transações financeiras sanitizadas (sem CPF/contas/nomes de terceiros) por texto, categoria ou tipo.",
      inputSchema: z.object({
        query: z.string().trim().max(80).optional(),
        category: z.string().trim().max(80).optional(),
        type: z.enum(["INCOME", "EXPENSE"]).optional(),
        monthsBack: z.number().int().min(1).max(12).default(3),
        limit: z.number().int().min(1).max(20).default(10),
      }),
      execute: async ({ query, category, type, monthsBack, limit }) => {
        const now = new Date();
        const startDate = new Date(
          Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth() - (monthsBack - 1),
            1,
            0,
            0,
            0,
            0,
          ),
        );

        const rows = await prisma.transaction.findMany({
          where: {
            isInternalTransfer: false,
            date: { gte: startDate },
            ...(type ? { type: type as TransactionType } : {}),
            ...(category
              ? { category: { contains: category, mode: "insensitive" } }
              : {}),
            ...(query
              ? {
                  OR: [
                    { description: { contains: query, mode: "insensitive" } },
                    { category: { contains: query, mode: "insensitive" } },
                  ],
                }
              : {}),
          },
          include: {
            account: {
              select: { institution: true },
            },
          },
          orderBy: { date: "desc" },
          take: limit,
        });

        const items = rows.map((tx) =>
          sanitizeTransactionForAi({
            date: tx.date,
            amount: toNumber(tx.amount),
            type: tx.type,
            category: tx.category,
            description: tx.description || tx.rawDescription,
            institution: tx.account.institution,
            isRecurring: tx.isRecurring,
            recurrenceType: tx.recurrenceType,
          }),
        );

        return {
          count: items.length,
          items,
        };
      },
    }),

    getMacroAndCryptoIndicators: tool({
      description:
        "Retorna os indicadores macroeconômicos (Selic, IPCA 12m, juro real) e indicadores cripto (Múltiplo de Mayer BTC, Fear & Greed, MVRV/NUPL).",
      inputSchema: z.object({}),
      execute: async () => {
        return getAllMarketIndicators();
      },
    }),

    getFinancialGoals: tool({
      description:
        "Retorna as metas e projetos financeiros (viagem, carro, imóvel, reserva), com saldo acumulado, percentual de conclusão, prazo restante, aporte mensal recomendado e estratégia sugerida pelo prazo.",
      inputSchema: z.object({}),
      execute: async () => {
        const [rawGoals, latestSnapshot, indicators] = await Promise.all([
          prisma.financialGoal.findMany({
            include: {
              assetLinks: {
                include: { asset: true },
              },
            },
            orderBy: { targetDate: "asc" },
          }),
          prisma.netWorthSnapshot.findFirst({
            orderBy: { date: "desc" },
            select: { usdBrlRate: true },
          }),
          getAllMarketIndicators().catch(() => null),
        ]);

        const usdBrlRate = latestSnapshot
          ? toNumber(latestSnapshot.usdBrlRate)
          : 5.7;

        const evaluated = evaluateGoalsOverview({
          goals: rawGoals.map((goal) => ({
            id: goal.id,
            name: goal.name,
            category: goal.category,
            targetAmount: toNumber(goal.targetAmount),
            downPaymentPct:
              goal.downPaymentPct !== null ? toNumber(goal.downPaymentPct) : null,
            manualSavedAmount: toNumber(goal.manualSavedAmount),
            monthlyContributionPlan:
              goal.monthlyContributionPlan !== null
                ? toNumber(goal.monthlyContributionPlan)
                : null,
            currency: goal.currency.toUpperCase() === "USD" ? "USD" : "BRL",
            targetDateIso: goal.targetDate.toISOString(),
            adjustForInflation: goal.adjustForInflation,
            notes: goal.notes,
            assetLinks: goal.assetLinks.map((link) => ({
              id: link.id,
              assetId: link.assetId,
              symbol: link.asset.symbol,
              name: link.asset.name,
              assetClass: link.asset.assetClass,
              institution: link.asset.institution,
              currency: link.asset.currency.toUpperCase() === "USD" ? "USD" : "BRL",
              totalValueNative: Math.max(
                0,
                toNumber(link.asset.quantity) * toNumber(link.asset.currentPrice),
              ),
              allocationPct: toNumber(link.allocationPct),
            })),
          })),
          totalPortfolioBrl: 0,
          estimatedMonthlySurplusBrl: 0,
          usdBrlRate,
          indicators,
        });

        return {
          totalGoals: evaluated.goals.length,
          totalSavedBrl: Number(evaluated.totalSavedBrl.toFixed(2)),
          totalTargetBrl: Number(evaluated.totalTargetBrl.toFixed(2)),
          totalRequiredMonthlyBrl: Number(
            evaluated.totalRequiredMonthlyBrl.toFixed(2),
          ),
          goals: evaluated.goals.map((g) => ({
            name: g.name,
            category: g.categoryLabel,
            currency: g.currency,
            currentSavedAmount: Number(g.currentSavedAmount.toFixed(2)),
            effectiveTargetAmount: Number(g.effectiveTargetAmount.toFixed(2)),
            progressPct: Number(g.progressPct.toFixed(1)),
            monthsRemaining: g.monthsRemaining,
            requiredMonthlyContribution: Number(
              g.requiredMonthlyContribution.toFixed(2),
            ),
            recommendedStrategy: g.recommendation.strategyTitle,
            recommendedMix: g.recommendation.recommendedMix,
            netAnnualReturnPct: g.recommendation.netAnnualReturnPct,
          })),
        };
      },
    }),
  };
}

export async function POST(request: Request) {
  try {
    await requireAuthorizedUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Authentication error" }, { status: 500 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid chat payload" },
      { status: 400 },
    );
  }

  const models = resolveModelsForTask("CHAT");
  if (models.length === 0) {
    return NextResponse.json(
      {
        reply:
          "Nenhuma chave de API de IA (`GEMINI_API_KEY`, `GROQ_API_KEY` ou `OPENROUTER_API_KEY`) está configurada no ambiente no momento. Configure uma chave gratuita no `.env.local` / Vercel para conversar com a sua carteira, ou use os relatórios determinísticos do Dashboard.",
        modelUsed: "fallback-offline",
        toolsUsed: [] as string[],
      },
      { status: 200 },
    );
  }

  const tools = buildFinanceTools();
  const systemPrompt = [
    "Você é o assistente financeiro pessoal do Wealth Hub falando em português do Brasil.",
    "Sempre consulte as ferramentas disponíveis antes de responder perguntas sobre gastos, transações, alocação patrimonial, metas financeiras, Selic/IPCA ou indicadores de Bitcoin/Cripto.",
    "Nunca invente valores ou percentuais: utilize exclusivamente os números retornados pelas ferramentas.",
    "Formate valores monetários no padrão brasileiro (R$ 1.234,56) e responda de forma direta e acionável.",
  ].join(" ");

  for (const { candidate, model } of models) {
    try {
      const result = await generateText({
        model,
        system: systemPrompt,
        messages: parsed.data.messages,
        tools,
        stopWhen: stepCountIs(5),
        maxOutputTokens: 900,
      });

      const toolsSet = new Set<string>();
      for (const step of result.steps) {
        for (const call of step.toolCalls) {
          toolsSet.add(call.toolName);
        }
      }

      const replyText =
        result.text.trim() ||
        "Consultei seus dados, mas não foi possível formular uma resposta textual neste momento.";

      return NextResponse.json(
        {
          reply: replyText,
          modelUsed: candidate.label,
          toolsUsed: Array.from(toolsSet),
        },
        { status: 200 },
      );
    } catch {
      // Fall through cleanly to next model in fallback chain
    }
  }

  return NextResponse.json(
    {
      reply:
        "Os provedores de IA atingiram limite temporário de requisições ou estão indisponíveis no momento. Tente novamente em instantes ou consulte os painéis quantitativos no Dashboard.",
      modelUsed: "fallback-offline",
      toolsUsed: [] as string[],
    },
    { status: 200 },
  );
}
