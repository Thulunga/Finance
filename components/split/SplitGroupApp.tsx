"use client";

import {
  type FormEvent,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  Check,
  Loader2,
  Lock,
  Pencil,
  Plus,
  ReceiptText,
  Search,
  Share2,
  Trash2,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";

import {
  addSplitExpense,
  addSplitMember,
  addSplitSettlement,
  deleteSplitExpense,
  deleteSplitSettlement,
  removeSplitMember,
  updateSplitExpense,
  updateSplitSettlement,
} from "@/app/actions/splitGroupActions";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  computeBalances,
  computeSettlements,
  equalShares,
  formatDate,
  formatMoney,
  todayISO,
  type SplitExpense,
  type SplitGroupData,
  type SplitSettlement,
} from "@/lib/splitGroups";
import { cn } from "@/lib/utils";

type SplitGroupAppProps = Readonly<{
  slug: string;
  passcode: string | null;
  data: SplitGroupData;
  onChanged: () => Promise<void>;
}>;

type SplitMode = "equal" | "custom";

type PendingDelete =
  | { kind: "expense"; id: string; label: string }
  | { kind: "settlement"; id: string; label: string }
  | { kind: "member"; id: string; label: string };

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

const inputClass =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function SplitGroupApp({ slug, passcode, data, onChanged }: SplitGroupAppProps) {
  const { group } = data;
  const currency = group.currency;
  const memberNames = useMemo(
    () => data.members.map((member) => member.name),
    [data.members]
  );

  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const firstMember = memberNames[0] ?? "";

  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [paidBy, setPaidBy] = useState(firstMember);
  const [date, setDate] = useState(todayISO());
  const [splitMode, setSplitMode] = useState<SplitMode>("equal");
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});

  const [payFrom, setPayFrom] = useState(memberNames[1] ?? firstMember);
  const [payTo, setPayTo] = useState(firstMember);
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(todayISO());

  const [newMember, setNewMember] = useState("");
  const [editingExpense, setEditingExpense] = useState<SplitExpense | null>(null);
  const [editingSettlement, setEditingSettlement] =
    useState<SplitSettlement | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [historySearch, setHistorySearch] = useState("");
  const expenseFormRef = useRef<HTMLFormElement>(null);
  const paymentFormRef = useRef<HTMLFormElement>(null);

  // People shown in the expense form. While editing, keep the original payer
  // and share-holders selectable even if they are no longer group members,
  // so saving an edit can never silently reassign the expense to someone else.
  const formPeople = useMemo(() => {
    const names = [...memberNames];
    if (editingExpense) {
      for (const name of [
        editingExpense.paid_by,
        ...editingExpense.splits.map((split) => split.person),
      ]) {
        if (!names.includes(name)) names.push(name);
      }
    }
    return names;
  }, [memberNames, editingExpense]);

  const paymentPeople = useMemo(() => {
    const names = [...memberNames];
    if (editingSettlement) {
      for (const name of [editingSettlement.from_person, editingSettlement.to_person]) {
        if (!names.includes(name)) names.push(name);
      }
    }
    return names;
  }, [memberNames, editingSettlement]);

  const isIncluded = (name: string) => included[name] ?? true;
  const effectivePaidBy = formPeople.includes(paidBy) ? paidBy : firstMember;

  const totalAmount = Number.parseFloat(amount) || 0;

  const previewSplits = useMemo(() => {
    if (splitMode === "equal") {
      const active = formPeople.filter((name) => isIncluded(name));
      const shares = equalShares(totalAmount, active);
      return formPeople.map((name) => ({
        person: name,
        amount: shares.get(name) ?? 0,
      }));
    }
    return formPeople.map((name) => ({
      person: name,
      amount: Number.parseFloat(customAmounts[name] ?? "") || 0,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitMode, included, customAmounts, totalAmount, formPeople]);

  const splitTotal = previewSplits.reduce((sum, split) => sum + split.amount, 0);
  const remaining = Math.round((totalAmount - splitTotal) * 100) / 100;

  const balances = useMemo(
    () => computeBalances(data.members, data.expenses, data.settlements),
    [data.members, data.expenses, data.settlements]
  );
  const suggestions = useMemo(() => computeSettlements(balances), [balances]);
  const grandTotal = data.expenses.reduce(
    (sum, expense) => sum + expense.total_amount,
    0
  );
  const visibleExpenses = useMemo(() => {
    const query = historySearch.trim().toLowerCase();
    if (!query) return data.expenses;
    return data.expenses.filter(
      (expense) =>
        expense.description.toLowerCase().includes(query) ||
        expense.paid_by.toLowerCase().includes(query) ||
        expense.splits.some((split) =>
          split.person.toLowerCase().includes(query)
        )
    );
  }, [data.expenses, historySearch]);

  function refresh() {
    return onChanged();
  }

  function resetExpenseForm() {
    setEditingExpense(null);
    setDescription("");
    setAmount("");
    setPaidBy(firstMember);
    setDate(todayISO());
    setSplitMode("equal");
    setIncluded({});
    setCustomAmounts({});
  }

  function startEditExpense(expense: SplitExpense) {
    setEditingExpense(expense);
    setDescription(expense.description);
    setAmount(String(expense.total_amount));
    setPaidBy(expense.paid_by);
    setDate(expense.expense_date);
    // Start in Custom with the exact saved shares so an edit that only
    // fixes, say, the description cannot change anyone's share. Switching
    // to Equal re-splits evenly among the people included below.
    setSplitMode("custom");
    setIncluded(
      Object.fromEntries(
        expense.splits.map((split) => [split.person, split.amount > 0])
      )
    );
    setCustomAmounts(
      Object.fromEntries(
        expense.splits.map((split) => [split.person, String(split.amount)])
      )
    );
    expenseFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function resetPaymentForm() {
    setEditingSettlement(null);
    setPayFrom(memberNames[1] ?? firstMember);
    setPayTo(firstMember);
    setPayAmount("");
    setPayDate(todayISO());
  }

  function startEditSettlement(settlement: SplitSettlement) {
    setEditingSettlement(settlement);
    setPayFrom(settlement.from_person);
    setPayTo(settlement.to_person);
    setPayAmount(String(settlement.amount));
    setPayDate(settlement.settled_date);
    paymentFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleShare() {
    const url = typeof window !== "undefined" ? window.location.href : "";
    try {
      if (navigator.share) {
        await navigator.share({ title: group.name, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // User dismissed the share sheet — nothing to do.
    }
  }

  function handleAddExpense(event: FormEvent) {
    event.preventDefault();
    if (!description.trim()) {
      toast.error("Add a description");
      return;
    }
    if (totalAmount <= 0) {
      toast.error("Enter an amount greater than 0");
      return;
    }
    const splits = previewSplits.filter((split) => split.amount > 0);
    if (splits.length === 0) {
      toast.error("Add at least one person's share");
      return;
    }
    if (Math.abs(remaining) > 0.01) {
      toast.error("Shares must add up to the total");
      return;
    }

    startTransition(async () => {
      try {
        if (editingExpense) {
          await updateSplitExpense({
            slug,
            passcode,
            expenseId: editingExpense.id,
            description: description.trim(),
            total_amount: totalAmount,
            paid_by: effectivePaidBy,
            expense_date: date,
            splits,
          });
          resetExpenseForm();
          await refresh();
          toast.success("Expense updated");
        } else {
          await addSplitExpense({
            slug,
            passcode,
            description: description.trim(),
            total_amount: totalAmount,
            paid_by: effectivePaidBy,
            expense_date: date,
            splits,
          });
          resetExpenseForm();
          await refresh();
          toast.success("Expense added");
        }
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Could not save expense"
        );
      }
    });
  }

  function handleDeleteExpense(id: string) {
    setBusyId(id);
    startTransition(async () => {
      try {
        await deleteSplitExpense({ slug, passcode, expenseId: id });
        if (editingExpense?.id === id) resetExpenseForm();
        await refresh();
        toast.success("Expense deleted");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not delete");
      } finally {
        setBusyId(null);
      }
    });
  }

  function handleRecordPayment(event: FormEvent) {
    event.preventDefault();
    if (payFrom === payTo) {
      toast.error("Payer and receiver must be different");
      return;
    }
    const value = Number.parseFloat(payAmount) || 0;
    if (value <= 0) {
      toast.error("Enter an amount greater than 0");
      return;
    }
    startTransition(async () => {
      try {
        if (editingSettlement) {
          await updateSplitSettlement({
            slug,
            passcode,
            settlementId: editingSettlement.id,
            from_person: payFrom,
            to_person: payTo,
            amount: value,
            settled_date: payDate,
          });
          resetPaymentForm();
          await refresh();
          toast.success("Payment updated");
        } else {
          await addSplitSettlement({
            slug,
            passcode,
            from_person: payFrom,
            to_person: payTo,
            amount: value,
            settled_date: payDate,
          });
          setPayAmount("");
          setPayDate(todayISO());
          await refresh();
          toast.success("Payment recorded");
        }
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Could not save payment"
        );
      }
    });
  }

  function handleDeleteSettlement(id: string) {
    setBusyId(id);
    startTransition(async () => {
      try {
        await deleteSplitSettlement({ slug, passcode, settlementId: id });
        if (editingSettlement?.id === id) resetPaymentForm();
        await refresh();
        toast.success("Payment removed");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not remove");
      } finally {
        setBusyId(null);
      }
    });
  }

  function handleAddMember(event: FormEvent) {
    event.preventDefault();
    if (!newMember.trim()) {
      toast.error("Enter a name");
      return;
    }
    startTransition(async () => {
      try {
        await addSplitMember({ slug, passcode, name: newMember.trim() });
        setNewMember("");
        await refresh();
        toast.success("Person added");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not add person");
      }
    });
  }

  function handleRemoveMember(memberId: string) {
    setBusyId(memberId);
    startTransition(async () => {
      try {
        await removeSplitMember({ slug, passcode, memberId });
        await refresh();
        toast.success("Person removed");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not remove person");
      } finally {
        setBusyId(null);
      }
    });
  }

  const balanced = Math.abs(remaining) < 0.01;

  return (
    <main className="mx-auto w-full max-w-6xl px-3 pb-[max(4rem,env(safe-area-inset-bottom))] pt-4 sm:px-6 sm:pb-16 sm:pt-6 lg:pt-10">
      {/* Header */}
      <header className="mb-6 flex flex-col gap-3 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
            <Wallet className="size-5" aria-hidden="true" />
            <span className="text-xs font-semibold uppercase tracking-wide">
              Split Group
            </span>
            {group.has_passcode ? (
              <span
                className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400"
                title="Protected by a passcode"
              >
                <Lock className="size-3" aria-hidden="true" />
                Protected
              </span>
            ) : null}
          </div>
          <h1 className="break-words text-[1.65rem] font-bold leading-tight sm:text-3xl">{group.name}</h1>
          <p className="text-sm text-muted-foreground">
            {data.members.length} {data.members.length === 1 ? "person" : "people"} ·
            Total spent {formatMoney(grandTotal, currency)}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:flex sm:flex-wrap">
            <span className="rounded-full bg-emerald-50 px-2.5 py-1.5 text-center font-medium text-emerald-700 sm:py-1 sm:text-left dark:bg-emerald-950/40 dark:text-emerald-300">
              {data.expenses.length}{" "}
              {data.expenses.length === 1 ? "expense" : "expenses"}
            </span>
            <span className="rounded-full bg-muted/60 px-2.5 py-1.5 text-center font-medium sm:py-1 sm:text-left">
              {data.settlements.length}{" "}
              {data.settlements.length === 1 ? "payment" : "payments"} recorded
            </span>
            {data.members.length > 0 ? (
              <span className="rounded-full bg-muted/60 px-2.5 py-1.5 text-center font-medium sm:py-1 sm:text-left">
                Avg {formatMoney(grandTotal / data.members.length, currency)} /
                person
              </span>
            ) : null}
            <span className="rounded-full bg-muted/60 px-2.5 py-1.5 text-center font-medium sm:py-1 sm:text-left">
              {suggestions.length === 0
                ? "All settled"
                : `${suggestions.length} settle-up ${suggestions.length === 1 ? "payment" : "payments"} left`}
            </span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button
            type="button"
            onClick={handleShare}
            className="flex h-11 items-center justify-center gap-2 rounded-lg border border-input px-3 text-sm font-medium transition-colors hover:bg-muted sm:h-10"
          >
            {copied ? (
              <Check className="size-4 text-emerald-600" aria-hidden="true" />
            ) : (
              <Share2 className="size-4" aria-hidden="true" />
            )}
            Share link
          </button>
          <Link
            href="/split-groups"
            className="flex h-11 items-center justify-center gap-2 rounded-lg border border-input px-3 text-sm font-medium transition-colors hover:bg-muted sm:h-10"
          >
            <Plus className="size-4" aria-hidden="true" />
            New group
          </Link>
        </div>
      </header>

      {/* Balances + settle-up */}
      <section className="mb-5 rounded-2xl bg-card p-4 ring-1 ring-foreground/10 sm:mb-6 sm:p-5">
        <div className="mb-4 flex items-center gap-2 text-sm font-semibold">
          <Users className="size-4" aria-hidden="true" />
          Balances
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4 xl:grid-cols-5">
          {balances.map((balance) => {
            const settled = Math.abs(balance.net) < 0.01;
            const positive = balance.net > 0;
            return (
              <div
                key={balance.person}
                className="flex min-w-0 flex-col items-center gap-1 rounded-xl bg-muted/40 p-3 text-center"
              >
                <span
                  className="flex size-9 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                  aria-hidden="true"
                >
                  {initials(balance.person)}
                </span>
                <span className="max-w-full break-words text-xs font-medium leading-snug text-muted-foreground">
                  {balance.person}
                </span>
                <span
                  className={cn(
                    "break-all text-[15px] font-semibold tabular-nums sm:text-base",
                    settled
                      ? "text-muted-foreground"
                      : positive
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                  )}
                >
                  {settled
                    ? "settled"
                    : `${positive ? "+" : "-"}${formatMoney(Math.abs(balance.net), currency)}`}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {settled ? "all clear" : positive ? "gets back" : "owes"}
                </span>
                <span className="mt-0.5 border-t border-foreground/10 pt-0.5 text-[10px] font-medium tabular-nums text-foreground/70">
                  cost {formatMoney(balance.share, currency)}
                </span>
              </div>
            );
          })}
        </div>

        {suggestions.length > 0 ? (
          <div className="mt-4 border-t pt-4">
            <p className="mb-2 text-xs font-medium text-muted-foreground">
              Suggested settle-up
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {suggestions.map((settlement, index) => (
                <div
                  key={`${settlement.from}-${settlement.to}-${index}`}
                  className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5 text-sm"
                >
                  <span className="min-w-0 break-words">
                    <span className="font-medium">{settlement.from}</span>
                    <span className="text-muted-foreground"> pays </span>
                    <span className="font-medium">{settlement.to}</span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {formatMoney(settlement.amount, currency)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* Two-column working area on desktop */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-6">
          {/* Add expense */}
          <form
            ref={expenseFormRef}
            onSubmit={handleAddExpense}
            className={cn(
              "flex scroll-mt-6 flex-col gap-4 rounded-2xl bg-card p-4 ring-1 sm:p-5",
              editingExpense
                ? "ring-2 ring-emerald-500"
                : "ring-foreground/10"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                {editingExpense ? (
                  <Pencil className="size-4" aria-hidden="true" />
                ) : (
                  <Plus className="size-4" aria-hidden="true" />
                )}
                {editingExpense ? "Edit expense" : "Add expense"}
              </div>
              {editingExpense ? (
                <button
                  type="button"
                  onClick={resetExpenseForm}
                  className="flex h-11 shrink-0 items-center rounded-lg border border-input px-3 text-xs font-medium transition-colors hover:bg-muted sm:h-9"
                >
                  Cancel edit
                </button>
              ) : null}
            </div>
            {editingExpense ? (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                Editing “{editingExpense.description}”. Saved shares are loaded
                exactly as they were; change only what you need.
              </p>
            ) : null}

            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Description</span>
              <input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="e.g. Dinner, cab, tickets"
                className={inputClass}
              />
            </label>

            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Amount</span>
                <input
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  inputMode="decimal"
                  placeholder="0"
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Date</span>
                <input
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                  className={inputClass}
                />
              </label>
            </div>

            <div className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Paid by</span>
              <div className="flex flex-wrap gap-2">
                {formPeople.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setPaidBy(name)}
                    className={cn(
                      "min-h-11 flex-1 basis-[calc(50%-0.25rem)] break-words rounded-lg border px-2 py-2 text-sm font-medium transition-colors sm:flex-none sm:basis-auto sm:px-3",
                      effectivePaidBy === name
                        ? "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-emerald-950"
                        : "border-input bg-transparent hover:bg-muted"
                    )}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">Split</span>
                <div className="inline-flex shrink-0 rounded-lg border border-input p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSplitMode("equal");
                      setIncluded({});
                    }}
                    className={cn(
                      "min-h-10 rounded-md px-4 py-2 text-xs font-medium transition-colors sm:min-h-0 sm:px-3 sm:py-1",
                      splitMode === "equal"
                        ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Equal
                  </button>
                  <button
                    type="button"
                    onClick={() => setSplitMode("custom")}
                    className={cn(
                      "min-h-10 rounded-md px-4 py-2 text-xs font-medium transition-colors sm:min-h-0 sm:px-3 sm:py-1",
                      splitMode === "custom"
                        ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Custom
                  </button>
                </div>
              </div>

              {splitMode === "equal" ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {formPeople.map((name) => {
                    const share = previewSplits.find((split) => split.person === name);
                    const active = isIncluded(name);
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() =>
                          setIncluded((prev) => ({
                            ...prev,
                            [name]: !(prev[name] ?? true),
                          }))
                        }
                        className={cn(
                          "flex min-h-[3.25rem] min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg border px-2 py-2 text-sm transition-colors",
                          active
                            ? "border-emerald-600 bg-emerald-50 dark:border-emerald-500 dark:bg-emerald-950/40"
                            : "border-input bg-transparent text-muted-foreground"
                        )}
                      >
                        <span className="max-w-full break-words text-center font-medium leading-snug">{name}</span>
                        <span className="text-xs tabular-nums">
                          {active ? formatMoney(share?.amount ?? 0, currency) : "excluded"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {formPeople.map((name) => (
                    <label key={name} className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-3">
                      <span className="min-w-0 break-words font-medium leading-snug">{name}</span>
                      <input
                        value={customAmounts[name] ?? ""}
                        onChange={(event) =>
                          setCustomAmounts((prev) => ({
                            ...prev,
                            [name]: event.target.value,
                          }))
                        }
                        inputMode="decimal"
                        placeholder="0"
                        className="h-11 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-right text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      />
                    </label>
                  ))}
                </div>
              )}

              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg px-3 py-2.5 text-xs",
                  balanced
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                )}
              >
                <span>Assigned {formatMoney(splitTotal, currency)}</span>
                <span>
                  {balanced
                    ? "Balanced"
                    : `${remaining > 0 ? "Left" : "Over"} ${formatMoney(Math.abs(remaining), currency)}`}
                </span>
              </div>
            </div>

            <button
              type="submit"
              disabled={isPending}
              className="flex h-12 items-center justify-center gap-2 rounded-lg bg-emerald-600 text-base font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 dark:bg-emerald-500 dark:text-emerald-950 dark:hover:bg-emerald-400"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : editingExpense ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Plus className="size-4" aria-hidden="true" />
              )}
              {editingExpense ? "Save changes" : "Add expense"}
            </button>
          </form>

          {/* Record a payment */}
          <form
            ref={paymentFormRef}
            onSubmit={handleRecordPayment}
            className={cn(
              "flex scroll-mt-6 flex-col gap-3 rounded-2xl bg-card p-4 ring-1 sm:p-5",
              editingSettlement
                ? "ring-2 ring-emerald-500"
                : "ring-foreground/10"
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <ArrowLeftRight className="size-4" aria-hidden="true" />
                {editingSettlement ? "Edit payment" : "Record a payment"}
              </div>
              {editingSettlement ? (
                <button
                  type="button"
                  onClick={resetPaymentForm}
                  className="flex h-11 shrink-0 items-center rounded-lg border border-input px-3 text-xs font-medium transition-colors hover:bg-muted sm:h-9"
                >
                  Cancel edit
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">From</span>
                <select
                  value={payFrom}
                  onChange={(event) => setPayFrom(event.target.value)}
                  className={inputClass}
                >
                  {paymentPeople.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">To</span>
                <select
                  value={payTo}
                  onChange={(event) => setPayTo(event.target.value)}
                  className={inputClass}
                >
                  {paymentPeople.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Amount</span>
                <input
                  value={payAmount}
                  onChange={(event) => setPayAmount(event.target.value)}
                  inputMode="decimal"
                  placeholder="0"
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Date</span>
                <input
                  type="date"
                  value={payDate}
                  onChange={(event) => setPayDate(event.target.value)}
                  className={inputClass}
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={isPending}
              className="flex h-11 items-center justify-center gap-2 rounded-lg border border-emerald-600 text-sm font-semibold text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-60 dark:border-emerald-500 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : editingSettlement ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <ArrowLeftRight className="size-4" aria-hidden="true" />
              )}
              {editingSettlement ? "Save changes" : "Record payment"}
            </button>

            {data.settlements.length > 0 ? (
              <div className="space-y-1.5 border-t pt-3">
                <p className="text-xs font-medium text-muted-foreground">Payments made</p>
                {data.settlements.map((settlement) => (
                  <div
                    key={settlement.id}
                    className="flex flex-col gap-2 rounded-lg bg-muted/40 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{settlement.from_person}</span>
                      <span className="text-muted-foreground"> → </span>
                      <span className="font-medium">{settlement.to_person}</span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {formatDate(settlement.settled_date)}
                      </span>
                    </span>
                    <span className="flex w-full items-center gap-2 sm:w-auto">
                      <span className="mr-auto font-semibold tabular-nums sm:mr-0">
                        {formatMoney(settlement.amount, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => startEditSettlement(settlement)}
                        aria-label="Edit payment"
                        title="Edit payment"
                        className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-xs font-medium transition-colors hover:bg-emerald-50 hover:text-emerald-600 dark:hover:bg-emerald-950/40 sm:h-8 sm:flex-none"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingDelete({
                            kind: "settlement",
                            id: settlement.id,
                            label: `${settlement.from_person} → ${settlement.to_person}, ${formatMoney(settlement.amount, currency)}`,
                          })
                        }
                        disabled={isPending && busyId === settlement.id}
                        aria-label="Remove payment"
                        title="Remove payment"
                        className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-950/40 sm:h-8 sm:flex-none"
                      >
                        {isPending && busyId === settlement.id ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        )}
                        Delete
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </form>

          {/* Members */}
          <div className="flex flex-col gap-3 rounded-2xl bg-card p-4 ring-1 ring-foreground/10 sm:p-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <UserPlus className="size-4" aria-hidden="true" />
              People
            </div>
            <div className="flex flex-wrap gap-2">
              {data.members.map((member) => (
                <span
                  key={member.id}
                  className="flex max-w-full items-center gap-1.5 break-words rounded-full bg-muted/60 py-1 pl-3 pr-1 text-sm"
                >
                  {member.name}
                  <button
                    type="button"
                    onClick={() =>
                      setPendingDelete({
                        kind: "member",
                        id: member.id,
                        label: member.name,
                      })
                    }
                    disabled={isPending && busyId === member.id}
                    aria-label={`Remove ${member.name}`}
                    className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-rose-100 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-950/40 sm:size-7"
                  >
                    {isPending && busyId === member.id ? (
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="size-3" aria-hidden="true" />
                    )}
                  </button>
                </span>
              ))}
            </div>
            <form onSubmit={handleAddMember} className="flex items-center gap-2">
              <input
                value={newMember}
                onChange={(event) => setNewMember(event.target.value)}
                placeholder="Add a person"
                className={inputClass}
              />
              <button
                type="submit"
                disabled={isPending}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-input px-4 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-60"
              >
                <Plus className="size-4" aria-hidden="true" />
                Add
              </button>
            </form>
          </div>
        </div>

        {/* History */}
        <section className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 px-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <ReceiptText className="size-4" aria-hidden="true" />
              History
              <span className="text-xs font-normal text-muted-foreground">
                {visibleExpenses.length} of {data.expenses.length}
              </span>
            </h2>
            {data.expenses.length > 0 ? (
              <label className="relative block w-full sm:w-auto">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  value={historySearch}
                  onChange={(event) => setHistorySearch(event.target.value)}
                  placeholder="Search description or person"
                  aria-label="Search expenses"
                  className="h-11 w-full rounded-lg border border-input bg-transparent pl-9 pr-3 text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-9 sm:w-56 sm:text-sm"
                />
              </label>
            ) : null}
          </div>
          {data.expenses.length === 0 ? (
            <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground ring-1 ring-foreground/10 sm:p-8">
              No expenses yet. Add the first one above.
            </p>
          ) : visibleExpenses.length === 0 ? (
            <p className="rounded-2xl bg-card p-8 text-center text-sm text-muted-foreground ring-1 ring-foreground/10">
              No expenses match “{historySearch}”.
            </p>
          ) : (
            visibleExpenses.map((expense) => (
              <article
                key={expense.id}
                className={cn(
                  "flex flex-col gap-2.5 rounded-2xl bg-card p-3.5 ring-1 transition-shadow hover:shadow-sm sm:p-4",
                  editingExpense?.id === expense.id
                    ? "ring-2 ring-emerald-500"
                    : "ring-foreground/10"
                )}
              >
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="break-words font-medium leading-snug">{expense.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(expense.expense_date)} · Paid by{" "}
                      <span className="font-medium text-foreground">
                        {expense.paid_by}
                      </span>
                    </p>
                  </div>
                  <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
                    <span className="mr-auto font-semibold tabular-nums sm:mr-0">
                      {formatMoney(expense.total_amount, currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => startEditExpense(expense)}
                      aria-label={`Edit ${expense.description}`}
                      className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-xs font-medium transition-colors hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300 sm:h-8 sm:flex-none sm:px-2.5"
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDelete({
                          kind: "expense",
                          id: expense.id,
                          label: `${expense.description}, ${formatMoney(expense.total_amount, currency)}`,
                        })
                      }
                      disabled={isPending && busyId === expense.id}
                      aria-label={`Delete ${expense.description}`}
                      className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-950/40 sm:h-8 sm:flex-none sm:px-2.5"
                    >
                      {isPending && busyId === expense.id ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      )}
                      Delete
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {expense.splits.map((split) => (
                    <span
                      key={`${expense.id}-${split.person}`}
                      className="max-w-full break-words rounded-full bg-muted/60 px-2.5 py-1.5 text-xs sm:py-1"
                    >
                      {split.person} {formatMoney(split.amount, currency)}
                    </span>
                  ))}
                </div>
              </article>
            ))
          )}
        </section>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === "member"
            ? "Remove this person?"
            : pendingDelete?.kind === "settlement"
              ? "Remove this payment?"
              : "Delete this expense?"
        }
        description={
          pendingDelete
            ? `${pendingDelete.label} will be removed and balances will update. This cannot be undone.`
            : ""
        }
        confirmLabel={pendingDelete?.kind === "member" ? "Remove" : "Delete"}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          if (target.kind === "expense") handleDeleteExpense(target.id);
          else if (target.kind === "settlement")
            handleDeleteSettlement(target.id);
          else handleRemoveMember(target.id);
        }}
      />
    </main>
  );
}
