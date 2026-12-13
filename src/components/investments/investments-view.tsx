"use client";

import { AssetClass } from "@prisma/client";
import {
  Check,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { suggestAllocationTargetsAction } from "@/actions/insights";
import {
  deleteAssetAction,
  lookupAssetAction,
  updateAllocationTargetsAction,
  upsertAssetAction,
} from "@/actions/investments";
import { CryptoAnalysisView } from "@/components/crypto/crypto-analysis-view";
import { QuantNewsPanel } from "@/components/investments/quant-news-panel";
import { useCurrency } from "@/components/providers/currency-provider";
import { Badge } from "@/components/ui/badge";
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
import { ASSET_CLASS_LABELS, formatPercent } from "@/lib/format";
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
  currency: "BRL" | "USD";
  isLiquid: boolean;
}

export interface AllocationTargetRow {
  assetClass: AssetClass;
  targetPercentage: number;
}

export type InvestmentsTabKey = "carteira" | "alocacao" | "quant" | "cripto";

interface InvestmentsViewProps {
  initialTab?: InvestmentsTabKey;
  assets: AssetRow[];
  checkingCashBrl: number;
  targets: AllocationTargetRow[];
  quantAnalysis?: PortfolioQuantAnalysis | null;
  newsRadar?: PortfolioNewsRadarResult | null;
  opportunityRadar?: OpportunityRadarResult | null;
  cryptoNewsRadar?: PortfolioNewsRadarResult | null;
  cryptoOpportunityRadar?: CryptoOpportunityRadarResult | null;
  cryptoCards?: MarketOverviewCard[];
  cryptoInitialHistory?: AssetHistoryResponse | null;
}

const ALL_CLASSES = Object.values(AssetClass);

export function InvestmentsView({
  initialTab = "carteira",
  assets,
  checkingCashBrl,
  targets,
  quantAnalysis = null,
  newsRadar = null,
  opportunityRadar = null,
  cryptoNewsRadar = null,
  cryptoOpportunityRadar = null,
  cryptoCards = [],
  cryptoInitialHistory = null,
}: InvestmentsViewProps) {
  const router = useRouter();
  const { usdBrlRate, formatMoney } = useCurrency();
  const [isPending, startTransition] = useTransition();
  const [activeTab, setActiveTab] = useState<InvestmentsTabKey>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // AI allocation suggestion state
  const [riskProfile, setRiskProfile] = useState<RiskProfile>("MODERADO");
  const [goalNote, setGoalNote] = useState("");
  const [aiSuggestion, setAiSuggestion] =
    useState<AllocationSuggestionResult | null>(null);
  const [aiSuggestPending, startAiSuggestTransition] = useTransition();
  const [aiSuggestError, setAiSuggestError] = useState<string | null>(null);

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
  const [averagePrice, setAveragePrice] = useState("");
  const [currentPrice, setCurrentPrice] = useState("");
  const [assetCurrency, setAssetCurrency] = useState<"BRL" | "USD">("BRL");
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

  const enrichedAssets = useMemo(() => {
    const withBrl = assets.map((asset) => {
      const totalNative = asset.quantity * asset.currentPrice;
      const costNative = asset.quantity * asset.averagePrice;
      const totalBrl =
        asset.currency === "USD" ? totalNative * usdBrlRate : totalNative;
      const costBrl =
        asset.currency === "USD" ? costNative * usdBrlRate : costNative;
      const profitBrl = totalBrl - costBrl;
      const profitPct = costBrl > 0 ? (profitBrl / costBrl) * 100 : 0;

      return {
        ...asset,
        totalNative,
        totalBrl,
        profitBrl,
        profitPct,
      };
    });

    const totalInvestedBrl = withBrl.reduce((s, a) => s + a.totalBrl, 0);
    const totalPortfolioBrl = totalInvestedBrl + checkingCashBrl;

    return {
      items: withBrl.map((item) => ({
        ...item,
        weightPct:
          totalPortfolioBrl > 0 ? (item.totalBrl / totalPortfolioBrl) * 100 : 0,
      })),
      totalInvestedBrl,
      totalPortfolioBrl,
    };
  }, [assets, checkingCashBrl, usdBrlRate]);

  const currentPercentageByClass = useMemo(() => {
    const totals = {} as Record<AssetClass, number>;
    for (const cls of ALL_CLASSES) {
      totals[cls] = 0;
    }
    totals[AssetClass.CASH] = checkingCashBrl;

    for (const item of enrichedAssets.items) {
      totals[item.assetClass] += item.totalBrl;
    }

    const total = enrichedAssets.totalPortfolioBrl;
    const pcts = {} as Record<AssetClass, number>;
    for (const cls of ALL_CLASSES) {
      pcts[cls] = total > 0 ? (totals[cls] / total) * 100 : 0;
    }
    return pcts;
  }, [enrichedAssets, checkingCashBrl]);

  const targetsSum = useMemo(
    () =>
      ALL_CLASSES.reduce((sum, cls) => sum + (Number(targetMap[cls]) || 0), 0),
    [targetMap],
  );

  function openNewAssetModal() {
    setEditingAssetId(undefined);
    setSymbol("");
    setName("");
    setAssetClass(AssetClass.FIXED_INCOME);
    setInstitution("Inter");
    setQuantity("1");
    setAveragePrice("");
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
    setAveragePrice(String(asset.averagePrice));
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
        await upsertAssetAction({
          id: editingAssetId,
          symbol,
          name,
          assetClass,
          institution,
          quantity: Number(quantity),
          averagePrice: Number(averagePrice),
          currentPrice: Number(currentPrice),
          currency: assetCurrency,
          isLiquid,
        });
        setAssetDialogOpen(false);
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
      await deleteAssetAction({ id });
      router.refresh();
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
          goalNote: goalNote.trim() || undefined,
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
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Ativo</TableHead>
                  <TableHead>Classe</TableHead>
                  <TableHead>Instituição</TableHead>
                  <TableHead className="text-right">Qtd.</TableHead>
                  <TableHead className="text-right">Preço Médio</TableHead>
                  <TableHead className="text-right">Preço Atual</TableHead>
                  <TableHead className="text-right">Posição</TableHead>
                  <TableHead className="text-right">Rentabilidade</TableHead>
                  <TableHead className="text-right">Peso</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length > 0 ? (
                  rows.map((asset) => {
                    const isPositive = asset.profitBrl >= 0;
                    return (
                      <TableRow key={asset.id}>
                        <TableCell>
                          <div className="font-medium">{asset.symbol}</div>
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span>{asset.name}</span>
                            {asset.isLiquid ? (
                              <Badge variant="outline" className="text-[10px]">
                                Liquidez
                              </Badge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">
                            {ASSET_CLASS_LABELS[asset.assetClass]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">
                          {asset.institution}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {asset.quantity.toLocaleString("pt-BR", {
                            maximumFractionDigits: 6,
                          })}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {formatMoney(asset.averagePrice, asset.currency)}
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {formatMoney(asset.currentPrice, asset.currency)}
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {formatMoney(asset.totalBrl, "BRL")}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right text-sm font-medium",
                            isPositive ? "text-emerald-600" : "text-rose-600",
                          )}
                        >
                          <div>
                            {isPositive ? "+" : ""}
                            {formatMoney(asset.profitBrl, "BRL")}
                          </div>
                          <div className="text-xs">
                            {isPositive ? "+" : ""}
                            {formatPercent(asset.profitPct)}
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-sm">
                          {formatPercent(asset.weightPct)}
                        </TableCell>
                        <TableCell className="text-right">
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
                              aria-label="Excluir ativo"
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
          <h1 className="text-2xl font-semibold tracking-tight">
            Investimentos & Mercado Cripto
          </h1>
          <p className="text-sm text-muted-foreground">
            Total investido: {formatMoney(enrichedAssets.totalInvestedBrl)} •
            Patrimônio com caixa: {formatMoney(enrichedAssets.totalPortfolioBrl)}
          </p>
        </div>

        <Button type="button" onClick={openNewAssetModal}>
          <Plus className="mr-2 h-4 w-4" />
          Adicionar Ativo
        </Button>
      </div>

      {/* Unified 4-Tab Workspace */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as InvestmentsTabKey)}
        className="space-y-6"
      >
        <TabsList className="flex h-auto flex-wrap justify-start">
          <TabsTrigger value="carteira">Posições & Carteira</TabsTrigger>
          <TabsTrigger value="alocacao">Alocação & Metas (IA)</TabsTrigger>
          <TabsTrigger value="quant">Quantitativo & Radar</TabsTrigger>
          <TabsTrigger value="cripto">Mercado Cripto & Câmbio</TabsTrigger>
        </TabsList>

        <TabsContent value="carteira" className="space-y-4">
          <Tabs defaultValue="overview" className="space-y-4">
            <TabsList className="flex h-auto flex-wrap justify-start">
              <TabsTrigger value="overview">Visão Geral</TabsTrigger>
              <TabsTrigger value="fixed_income">Renda Fixa</TabsTrigger>
              <TabsTrigger value="br_equities">Ações & FIIs</TabsTrigger>
              <TabsTrigger value="us">Exterior</TabsTrigger>
              <TabsTrigger value="crypto">Cripto</TabsTrigger>
            </TabsList>

            <TabsContent value="overview">{renderAssetsTable()}</TabsContent>
            <TabsContent value="fixed_income">
              {renderAssetsTable([AssetClass.FIXED_INCOME])}
            </TabsContent>
            <TabsContent value="br_equities">
              {renderAssetsTable([AssetClass.BR_STOCK, AssetClass.FII])}
            </TabsContent>
            <TabsContent value="us">
              {renderAssetsTable([AssetClass.US_STOCK])}
            </TabsContent>
            <TabsContent value="crypto">
              {renderAssetsTable([AssetClass.CRYPTO])}
            </TabsContent>
          </Tabs>
        </TabsContent>

        <TabsContent value="alocacao" className="space-y-6">
          {/* AI Allocation Advisor Card */}
          <Card className="border-emerald-500/30 bg-emerald-500/5">
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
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

                <div className="flex-1 space-y-1">
                  <label className="text-xs font-medium">
                    Objetivo (opcional)
                  </label>
                  <Input
                    value={goalNote}
                    onChange={(e) => setGoalNote(e.target.value)}
                    placeholder="Ex.: equilibrar renda fixa no Brasil com dólar e BTC..."
                    maxLength={200}
                  />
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
                    <Sparkles className="mr-1.5 h-4 w-4 text-emerald-600" />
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
                            Atual: {currentPct.toFixed(1)}%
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
                            ({diff >= 0 ? "+" : ""}
                            {diff.toFixed(1)}%)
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
                        value={Math.min(100, currentPct)}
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

        <TabsContent value="quant" className="space-y-6">
          <QuantNewsPanel
            quantAnalysis={quantAnalysis}
            newsRadar={newsRadar}
            opportunityRadar={opportunityRadar}
          />
        </TabsContent>

        <TabsContent value="cripto" className="space-y-6">
          {cryptoInitialHistory ? (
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
          ) : (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                Dados de mercado cripto indisponíveis no momento. Recarregue a
                página para tentar novamente.
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* Asset Modal */}
      <Dialog open={assetDialogOpen} onOpenChange={setAssetDialogOpen}>
        <DialogContent>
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
                <label className="text-xs font-medium">Moeda</label>
                <Select
                  value={assetCurrency}
                  onValueChange={(v) => setAssetCurrency(v as "BRL" | "USD")}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BRL">BRL (R$)</SelectItem>
                    <SelectItem value="USD">USD ($)</SelectItem>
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
                <label className="text-xs font-medium">Preço Médio</label>
                <Input
                  type="number"
                  step="0.0001"
                  min="0"
                  value={averagePrice}
                  onChange={(e) => setAveragePrice(e.target.value)}
                  required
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
    </div>
  );
}
