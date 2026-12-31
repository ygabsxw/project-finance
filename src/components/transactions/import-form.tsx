"use client";
import { useState, useTransition } from "react";
import { importFile } from "@/actions/import-file";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ImportForm({ accounts }: { accounts: { id: string; name: string; currency: string }[] }) {
  const [preview, setPreview] = useState<{
    input: { text: string; accountId: string; kind: string };
    rows: NonNullable<Awaited<ReturnType<typeof importFile>>["rows"]>;
  }>();
  const [notice, setNotice] = useState("");
  const [busy, start] = useTransition();
  return (
    <form
      className="space-y-4"
      onChange={() => {
        setPreview(undefined);
        setNotice("");
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        start(async () => {
          const file = data.get("statement");
          if (!(file instanceof File) || !/\.(csv|ofx)$/i.test(file.name) || file.size > 400000) {
            setNotice("Selecione um CSV ou OFX de até 400 kB.");
            return;
          }
          const input = preview?.input ?? {
            accountId: String(data.get("account")),
            text: await file.text(),
            kind: file.name.toLowerCase().endsWith(".csv") ? "CSV" : "OFX",
          };
          const result = await importFile(input, !!preview);
          if (result.error || !result.rows) {
            setNotice(result.error ?? "Falha de leitura.");
            return;
          }
          if (preview) {
            setNotice("Conferência concluída. Veja o extrato e confirme as pendências em Revisão.");
            setPreview(undefined);
            form.reset();
          } else setPreview({ input, rows: result.rows });
        });
      }}
    >
      <label className="block">
        Conta de destino
        <select
          disabled={busy}
          required
          className="block w-full rounded-lg border bg-card p-2"
          name="account"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.currency}
            </option>
          ))}
        </select>
      </label>
      <Input aria-label="Extrato" type="file" accept=".csv,.ofx" name="statement" disabled={busy} required />
      <p className="text-sm text-muted-foreground">
        Use UTF-8 e até mil linhas. No CSV, use o cabeçalho <code>data;descricao;valor;id</code>, data
        AAAA-MM-DD e despesas negativas na moeda da conta. Sem ID ou com possível correspondência, o evento
        aguarda revisão.
      </p>
      {preview && (
        <div className="max-h-80 divide-y overflow-auto rounded-lg border p-3">
          {preview.rows.map((r, i) => (
            <div className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={i}>
              <span>
                {r.date} · {r.description}
              </span>
              <span>
                {r.amount} {r.currency} · {r.status}
              </span>
            </div>
          ))}
        </div>
      )}
      <Button disabled={busy || !accounts.length}>
        {busy ? "Conferindo…" : preview ? "Confirmar importação" : "Conferir arquivo"}
      </Button>
      <p role="status">{notice}</p>
      <div className="flex gap-4 text-gold">
        <a href="/revisao">Revisão</a>
        <a href="/transacoes">Abrir extrato</a>
      </div>
    </form>
  );
}
