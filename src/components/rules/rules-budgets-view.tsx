"use client";

import { RecurrenceType, TransactionType } from "@prisma/client";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Moon,
  Pencil,
  Play,
  Plus,
  Power,
  Sun,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import packageJson from "../../../package.json";
import {
  deleteBudgetLimitAction,
  deleteClassificationRuleAction,
  reprocessAllRulesAction,
  toggleClassificationRuleAction,
  upsertBudgetLimitAction,
  upsertClassificationRuleAction,
} from "@/actions/rules";
import {
  AccountPreferencesCard,
  type AccountPreferenceItem,
} from "@/components/rules/account-preferences-card";
import { useCurrency } from "@/components/providers/currency-provider";
import { useTheme } from "@/components/providers/theme-provider";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RECURRENCE_LABELS, TRANSACTION_TYPE_LABELS } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface RuleRow {
  id: string;
  name: string;
  institutionFilter: string | null;
  keywordPattern: string | null;
  transactionType: TransactionType | null;
  minAmount: number | null;
  maxAmount: number | null;
  dayOfMonthStart: number | null;
  dayOfMonthEnd: number | null;
  targetCategory: string;
  targetRecurrenceType: RecurrenceType;
  generatedExplanation: string;
  isInternalTransfer: boolean;
  priority: number;
  isActive: boolean;
}

export interface BudgetRow {
  id: string;
  category: string;
  monthlyLimit: number;
  currentSpentBrl: number;
}

interface RulesAndBudgetsViewProps {
  rules: RuleRow[];
  budgets: BudgetRow[];
  accounts?: AccountPreferenceItem[];
}

export function RulesAndBudgetsView({
  rules,
  budgets,
  accounts = [],
}: RulesAndBudgetsViewProps) {
  const router = useRouter();
  const {
    currency,
    setCurrency,
    privacyMode,
    togglePrivacyMode,
    usdBrlRate,
    formatMoney,
  } = useCurrency();
  const { theme, toggleTheme } = useTheme();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);

  // Rule modal state
  const [ruleDialogOpen, setRuleDialogOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | undefined>();
  const [ruleName, setRuleName] = useState("");
  const [institutionFilter, setInstitutionFilter] = useState("");
  const [keywordPattern, setKeywordPattern] = useState("");
  const [transactionType, setTransactionType] = useState<string>("ANY");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [dayStart, setDayStart] = useState("");
  const [dayEnd, setDayEnd] = useState("");
  const [targetCategory, setTargetCategory] = useState("");
  const [targetRecurrence, setTargetRecurrence] = useState<RecurrenceType>(
    RecurrenceType.MONTHLY_FIXED,
  );
  const [generatedExplanation, setGeneratedExplanation] = useState("");
  const [priority, setPriority] = useState("80");
  const [isInternalTransfer, setIsInternalTransfer] = useState(false);
  const [applyRetroactively, setApplyRetroactively] = useState(true);
  const [ruleError, setRuleError] = useState<string | null>(null);

  // Budget modal state
  const [budgetDialogOpen, setBudgetDialogOpen] = useState(false);
  const [budgetCategory, setBudgetCategory] = useState("");
  const [budgetLimit, setBudgetLimit] = useState("");
  const [budgetError, setBudgetError] = useState<string | null>(null);

  function openNewRuleModal() {
    setEditingRuleId(undefined);
    setRuleName("");
    setInstitutionFilter("");
    setKeywordPattern("");
    setTransactionType("ANY");
    setMinAmount("");
    setMaxAmount("");
    setDayStart("");
    setDayEnd("");
    setTargetCategory("");
    setTargetRecurrence(RecurrenceType.MONTHLY_FIXED);
    setGeneratedExplanation("");
    setPriority("80");
    setIsInternalTransfer(false);
    setApplyRetroactively(true);
    setRuleError(null);
    setRuleDialogOpen(true);
  }

  function openEditRuleModal(rule: RuleRow) {
    setEditingRuleId(rule.id);
    setRuleName(rule.name);
    setInstitutionFilter(rule.institutionFilter ?? "");
    setKeywordPattern(rule.keywordPattern ?? "");
    setTransactionType(rule.transactionType ?? "ANY");
    setMinAmount(rule.minAmount !== null ? String(rule.minAmount) : "");
    setMaxAmount(rule.maxAmount !== null ? String(rule.maxAmount) : "");
    setDayStart(
      rule.dayOfMonthStart !== null ? String(rule.dayOfMonthStart) : "",
    );
    setDayEnd(rule.dayOfMonthEnd !== null ? String(rule.dayOfMonthEnd) : "");
    setTargetCategory(rule.targetCategory);
    setTargetRecurrence(rule.targetRecurrenceType);
    setGeneratedExplanation(rule.generatedExplanation);
    setPriority(String(rule.priority));
    setIsInternalTransfer(rule.isInternalTransfer);
    setApplyRetroactively(false);
    setRuleError(null);
    setRuleDialogOpen(true);
  }

  function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    setRuleError(null);

    startTransition(async () => {
      try {
        const res = await upsertClassificationRuleAction({
          id: editingRuleId,
          name: ruleName,
          institutionFilter: institutionFilter || null,
          keywordPattern: keywordPattern || null,
          transactionType:
            transactionType === "ANY"
              ? null
              : (transactionType as TransactionType),
          minAmount: minAmount ? Number(minAmount) : null,
          maxAmount: maxAmount ? Number(maxAmount) : null,
          dayOfMonthStart: dayStart ? Number(dayStart) : null,
          dayOfMonthEnd: dayEnd ? Number(dayEnd) : null,
          targetCategory,
          targetRecurrenceType: targetRecurrence,
          generatedExplanation,
          isInternalTransfer,
          priority: Number(priority) || 0,
          isActive: true,
          applyRetroactively,
        });
        setRuleDialogOpen(false);
        setFeedback(
          res.updatedCount > 0
            ? `Regra salva e aplicada a ${res.updatedCount} transação(ões).`
            : "Regra salva com sucesso.",
        );
        router.refresh();
      } catch (err) {
        setRuleError(
          err instanceof Error ? err.message : "Erro ao salvar regra.",
        );
      }
    });
  }

  function handleToggleRule(rule: RuleRow) {
    startTransition(async () => {
      await toggleClassificationRuleAction({
        id: rule.id,
        isActive: !rule.isActive,
      });
      router.refresh();
    });
  }

  function handleDeleteRule(id: string) {
    startTransition(async () => {
      await deleteClassificationRuleAction({ id });
      router.refresh();
    });
  }

  function handleReprocessAll() {
    setFeedback(null);
    startTransition(async () => {
      const res = await reprocessAllRulesAction();
      setFeedback(
        `Reprocessamento concluído: ${res.updated} de ${res.processed} transação(ões) atualizada(s).`,
      );
      router.refresh();
    });
  }

  function openNewBudgetModal(existing?: BudgetRow) {
    setBudgetCategory(existing?.category ?? "");
    setBudgetLimit(existing ? String(existing.monthlyLimit) : "");
    setBudgetError(null);
    setBudgetDialogOpen(true);
  }

  function handleSaveBudget(e: React.FormEvent) {
    e.preventDefault();
    setBudgetError(null);

    startTransition(async () => {
      try {
        await upsertBudgetLimitAction({
          category: budgetCategory,
          monthlyLimit: Number(budgetLimit),
        });
        setBudgetDialogOpen(false);
        setFeedback(`Teto de orçamento salvo para "${budgetCategory}".`);
        router.refresh();
      } catch (err) {
        setBudgetError(
          err instanceof Error ? err.message : "Erro ao salvar orçamento.",
        );
      }
    });
  }

  function handleDeleteBudget(id: string) {
    startTransition(async () => {
      await deleteBudgetLimitAction({ id });
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Configurações</h1>
        <p className="text-sm text-muted-foreground">
          Gerencie titularidade das contas, tetos de orçamento, regras
          automáticas e preferências do sistema.
        </p>
      </div>

      {feedback ? (
        <div className="rounded-lg border border-gold/40 bg-gold/10 px-4 py-2.5 text-sm text-foreground">
          {feedback}
        </div>
      ) : null}

      <Tabs defaultValue="accounts" className="space-y-5">
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:inline-flex sm:w-fit">
          <TabsTrigger value="accounts" className="text-xs sm:text-sm">
            <span className="sm:hidden">Contas</span>
            <span className="hidden sm:inline">Contas &amp; Titularidade</span>
          </TabsTrigger>
          <TabsTrigger value="budgets" className="text-xs sm:text-sm">
            Orçamentos ({budgets.length})
          </TabsTrigger>
          <TabsTrigger value="rules" className="text-xs sm:text-sm">
            Regras ({rules.length})
          </TabsTrigger>
          <TabsTrigger value="system" className="text-xs sm:text-sm">
            Sistema
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Contas & Titularidade */}
        <TabsContent value="accounts" className="space-y-4">
          <AccountPreferencesCard accounts={accounts} />
        </TabsContent>

        {/* Tab 2: Orçamentos */}
        <TabsContent value="budgets" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold tracking-tight">
                Tetos de Orçamento Mensal
              </h2>
              <p className="text-xs text-muted-foreground sm:text-sm">
                Consumo apurado no mês corrente (desconsiderando transferências
                internas).
              </p>
            </div>
            <Button
              type="button"
              onClick={() => openNewBudgetModal()}
              className="w-full sm:w-auto"
            >
              <Plus className="mr-2 h-4 w-4" />
              Novo Teto
            </Button>
          </div>

          {budgets.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {budgets.map((budget) => {
                const pct =
                  budget.monthlyLimit > 0
                    ? (budget.currentSpentBrl / budget.monthlyLimit) * 100
                    : 0;
                const isOver = pct > 100;
                const isWarning = pct >= 80 && pct <= 100;

                return (
                  <Card
                    key={budget.id}
                    className={cn(
                      isOver
                        ? "border-destructive/50"
                        : isWarning
                          ? "border-amber-500/50"
                          : undefined,
                    )}
                  >
                    <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                      <div className="min-w-0">
                        <CardTitle className="truncate text-base">
                          {budget.category}
                        </CardTitle>
                        <CardDescription className="tabular-nums">
                          {formatMoney(budget.currentSpentBrl)} de{" "}
                          {formatMoney(budget.monthlyLimit)}
                        </CardDescription>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => openNewBudgetModal(budget)}
                          aria-label="Editar teto"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={isPending}
                          onClick={() => handleDeleteBudget(budget.id)}
                          aria-label="Excluir teto"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-2">
                      <Progress value={Math.min(100, pct)} className="h-2" />
                      <div className="flex items-center justify-between text-xs">
                        <span
                          className={cn(
                            "font-medium tabular-nums",
                            isOver
                              ? "text-rose-500"
                              : isWarning
                                ? "text-amber-500"
                                : "text-emerald-500",
                          )}
                        >
                          {pct.toFixed(0)}% utilizado
                        </span>
                        <Badge
                          variant={
                            isOver
                              ? "destructive"
                              : isWarning
                                ? "secondary"
                                : "outline"
                          }
                        >
                          {isOver
                            ? "Estourado"
                            : isWarning
                              ? "Atenção"
                              : "Dentro"}
                        </Badge>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ) : (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                Nenhum teto de orçamento cadastrado ainda. Clique em &ldquo;Novo
                Teto&rdquo; para acompanhar seus limites mensais por categoria.
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Tab 3: Regras Automáticas */}
        <TabsContent value="rules" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold tracking-tight">
                Regras de Classificação Automática
              </h2>
              <p className="text-xs text-muted-foreground sm:text-sm">
                Defina padrões para categorizar e explicar lançamentos
                automaticamente na sincronização.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={handleReprocessAll}
                disabled={isPending}
              >
                <Play className="mr-2 h-4 w-4" />
                Reprocessar
              </Button>
              <Button type="button" onClick={openNewRuleModal}>
                <Plus className="mr-2 h-4 w-4" />
                Nova Regra
              </Button>
            </div>
          </div>

          {rules.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              {rules.map((rule) => (
                <Card
                  key={rule.id}
                  className={cn(!rule.isActive && "opacity-65")}
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <CardTitle className="truncate text-base">
                            {rule.name}
                          </CardTitle>
                          <Badge
                            variant={rule.isActive ? "secondary" : "outline"}
                          >
                            {rule.isActive ? "Ativa" : "Pausada"}
                          </Badge>
                        </div>
                        <CardDescription>
                          Prioridade {rule.priority} • Categoria:{" "}
                          <span className="font-medium text-foreground">
                            {rule.targetCategory}
                          </span>{" "}
                          ({RECURRENCE_LABELS[rule.targetRecurrenceType]})
                        </CardDescription>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={isPending}
                          onClick={() => handleToggleRule(rule)}
                          title={
                            rule.isActive ? "Desativar regra" : "Ativar regra"
                          }
                          aria-label="Alternar status da regra"
                        >
                          <Power
                            className={cn(
                              "h-4 w-4",
                              rule.isActive
                                ? "text-emerald-500"
                                : "text-muted-foreground",
                            )}
                          />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => openEditRuleModal(rule)}
                          aria-label="Editar regra"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={isPending}
                          onClick={() => handleDeleteRule(rule.id)}
                          aria-label="Excluir regra"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-2.5 text-xs">
                    <div className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-muted-foreground">
                      {rule.generatedExplanation}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {rule.institutionFilter ? (
                        <Badge variant="outline">
                          Banco: {rule.institutionFilter}
                        </Badge>
                      ) : null}
                      {rule.transactionType ? (
                        <Badge variant="outline">
                          Tipo: {TRANSACTION_TYPE_LABELS[rule.transactionType]}
                        </Badge>
                      ) : null}
                      {rule.keywordPattern ? (
                        <Badge variant="outline">
                          Texto: {rule.keywordPattern}
                        </Badge>
                      ) : null}
                      {rule.minAmount !== null || rule.maxAmount !== null ? (
                        <Badge variant="outline" className="tabular-nums">
                          Valor: {rule.minAmount ?? 0} – {rule.maxAmount ?? "∞"}
                        </Badge>
                      ) : null}
                      {rule.dayOfMonthStart !== null ||
                      rule.dayOfMonthEnd !== null ? (
                        <Badge variant="outline" className="tabular-nums">
                          Dias: {rule.dayOfMonthStart ?? 1}–
                          {rule.dayOfMonthEnd ?? 31}
                        </Badge>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                Nenhuma regra automática cadastrada. Crie uma regra para
                categorizar lançamentos recorrentes automaticamente.
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Tab 4: Sistema & Aparência */}
        <TabsContent value="system" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Aparência &amp; Visibilidade</CardTitle>
                <CardDescription>
                  Preferências locais de exibição do Vault Wealth.
                </CardDescription>
              </CardHeader>
              <CardContent className="divide-y divide-border/60">
                <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
                  <div>
                    <p className="text-sm font-medium">Tema da Interface</p>
                    <p className="text-xs text-muted-foreground">
                      {theme === "dark"
                        ? "Obsidian Dark ativo"
                        : "Alabaster Light ativo"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={toggleTheme}
                  >
                    {theme === "dark" ? (
                      <>
                        <Sun className="mr-1.5 h-3.5 w-3.5 text-gold" />
                        Modo Claro
                      </>
                    ) : (
                      <>
                        <Moon className="mr-1.5 h-3.5 w-3.5" />
                        Modo Escuro
                      </>
                    )}
                  </Button>
                </div>

                <div className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <p className="text-sm font-medium">Modo Privacidade</p>
                    <p className="text-xs text-muted-foreground">
                      Oculta valores monetários com máscara (R$ •••••) em locais
                      públicos.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant={privacyMode ? "default" : "outline"}
                    size="sm"
                    onClick={togglePrivacyMode}
                  >
                    {privacyMode ? (
                      <>
                        <EyeOff className="mr-1.5 h-3.5 w-3.5" />
                        Oculto
                      </>
                    ) : (
                      <>
                        <Eye className="mr-1.5 h-3.5 w-3.5" />
                        Visível
                      </>
                    )}
                  </Button>
                </div>

                <div className="flex items-center justify-between gap-4 py-3 last:pb-0">
                  <div>
                    <p className="text-sm font-medium">Moeda de Exibição</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      Câmbio atual: 1 USD = R$ {usdBrlRate.toFixed(2)}
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg border border-border bg-secondary p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setCurrency("BRL")}
                      className={cn(
                        "rounded-md px-2.5 py-1 font-medium transition-colors duration-150",
                        currency === "BRL"
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      BRL
                    </button>
                    <button
                      type="button"
                      onClick={() => setCurrency("USD")}
                      className={cn(
                        "rounded-md px-2.5 py-1 font-medium transition-colors duration-150",
                        currency === "USD"
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      USD
                    </button>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Exportação &amp; Sobre o Vault
                </CardTitle>
                <CardDescription>
                  Atalhos rápidos de dados e informações da versão instalada.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Link
                    href="/gastos"
                    className="flex items-center justify-between rounded-lg border border-border/70 px-3.5 py-2.5 text-sm transition-colors duration-150 hover:bg-secondary/50"
                  >
                    <div>
                      <p className="font-medium">Exportar Fluxo Mensal (CSV)</p>
                      <p className="text-xs text-muted-foreground">
                        Acesse o Fluxo de Caixa para baixar o relatório filtrado.
                      </p>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>

                  <Link
                    href="/transacoes"
                    className="flex items-center justify-between rounded-lg border border-border/70 px-3.5 py-2.5 text-sm transition-colors duration-150 hover:bg-secondary/50"
                  >
                    <div>
                      <p className="font-medium">Consultar Extrato Completo</p>
                      <p className="text-xs text-muted-foreground">
                        Edite categorias, adicione lançamentos e filtre por conta.
                      </p>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-gold/25 bg-gold/5 px-3.5 py-2.5 text-xs">
                  <span className="font-medium text-foreground">
                    Vault Wealth
                  </span>
                  <Badge
                    variant="outline"
                    className="border-gold/40 font-mono text-[11px] text-gold tabular-nums"
                  >
                    v{packageJson.version}
                  </Badge>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* Rule Dialog */}
      <Dialog open={ruleDialogOpen} onOpenChange={setRuleDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingRuleId
                ? "Editar Regra de Classificação"
                : "Nova Regra de Classificação"}
            </DialogTitle>
            <DialogDescription>
              Defina critérios opcionais que identificam a origem e a explicação
              das movimentações.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveRule} className="space-y-3">
            {ruleError ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {ruleError}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-medium">Nome da regra</label>
                <Input
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="Ex: Salário Mensal Itaú"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Prioridade</label>
                <Input
                  type="number"
                  min={0}
                  max={1000}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Instituição</label>
                <Input
                  value={institutionFilter}
                  onChange={(e) => setInstitutionFilter(e.target.value)}
                  placeholder="Ex: Itaú"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Tipo</label>
                <Select
                  value={transactionType}
                  onValueChange={setTransactionType}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ANY">Qualquer</SelectItem>
                    <SelectItem value={TransactionType.INCOME}>
                      Receita
                    </SelectItem>
                    <SelectItem value={TransactionType.EXPENSE}>
                      Despesa
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Palavra-chave</label>
                <Input
                  value={keywordPattern}
                  onChange={(e) => setKeywordPattern(e.target.value)}
                  placeholder="Ex: UBER|99APP"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <label className="text-xs font-medium">Valor mín.</label>
                <Input
                  type="number"
                  step="0.01"
                  value={minAmount}
                  onChange={(e) => setMinAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Valor máx.</label>
                <Input
                  type="number"
                  step="0.01"
                  value={maxAmount}
                  onChange={(e) => setMaxAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Dia início</label>
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={dayStart}
                  onChange={(e) => setDayStart(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Dia fim</label>
                <Input
                  type="number"
                  min={1}
                  max={31}
                  value={dayEnd}
                  onChange={(e) => setDayEnd(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Categoria alvo</label>
                <Input
                  value={targetCategory}
                  onChange={(e) => setTargetCategory(e.target.value)}
                  placeholder="Ex: Salário"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Recorrência</label>
                <Select
                  value={targetRecurrence}
                  onValueChange={(v) =>
                    setTargetRecurrence(v as RecurrenceType)
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.values(RecurrenceType).map((rec) => (
                      <SelectItem key={rec} value={rec}>
                        {RECURRENCE_LABELS[rec]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Explicação gerada</label>
              <Input
                value={generatedExplanation}
                onChange={(e) => setGeneratedExplanation(e.target.value)}
                placeholder="Texto exibido para o usuário"
                required
              />
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={isInternalTransfer}
                  onChange={(e) => setIsInternalTransfer(e.target.checked)}
                  className="h-4 w-4 rounded border-input"
                />
                Marcar como movimentação interna (ignora receita/despesa)
              </label>

              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={applyRetroactively}
                  onChange={(e) => setApplyRetroactively(e.target.checked)}
                  className="h-4 w-4 rounded border-input"
                />
                Aplicar retroativamente às transações existentes
              </label>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRuleDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : "Salvar Regra"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Budget Dialog */}
      <Dialog open={budgetDialogOpen} onOpenChange={setBudgetDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Teto de Orçamento Mensal</DialogTitle>
            <DialogDescription>
              Defina o limite mensal de gastos para uma categoria.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveBudget} className="space-y-3">
            {budgetError ? (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {budgetError}
              </div>
            ) : null}

            <div className="space-y-1">
              <label className="text-xs font-medium">Categoria</label>
              <Input
                value={budgetCategory}
                onChange={(e) => setBudgetCategory(e.target.value)}
                placeholder="Ex: Alimentação"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Limite mensal (R$)</label>
              <Input
                type="number"
                step="0.01"
                min="1"
                value={budgetLimit}
                onChange={(e) => setBudgetLimit(e.target.value)}
                placeholder="600.00"
                required
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setBudgetDialogOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Salvando..." : "Salvar Teto"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
