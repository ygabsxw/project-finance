"use client";

import { AssetClass } from "@prisma/client";
import {
  Check,
  ChevronRight,
  Coins,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { suggestAllocationTargetsAction } from "@/actions/insights";
import {
  deleteAssetAction,
  lookupAssetAction,
  updateAllocationTargetsAction,
  upsertAssetAction,
} from "@/actions/investments";
import { CryptoAnalysisView } from "@/components/crypto/crypto-analysis-view";
import { FixedIncomePanel } from "@/components/investments/fixed-income-panel";
import { QuantNewsPanel } from "@/components/investments/quant-news-panel";
import { useCurrency } from "@/components/providers/currency-provider";
import { Badge } from "@/components/ui/badge";
import { DetailDrawer } from "@/components/ui/detail-drawer";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { valueAsset, type AssetCostCurrency } from "@/lib/engines/asset-valuation";
import { ASSET_CLASS_LABELS, formatCurrency, formatPercent } from "@/lib/format";
import type {
  AllocationSuggestionResult,
  CryptoOpportunityRadarResult,
  OpportunityRadarResult,
  PortfolioNewsRadarResult,
  RiskProfile,
} from "@/lib/ai/insights";
import type { PortfolioQuantAnalysis } from "@/lib/engines/quant";
import type {
  AssetHistoryResponse,
  MarketOverviewCard,
} from "@/lib/integrations/crypto-analysis";
import type { AllMarketIndicators } from "@/lib/integrations/macro-onchain";
import { cn } from "@/lib/utils";

export interface AssetRow {
  id: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  institution: string;
  quantity: number;
  averagePrice: number;
  currentPrice: number;
  currency: string;
  costCurrency: AssetCostCurrency | null;
  costKnown: boolean;
  priceAtIso: string | null;
  isLiquid: boolean;
}

type EnrichedAssetRow = AssetRow & {
  totalNative: number;
  totalBrl: number;
  performance: ReturnType<typeof valueAsset>["performance"];
  weightPct: number;
};

export interface AllocationTargetRow {
  assetClass: AssetClass;
  targetPercentage: number;
}

export type InvestmentsTabKey = "visao" | "renda-fixa" | "acoes" | "cripto";

interface InvestmentsViewProps {
  initialTab?: InvestmentsTabKey;
  assets: AssetRow[];
  checkingCashBrl: number | null;
  valuationRate: number | null;
  usdtUsdPrice?: number | null;
  fixedIncomeIndicators: AllMarketIndicators | null;
  targets: AllocationTargetRow[];
  quantAnalysis?: PortfolioQuantAnalysis | null;
  newsRadar?: PortfolioNewsRadarResult | null;
  opportunityRadar?: OpportunityRadarResult | null;
  cryptoNewsRadar?: PortfolioNewsRadarResult | null;
  cryptoOpportunityRadar?: CryptoOpportunityRadarResult | null;
  cryptoCards?: MarketOverviewCard[];
  cryptoInitialHistory?: AssetHistoryResponse | null;
  goalLinksByAssetId?: Record<
    string,
    Array<{ goalName: string; allocationPct: number }>
  >;
}

const ALL_CLASSES = Object.values(AssetClass);

export function InvestmentsView({
  initialTab = "visao",
  assets,
  checkingCashBrl,
  valuationRate,
  usdtUsdPrice = null,
  fixedIncomeIndicators,
  targets,
  quantAnalysis = null,
  newsRadar = null,
  opportunityRadar = null,
  cryptoNewsRadar = null,
  cryptoOpportunityRadar = null,
  cryptoCards = [],
  cryptoInitialHistory = null,
  goalLinksByAssetId = {},
}: InvestmentsViewProps) {
  const router = useRouter();
  const { formatMoney, privacyMode } = useCurrency();
  const [isPending, startTransition] = useTransition();
  const [isNavigating, navigate] = useTransition();

  // AI allocation suggestion state
  const [riskProfile, setRiskProfile] = useState<RiskProfile>("MODERADO");
  const [aiSuggestion, setAiSuggestion] =
    useState<AllocationSuggestionResult | null>(null);
  const [aiSuggestPending, startAiSuggestTransition] = useTransition();
  const [aiSuggestError, setAiSuggestError] = useState<string | null>(null);

  // Asset detail drawer state (Bottom Sheet mobile / Side Sheet desktop)
  const assetDetailTrigger = useRef<HTMLElement | null>(null);
  const [detailAsset, setDetailAsset] = useState<EnrichedAssetRow | null>(null);

  // Asset dialog state
  const [assetDialogOpen, setAssetDialogOpen] = useState(false);
  const [editingAssetId, setEditingAssetId] = useState<string | undefined>();
  const [symbol, setSymbol] = useState("");
  const [name, setName] = useState("");
  const [assetClass, setAssetClass] = useState<AssetClass>(
    AssetClass.FIXED_INCOME,
  );
  const [institution, setInstitution] = useState("Inter");
  const [quantity, setQuantity] = useState("1");
  const [costCurrency, setCostCurrency] = useState<AssetCostCurrency>("BRL");
  const [assetNotice, setAssetNotice] = useState<string | null>(null);
  const [averagePrice, setAveragePrice] = useState("");
  const [currentPrice, setCurrentPrice] = useState("");
  const [assetCurrency, setAssetCurrency] = useState("BRL");
  const [isLiquid, setIsLiquid] = useState(false);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);

  // Allocation targets state
  const [targetMap, setTargetMap] = useState<Record<AssetClass, number>>(() => {
    const initial = {} as Record<AssetClass, number>;
    for (const cls of ALL_CLASSES) {
      const found = targets.find((t) => t.assetClass === cls);
      initial[cls] = found ? found.targetPercentage : 0;
    }
    return initial;
  });
  const [targetMessage, setTargetMessage] = useState<string | null>(null);
  const [contributionInput, setContributionInput] = useState("2000");

  const enrichedAssets = useMemo(() => {
    const withBrl = assets.map((asset) => {
      const value = valueAsset(asset, valuationRate, usdtUsdPrice);
      return { ...asset, ...value, totalBrl: value.totalBrl ?? Number.NaN };
    });
    const totalInvestedBrl = withBrl.reduce((s, asset) => s + asset.totalBrl, 0);
    const totalPortfolioBrl = totalInvestedBrl + (checkingCashBrl ?? Number.NaN);

    return {
      items: withBrl.map((item) => ({
        ...item,
        weightPct: totalPortfolioBrl > 0 ? (item.totalBrl / totalPortfolioBrl) * 100
          : totalPortfolioBrl === 0 ? 0 : Number.NaN,
      })),
      totalInvestedBrl,
      totalPortfolioBrl,
    };
  }, [assets, checkingCashBrl, valuationRate, usdtUsdPrice]);
  const valuationComplete = Number.isFinite(enrichedAssets.totalPortfolioBrl);

  function moneyOrUnavailable(value: number, currency = "BRL") {
    return Number.isFinite(value) ? formatMoney(value, currency) : "Indisponível";
  }

  function positionValue(asset: EnrichedAssetRow) {
    if (Number.isFinite(asset.totalBrl)) return formatMoney(asset.totalBrl);
    return asset.currentPrice > 0 ? nativeMoney(asset.totalNative, asset.currency) : "Sem cotação";
  }

  function nativeMoney(value: number, currency: string) {
    if (privacyMode) return "•••••";
    if (currency !== "BRL" && currency !== "USD") return `${value.toLocaleString("pt-BR")} ${currency}`;
    return formatCurrency(value, currency);
  }

  function costLabel(asset: AssetRow) {
    if (!asset.costKnown || !asset.costCurrency) return "Indisponível";
    return asset.averagePrice === 0 ? "Sem compra" : nativeMoney(asset.averagePrice, asset.costCurrency);
  }

  function unavailableReturn(asset: AssetRow) {
    if (!asset.costKnown) return "Sem base de custo";
    return asset.averagePrice === 0 ? "Sem custo de compra" : "Avaliação pendente";
  }

  const currentPercentageByClass = useMemo(() => {
    const totals = {} as Record<AssetClass, number>;
    for (const cls of ALL_CLASSES) {
      totals[cls] = 0;
    }
    totals[AssetClass.CASH] = checkingCashBrl ?? Number.NaN;

    for (const item of enrichedAssets.items) {
      totals[item.assetClass] += item.totalBrl;
    }

    const total = enrichedAssets.totalPortfolioBrl;
    const pcts = {} as Record<AssetClass, number>;
    for (const cls of ALL_CLASSES) {
      pcts[cls] = total > 0 ? (totals[cls] / total) * 100 : total === 0 ? 0 : Number.NaN;
    }
    return pcts;
  }, [enrichedAssets, checkingCashBrl]);

  const targetsSum = useMemo(
    () =>
      ALL_CLASSES.reduce((sum, cls) => sum + (Number(targetMap[cls]) || 0), 0),
    [targetMap],
  );

  const contributionPlan = useMemo(() => {
    const contributionBrl = Math.max(0, Number(contributionInput) || 0);
    const currentByClass = {} as Record<AssetClass, number>;
    for (const cls of ALL_CLASSES) {
      currentByClass[cls] = 0;
    }
    currentByClass[AssetClass.CASH] = checkingCashBrl ?? Number.NaN;
    for (const item of enrichedAssets.items) {
      const reserved = (goalLinksByAssetId[item.id] ?? []).reduce((sum, link) => sum + link.allocationPct, 0);
      currentByClass[item.assetClass] += item.totalBrl * Math.max(0, 1 - reserved / 100);
    }

    const availableBrl = Object.values(currentByClass).reduce((sum, value) => sum + value, 0);
    const projectedPortfolioBrl = availableBrl + contributionBrl;

    const rawRows = ALL_CLASSES.map((cls) => {
      const currentBrl = currentByClass[cls] ?? 0;
      const currentPct = availableBrl > 0 ? currentBrl / availableBrl * 100 : 0;
      const targetPct = Number(targetMap[cls]) || 0;
      const idealAfterBrl = (targetPct / 100) * projectedPortfolioBrl;
      const deficitBrl = Math.max(0, idealAfterBrl - currentBrl);

      return {
        assetClass: cls,
        currentBrl,
        currentPct,
        targetPct,
        deficitBrl,
      };
    });

    const totalDeficitBrl = rawRows.reduce((s, r) => s + r.deficitBrl, 0);

    const rows = rawRows
      .map((row) => {
        const suggestedBrl =
          contributionBrl > 0 && totalDeficitBrl > 0
            ? contributionBrl * (row.deficitBrl / totalDeficitBrl)
            : 0;
        const shareOfContributionPct =
          contributionBrl > 0 ? (suggestedBrl / contributionBrl) * 100 : 0;
        const projectedPct =
          projectedPortfolioBrl > 0
            ? ((row.currentBrl + suggestedBrl) / projectedPortfolioBrl) * 100
            : 0;

        return {
          ...row,
          suggestedBrl,
          shareOfContributionPct,
          projectedPct,
        };
      })
      .sort((a, b) => b.suggestedBrl - a.suggestedBrl);

    return {
      contributionBrl,
      projectedPortfolioBrl,
      rows,
    };
  }, [
    checkingCashBrl,
    contributionInput,
    goalLinksByAssetId,
    enrichedAssets,
    targetMap,
  ]);

  function openNewAssetModal() {
    setEditingAssetId(undefined);
    setSymbol("");
    setName("");
    setAssetClass(AssetClass.FIXED_INCOME);
    setInstitution("Inter");
    setQuantity("1");
    setAveragePrice("");
    setCostCurrency("BRL");
    setCurrentPrice("");
    setAssetCurrency("BRL");
    setIsLiquid(false);
    setAssetError(null);
    setLookupMessage(null);
    setAssetDialogOpen(true);
  }

  function openEditAssetModal(asset: AssetRow) {
    setEditingAssetId(asset.id);
    setSymbol(asset.symbol);
    setName(asset.name);
    setAssetClass(asset.assetClass);
    setInstitution(asset.institution);
    setQuantity(String(asset.quantity));
    setAveragePrice(asset.costKnown ? String(asset.averagePrice) : "");
    setCostCurrency(asset.costCurrency ?? (asset.currency === "USD" ? "USD" : "BRL"));
    setCurrentPrice(String(asset.currentPrice));
    setAssetCurrency(asset.currency);
    setIsLiquid(asset.isLiquid);
    setAssetError(null);
    setLookupMessage(null);
    setAssetDialogOpen(true);
  }

  async function handleLookupAsset() {
    const clean = symbol.trim();
    if (!clean) return;

    setIsLookingUp(true);
    setLookupMessage(null);
    setAssetError(null);

    try {
      const result = await lookupAssetAction({ symbol: clean });
      if (result.found) {
        setSymbol(result.symbol);
        if (result.name) setName(result.name);
        if (result.assetClass) setAssetClass(result.assetClass);
        if (result.currency) setAssetCurrency(result.currency);
        if (result.currentPrice !== undefined) {
          setCurrentPrice(result.currentPrice.toFixed(2));
        }
        setLookupMessage(
          "Cotação e dados preenchidos! Informe sua quantidade e preço médio.",
        );
      } else {
        setLookupMessage(
          "Ticker não encontrado automaticamente. Preencha os campos manualmente.",
        );
      }
    } catch {
      setLookupMessage("Não foi possível consultar a cotação agora.");
    } finally {
      setIsLookingUp(false);
    }
  }

  function handleSaveAsset(e: React.FormEvent) {
    e.preventDefault();
    setAssetError(null);

    startTransition(async () => {
      try {
        const result = await upsertAssetAction({
          id: editingAssetId,
          symbol,
          name,
          assetClass,
          institution,
          quantity: Number(quantity),
          averagePrice: averagePrice.trim() ? Number(averagePrice) : null,
          costCurrency: averagePrice.trim() ? costCurrency : null,
          currentPrice: Number(currentPrice),
          currency: assetCurrency,
          isLiquid,
        });
        setAssetDialogOpen(false);
        setAssetNotice(result.snapshotPending ? "Ativo salvo. A atualização do patrimônio está pendente." : null);
        router.refresh();
      } catch (err) {
        setAssetError(
          err instanceof Error ? err.message : "Erro ao salvar ativo.",
        );
      }
    });
  }

  function handleDeleteAsset(id: string) {
    startTransition(async () => {
      try {
        const result = await deleteAssetAction({ id });
        setAssetNotice(result.snapshotPending ? "Ativo arquivado. Atualização do patrimônio pendente." : "Ativo arquivado.");
        router.refresh();
      } catch {
        setAssetNotice("Não foi possível arquivar o ativo.");
      }
    });
  }

  function handleSaveTargets() {
    setTargetMessage(null);
    startTransition(async () => {
      try {
        await updateAllocationTargetsAction(
          ALL_CLASSES.map((cls) => ({
            assetClass: cls,
            targetPercentage: Number(targetMap[cls]) || 0,
          })),
        );
        setTargetMessage("Metas de alocação salvas com sucesso.");
        router.refresh();
      } catch (err) {
        setTargetMessage(
          err instanceof Error ? err.message : "Erro ao salvar metas.",
        );
      }
    });
  }

  function handleSuggestAllocation() {
    setAiSuggestError(null);
    startAiSuggestTransition(async () => {
      try {
        const result = await suggestAllocationTargetsAction({
          riskProfile,
        });
        setAiSuggestion(result);
      } catch {
        setAiSuggestError(
          "Não foi possível gerar a sugestão de metas agora.",
        );
      }
    });
  }

  function handleApplyAiSuggestion() {
    if (!aiSuggestion) return;
    setTargetMap({ ...aiSuggestion.targets });
    setTargetMessage(
      "Sugestão aplicada nos sliders abaixo! Revise os percentuais e clique em Salvar Metas.",
    );
  }

  function renderAssetsTable(filterClasses?: AssetClass[]) {
    const rows = filterClasses
      ? enrichedAssets.items.filter((a) => filterClasses.includes(a.assetClass))
      : enrichedAssets.items;

    return (
      <Card>
        <CardContent className="p-0">
          {/* Mobile Minimalist List (Kubera/Finary style — tap row for Bottom Sheet) */}
          <div className="divide-y divide-border/60 md:hidden">
            {rows.length > 0 ? (
              rows.map((asset) => {
                const isPositive = (asset.performance?.profit ?? 0) >= 0;
                return (
                  <button
                    key={`m-${asset.id}`}
                    type="button"
                    onClick={(event) => {
                      assetDetailTrigger.current = event.currentTarget;
                      setDetailAsset(asset);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-secondary/40 active:bg-secondary/60"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="min-w-0 break-all text-sm font-semibold tracking-tight">
                          {asset.symbol}
                        </span>
                        <Badge
                          variant="secondary"
                          className="shrink-0 text-[10px] font-normal"
                        >
                          {ASSET_CLASS_LABELS[asset.assetClass]}
                        </Badge>
                        {asset.isLiquid ? (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold"
                            title="Liquidez diária"
                          />
                        ) : null}
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {asset.name} • {asset.institution}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        <div className="text-sm font-semibold tabular-nums">
                          {positionValue(asset)}
                        </div>
                        <div
                          className={cn(
                            "text-[11px] font-medium tabular-nums",
                            !asset.performance ? "text-muted-foreground" : isPositive ? "text-emerald-500" : "text-rose-500",
                          )}
                        >
                          {asset.performance && isPositive ? "+" : ""}
                          {asset.performance ? formatPercent(asset.performance.returnPct) : unavailableReturn(asset)}
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground/50" />
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="py-10 text-center text-xs text-muted-foreground">
                Nenhum ativo cadastrado nesta categoria.
              </div>
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-2.5">Ativo</TableHead>
                  <TableHead className="px-2.5">Classe</TableHead>
                  <TableHead className="hidden px-2.5 lg:table-cell">
                    Instituição
                  </TableHead>
                  <TableHead className="px-2.5 text-right">Qtd.</TableHead>
                  <TableHead className="hidden px-2.5 text-right md:table-cell">
                    Preço Médio
                  </TableHead>
                  <TableHead className="px-2.5 text-right">Preço Atual</TableHead>
                  <TableHead className="px-2.5 text-right">Posição</TableHead>
                  <TableHead className="px-2.5 text-right">Rentabilidade</TableHead>
                  <TableHead className="px-2.5 text-right">Peso</TableHead>
                  <TableHead className="px-2.5 text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length > 0 ? (
                  rows.map((asset) => {
                    const isPositive = (asset.performance?.profit ?? 0) >= 0;
                    return (
                      <TableRow
                        key={asset.id}
                        onClick={(event) => {
                          assetDetailTrigger.current = event.currentTarget;
                          setDetailAsset(asset);
                        }}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                          event.preventDefault();
                          assetDetailTrigger.current = event.currentTarget;
                          setDetailAsset(asset);
                        }}
                        aria-label={`Detalhes de ${asset.symbol}`}
                        tabIndex={0}
                        className="cursor-pointer transition-colors duration-150 hover:bg-secondary/40"
                      >
                        <TableCell className="max-w-[165px] px-2.5 sm:max-w-[205px]">
                          <div
                            className="truncate font-medium"
                            title={asset.symbol}
                          >
                            {asset.symbol}
                          </div>
                          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                            <span className="truncate" title={asset.name}>
                              {asset.name}
                            </span>
                            {asset.isLiquid ? (
                              <Badge
                                variant="outline"
                                className="shrink-0 border-gold/40 text-[10px] text-gold"
                              >
                                Liquidez
                              </Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className="px-2.5">
                          <Badge variant="secondary">
                            {ASSET_CLASS_LABELS[asset.assetClass]}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden px-2.5 text-sm lg:table-cell">
                          {asset.institution}
                        </TableCell>
                        <TableCell className="px-2.5 text-right font-mono text-xs tabular-nums">
                          {asset.quantity.toLocaleString("pt-BR", {
                            maximumFractionDigits: 8,
                          })}
                        </TableCell>
                        <TableCell className="hidden px-2.5 text-right text-sm tabular-nums md:table-cell">
                          {costLabel(asset)}
                        </TableCell>
                        <TableCell className="px-2.5 text-right text-sm tabular-nums">
                          {asset.currentPrice > 0 ? nativeMoney(asset.currentPrice, asset.currency) : "Indisponível"}
                        </TableCell>
                        <TableCell className="px-2.5 text-right font-semibold tabular-nums">
                          {positionValue(asset)}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "px-2.5 text-right text-sm font-medium tabular-nums",
                            !asset.performance ? "text-muted-foreground" : isPositive ? "text-emerald-500" : "text-rose-500",
                          )}
                        >
                          <div>
                            {asset.performance && isPositive ? "+" : ""}
                            {asset.performance ? nativeMoney(asset.performance.profit, asset.performance.currency) : "—"}
                          </div>
                          <div className="text-xs">
                            {asset.performance && isPositive ? "+" : ""}
                            {asset.performance ? formatPercent(asset.performance.returnPct) : unavailableReturn(asset)}
                          </div>
                        </TableCell>
                        <TableCell className="px-2.5 text-right text-sm tabular-nums">
                          {Number.isFinite(asset.weightPct) ? formatPercent(asset.weightPct) : "—"}
                        </TableCell>
                        <TableCell
                          className="px-2.5 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex justify-end gap-1">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              onClick={() => openEditAssetModal(asset)}
                              aria-label="Editar ativo"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              disabled={isPending}
                              onClick={() => handleDeleteAsset(asset.id)}
                              aria-label="Arquivar ativo"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-destructive" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={10}
                      className="h-24 text-center text-muted-foreground"
                    >
                      Nenhum ativo cadastrado nesta categoria.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Carteira</h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            Posições: {moneyOrUnavailable(enrichedAssets.totalInvestedBrl)} •
            Ativos brutos com caixa pessoal: {moneyOrUnavailable(enrichedAssets.totalPortfolioBrl)}
          </p>
        </div>

        <Button type="button" onClick={openNewAssetModal}>
          <Plus className="mr-2 h-4 w-4" />
          Adicionar Ativo
        </Button>
      </div>

      {assetNotice && <p role="status" className="text-sm text-muted-foreground">{assetNotice}</p>}
      {!valuationComplete && <p role="status" className="text-sm text-muted-foreground">A avaliação em reais depende de cotações válidas para todos os ativos e moedas.</p>}
      {isNavigating && <p role="status" className="text-sm text-muted-foreground">Carregando aba…</p>}

      {/* Unified 4-Tab Workspace */}
      <Tabs
        value={initialTab}
        onValueChange={(tab) => navigate(() => router.replace(`/investimentos?tab=${tab}`, { scroll: false }))}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:inline-flex sm:w-fit">
          <TabsTrigger value="visao" className="text-xs sm:text-sm">
            <span className="sm:hidden">Visão Geral</span>
            <span className="hidden sm:inline">Visão Geral &amp; Alocação</span>
          </TabsTrigger>
          <TabsTrigger value="renda-fixa" className="text-xs sm:text-sm">
            Renda Fixa
          </TabsTrigger>
          <TabsTrigger value="acoes" className="text-xs sm:text-sm">
            <span className="sm:hidden">Ações &amp; FIIs</span>
            <span className="hidden sm:inline">Ações, FIIs &amp; Exterior</span>
          </TabsTrigger>
          <TabsTrigger value="cripto" className="text-xs sm:text-sm">
            Cripto
          </TabsTrigger>
        </TabsList>

        <TabsContent value="visao" className="space-y-6">
          {renderAssetsTable()}

          {/* Monthly Contribution Simulator */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Coins className="h-4 w-4 text-gold" />
                  Simulador de Aporte Mensal (&ldquo;Onde investir hoje&rdquo;)
                </CardTitle>
                <CardDescription>
                  Calcula onde alocar o novo aporte em BRL para aproximar sua
                  carteira disponível das metas de alocação. As parcelas já vinculadas a objetivos ficam reservadas.
                </CardDescription>
              </div>
              <div className="w-full space-y-1 sm:w-52">
                <label className="text-xs font-medium text-muted-foreground">
                  Valor do Aporte (BRL)
                </label>
                <Input
                  type="number"
                  min={0}
                  step={100}
                  aria-label="Valor do aporte em reais"
                  value={contributionInput}
                  onChange={(e) => setContributionInput(e.target.value)}
                  className="text-base tabular-nums sm:text-sm"
                />
              </div>
            </CardHeader>

            <CardContent className="space-y-3">
              {Math.abs(targetsSum - 100) > 0.01 ? (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  Suas metas abaixo somam {targetsSum.toFixed(1)}%. Ajuste para
                  100% para obter um rebalanceamento exato.
                </div>
              ) : null}

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {!valuationComplete && <p className="text-sm text-muted-foreground">Simulação indisponível sem avaliação completa da carteira.</p>}
                {valuationComplete && contributionPlan.rows.map((row) => {
                  const hasContribution = row.suggestedBrl >= 1;
                  return (
                    <div
                      key={row.assetClass}
                      className={cn(
                        "flex flex-col justify-between gap-2 rounded-lg border p-3.5 transition-colors duration-150",
                        hasContribution
                          ? "border-gold/35 bg-gold/5"
                          : "bg-card opacity-80",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">
                          {ASSET_CLASS_LABELS[row.assetClass]}
                        </span>
                        <Badge
                          variant={hasContribution ? "default" : "outline"}
                          className="text-[10px] tabular-nums"
                        >
                          {hasContribution
                            ? `${row.shareOfContributionPct.toFixed(0)}% do aporte`
                            : "Aguardar"}
                        </Badge>
                      </div>

                      <div className="text-lg font-bold tabular-nums text-foreground">
                        {formatMoney(row.suggestedBrl, "BRL")}
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                        <span>
                          Atual: {row.currentPct.toFixed(1)}% → Pós:{" "}
                          {row.projectedPct.toFixed(1)}%
                        </span>
                        <span>Meta: {row.targetPct.toFixed(0)}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {!quantAnalysis && <Button type="button" variant="outline" onClick={() => navigate(() => router.replace("/investimentos?tab=visao&analise=risco", { scroll: false }))} disabled={isNavigating}>Calcular risco da carteira</Button>}
          {quantAnalysis && <QuantNewsPanel
            quantAnalysis={quantAnalysis}
            newsRadar={newsRadar}
            opportunityRadar={opportunityRadar}
            mode="risk_only"
          />}

          {/* AI Allocation Advisor Card */}
          <Card className="border-gold/30 bg-gold/5">
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Sparkles className="h-4 w-4 text-gold" />
                  Sugestão de Alocação por IA & Macro
                </CardTitle>
                <CardDescription>
                  Combina seu perfil de risco com Selic/Juro Real e ciclo
                  cripto para sugerir metas equilibradas somando 100%.
                </CardDescription>
              </div>
              {aiSuggestion ? (
                <Badge variant="outline" className="w-fit text-[10px]">
                  {aiSuggestion.modelUsed}
                </Badge>
              ) : null}
            </CardHeader>

            <CardContent className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Perfil de risco</label>
                  <Select
                    value={riskProfile}
                    onValueChange={(v) => setRiskProfile(v as RiskProfile)}
                  >
                    <SelectTrigger className="w-44">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="CONSERVADOR">Conservador</SelectItem>
                      <SelectItem value="MODERADO">Moderado</SelectItem>
                      <SelectItem value="ARROJADO">Arrojado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSuggestAllocation}
                  disabled={aiSuggestPending}
                >
                  {aiSuggestPending ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="mr-1.5 h-4 w-4 text-gold" />
                  )}
                  {aiSuggestPending ? "Calculando..." : "Sugerir Metas com IA"}
                </Button>
              </div>

              {aiSuggestError ? (
                <div className="text-xs text-destructive">{aiSuggestError}</div>
              ) : null}

              {aiSuggestion ? (
                <div className="space-y-3 rounded-lg border bg-background p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {aiSuggestion.summary}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleApplyAiSuggestion}
                    >
                      <Check className="mr-1.5 h-3.5 w-3.5" />
                      Aplicar Sugestão nos Sliders
                    </Button>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {ALL_CLASSES.map((cls) => (
                      <div
                        key={cls}
                        className="rounded-md border p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between font-semibold">
                          <span>{ASSET_CLASS_LABELS[cls]}</span>
                          <Badge variant="secondary">
                            {aiSuggestion.targets[cls]}%
                          </Badge>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {aiSuggestion.rationaleByClass[cls]}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Allocation Targets Configurator */}
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">
                  Metas de Alocação por Classe
                </CardTitle>
                <CardDescription>
                  Ajuste os percentuais-alvo somando exatamente 100% para
                  orientar os próximos aportes.
                </CardDescription>
              </div>
              <Badge
                variant={
                  Math.abs(targetsSum - 100) <= 0.01
                    ? "secondary"
                    : "destructive"
                }
              >
                Soma atual: {targetsSum.toFixed(1)}%
              </Badge>
            </CardHeader>

            <CardContent className="space-y-5">
              {targetMessage ? (
                <div className="rounded-md border px-3 py-2 text-sm">
                  {targetMessage}
                </div>
              ) : null}

              <div className="grid gap-5 md:grid-cols-2">
                {ALL_CLASSES.map((cls) => {
                  const currentPct = currentPercentageByClass[cls] ?? 0;
                  const targetPct = targetMap[cls] ?? 0;
                  const diff = targetPct - currentPct;

                  return (
                    <div key={cls} className="space-y-2 rounded-lg border p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">
                          {ASSET_CLASS_LABELS[cls]}
                        </span>
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-muted-foreground">
                            Atual: {valuationComplete ? `${currentPct.toFixed(1)}%` : "—"}
                          </span>
                          <span
                            className={cn(
                              "font-medium",
                              diff > 2
                                ? "text-amber-600"
                                : diff < -2
                                  ? "text-blue-600"
                                  : "text-emerald-600",
                            )}
                          >
                            {valuationComplete ? `(${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%)` : null}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <Slider
                          value={[targetPct]}
                          min={0}
                          max={100}
                          step={1}
                          onValueChange={(values) =>
                            setTargetMap((prev) => ({
                              ...prev,
                              [cls]: values[0] ?? 0,
                            }))
                          }
                          className="flex-1"
                        />
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          step="0.5"
                          value={targetPct}
                          onChange={(e) =>
                            setTargetMap((prev) => ({
                              ...prev,
                              [cls]: Number(e.target.value),
                            }))
                          }
                          className="h-8 w-20 text-right text-xs"
                        />
                      </div>

                      <Progress
                        value={valuationComplete ? Math.min(100, currentPct) : 0}
                        className="h-1.5"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <Button
                  type="button"
                  onClick={handleSaveTargets}
                  disabled={isPending || Math.abs(targetsSum - 100) > 0.01}
                >
                  <Save className="mr-2 h-4 w-4" />
                  {isPending ? "Salvando..." : "Salvar Metas"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="renda-fixa" className="space-y-6">
          {renderAssetsTable([AssetClass.FIXED_INCOME])}
          <FixedIncomePanel indicators={fixedIncomeIndicators} />
        </TabsContent>

        <TabsContent value="acoes" className="space-y-6">
          {renderAssetsTable([
            AssetClass.BR_STOCK,
            AssetClass.FII,
            AssetClass.US_STOCK,
          ])}
          <QuantNewsPanel
            quantAnalysis={quantAnalysis}
            newsRadar={newsRadar}
            opportunityRadar={opportunityRadar}
            mode="equities_only"
          />
        </TabsContent>

        <TabsContent value="cripto" className="space-y-6">
          {renderAssetsTable([AssetClass.CRYPTO])}
          <CryptoAnalysisView
            initialCards={cryptoCards}
            initialHistory={cryptoInitialHistory}
            indicators={quantAnalysis?.indicators ?? null}
            cryptoQuant={quantAnalysis?.cryptoQuant ?? null}
            cryptoScores={quantAnalysis?.cryptoScores ?? []}
            weightedCryptoScore={quantAnalysis?.weightedCryptoScore ?? null}
            cryptoNewsRadar={cryptoNewsRadar}
            cryptoOpportunityRadar={cryptoOpportunityRadar}
          />
        </TabsContent>
      </Tabs>

      {/* Asset Modal */}
      <Dialog open={assetDialogOpen} onOpenChange={setAssetDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingAssetId ? "Editar Ativo" : "Adicionar Novo Ativo"}
            </DialogTitle>
            <DialogDescription>
              Cadastre ou atualize posições manuais de Renda Fixa, Ações, FIIs,
              Exterior ou Cripto.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveAsset} className="space-y-3">
            {assetError ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {assetError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Código / Ticker</label>
                <div className="flex gap-1.5">
                  <Input
                    value={symbol}
                    onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                    onBlur={() => {
                      if (
                        !editingAssetId &&
                        symbol.trim().length >= 3 &&
                        (!name.trim() || !currentPrice.trim())
                      ) {
                        void handleLookupAsset();
                      }
                    }}
                    placeholder="Ex: BBDC4, VOO, BTC"
                    required
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => void handleLookupAsset()}
                    disabled={isLookingUp || !symbol.trim()}
                    title="Buscar nome e cotação atual"
                    aria-label="Buscar ticker"
                  >
                    {isLookingUp ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Instituição</label>
                <Input
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder="Ex: XP, Inter, Itaú, Binance"
                  required
                />
              </div>
            </div>

            {lookupMessage ? (
              <div className="rounded-md bg-muted px-3 py-1.5 text-xs text-muted-foreground">
                {lookupMessage}
              </div>
            ) : null}

            <div className="space-y-1">
              <label className="text-xs font-medium">Nome do Ativo</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Tesouro Selic 2029"
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Classe</label>
                <Select
                  value={assetClass}
                  onValueChange={(v) => setAssetClass(v as AssetClass)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALL_CLASSES.map((cls) => (
                      <SelectItem key={cls} value={cls}>
                        {ASSET_CLASS_LABELS[cls]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="asset-quote-currency" className="text-xs font-medium">Moeda da cotação</label>
                <Select
                  value={assetCurrency}
                  onValueChange={setAssetCurrency}
                >
                  <SelectTrigger id="asset-quote-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BRL">BRL (R$)</SelectItem>
                    <SelectItem value="USD">USD ($)</SelectItem>
                    {assetCurrency !== "USD" && assetCurrency !== "BRL" && <SelectItem value={assetCurrency}>{assetCurrency}</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Quantidade</label>
                <Input
                  type="number"
                  step="0.00000001"
                  min="0"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="asset-average-price">Custo unitário (opcional)</label>
                <Input
                  type="number"
                  step="0.0001"
                  min="0"
                  id="asset-average-price"
                  value={averagePrice}
                  placeholder="Desconhecido"
                  onChange={(e) => setAveragePrice(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Preço Atual</label>
                <Input
                  type="number"
                  step="0.0001"
                  min="0"
                  value={currentPrice}
                  onChange={(e) => setCurrentPrice(e.target.value)}
                  required
                />
              </div>
            </div>

            {averagePrice.trim() && (
              <label className="flex flex-wrap items-center gap-2 text-sm">
                Moeda do custo
                <select className="h-9 rounded-md border border-input bg-background px-2" value={costCurrency} onChange={(event) => setCostCurrency(event.target.value as AssetCostCurrency)}>
                  <option value="BRL">BRL</option>
                  <option value="USD">USD</option>
                  <option value="USDT">USDT</option>
                </select>
              </label>
            )}
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={isLiquid}
                onChange={(e) => setIsLiquid(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              Liquidez diária (entra no cálculo da Reserva de Emergência)
            </label>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAssetDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : "Salvar Ativo"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Asset Detail Drawer — Bottom Sheet (Mobile) / Side Sheet (Desktop) */}
      {detailAsset ? (
        <DetailDrawer title={`Detalhes do ativo ${detailAsset.symbol}`} onClose={() => setDetailAsset(null)}
          restoreFocus={() => assetDetailTrigger.current?.focus()}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold tracking-tight">
                    {detailAsset.symbol}
                  </h2>
                  <Badge variant="secondary" className="text-[11px]">
                    {ASSET_CLASS_LABELS[detailAsset.assetClass]}
                  </Badge>
                  {detailAsset.isLiquid ? (
                    <Badge
                      variant="outline"
                      className="border-gold/40 text-[10px] text-gold"
                    >
                      Liquidez Diária
                    </Badge>
                  ) : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {detailAsset.name}
                </p>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={() => setDetailAsset(null)}
                aria-label="Fechar detalhes"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {/* Prominent Valuation */}
            <div className="mt-5 rounded-xl border border-border/80 bg-secondary/40 p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Posição Atual
              </p>
              <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {positionValue(detailAsset)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {detailAsset.performance
                  ? `${nativeMoney(detailAsset.performance.profit, detailAsset.performance.currency)} (${formatPercent(detailAsset.performance.returnPct)}) de resultado`
                  : unavailableReturn(detailAsset)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {detailAsset.priceAtIso
                  ? `Preço atualizado em ${new Date(detailAsset.priceAtIso).toLocaleDateString("pt-BR", { timeZone: "UTC" })}`
                  : "Data da cotação indisponível"}
              </p>

            </div>

            {/* Metadata Grid */}
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-[11px] text-muted-foreground">
                  Instituição
                </div>
                <div className="mt-0.5 truncate font-medium">
                  {detailAsset.institution}
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-[11px] text-muted-foreground">
                  Peso na Carteira
                </div>
                <div className="mt-0.5 font-medium tabular-nums">
                  {Number.isFinite(detailAsset.weightPct) ? formatPercent(detailAsset.weightPct) : "—"}
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-[11px] text-muted-foreground">
                  Quantidade
                </div>
                <div className="mt-0.5 font-mono text-xs font-medium tabular-nums">
                  {detailAsset.quantity.toLocaleString("pt-BR", {
                    maximumFractionDigits: 8,
                  })}
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-[11px] text-muted-foreground">
                  Moeda Base
                </div>
                <div className="mt-0.5 font-medium">{detailAsset.currency}</div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-[11px] text-muted-foreground">
                  Preço Médio
                </div>
                <div className="mt-0.5 font-medium tabular-nums">
                  {costLabel(detailAsset)}
                </div>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <div className="text-[11px] text-muted-foreground">
                  Preço Atual
                </div>
                <div className="mt-0.5 font-medium tabular-nums">
                  {detailAsset.currentPrice > 0 ? nativeMoney(detailAsset.currentPrice, detailAsset.currency) : "Indisponível"}
                </div>
              </div>
            </div>

            {/* Earmarked Goals (if any) */}
            {(goalLinksByAssetId[detailAsset.id]?.length ?? 0) > 0 ? (
              <div className="mt-4 rounded-xl border border-gold/25 bg-gold/5 p-3 text-xs">
                <div className="font-medium text-gold">
                  Vinculado a Metas Financeiras
                </div>
                <div className="mt-1 space-y-0.5 text-muted-foreground tabular-nums">
                  {goalLinksByAssetId[detailAsset.id].map((item, idx) => (
                    <div key={`${item.goalName}-${idx}`}>
                      • {item.goalName} ({item.allocationPct.toFixed(0)}%)
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Actions */}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                className="flex-1"
                onClick={() => {
                  const target = detailAsset;
                  setDetailAsset(null);
                  openEditAssetModal(target);
                }}
              >
                <Pencil className="mr-2 h-4 w-4" />
                Editar Ativo
              </Button>
              <Button
                type="button"
                variant="outline"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={isPending}
                onClick={() => {
                  const targetId = detailAsset.id;
                  setDetailAsset(null);
                  handleDeleteAsset(targetId);
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Arquivar
              </Button>
            </div>
        </DetailDrawer>
      ) : null}
    </div>
  );
}
