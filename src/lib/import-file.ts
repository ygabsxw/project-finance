import { createHash } from "node:crypto";
import { z } from "zod";
import { classifyTransaction } from "./engines/classifier";
import { prisma } from "./prisma";

const field = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((s) => !/^\s*[=+@-]|[\x00-\x1F<>]/.test(s));
const line = z.object({
  date: z.string().date(),
  description: field,
  id: field.optional(),
  amount: z
    .string()
    .regex(/^-?\d{1,12}([.,]\d{1,2})?$/)
    .transform((s) => Number(s.replace(",", ".")))
    .refine((n) => n !== 0),
});
const digest = (parts: unknown) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const importSchema = z.object({
  accountId: z.string().min(1).max(150),
  text: z.string().min(1).max(400000),
  kind: z.enum(["CSV", "OFX"]),
});

function csvFields(row: string) {
  const fields: string[] = [];
  let value = "",
    quoted = false;
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === '"') {
      if (quoted && row[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && char === ";") {
      fields.push(value);
      value = "";
    } else value += char;
  }
  if (quoted) throw new Error("Aspas inválidas");
  return [...fields, value].map((x) => x.trim());
}

export function parseFile(input: unknown, currency: string) {
  const { text, accountId, kind } = importSchema.parse(input);
  const clean = text.replace(/^\uFEFF/, "").trim();
  const lines: z.infer<typeof line>[] = [];
  if (kind === "CSV") {
    const [header, ...rows] = clean.split(/\r?\n/);
    if (!/^data;descricao;valor(;id)?$/i.test(header)) throw new Error("Cabeçalho inválido");
    for (const row of rows) {
      const fields = csvFields(row);
      const [date, description, amount, id] = fields;
      if (fields.length !== header.split(";").length) throw new Error("Colunas inválidas");
      lines.push(line.parse({ date, description, amount, id: id || undefined }));
    }
  } else {
    if (/<!DOCTYPE|<!ENTITY|\x00/i.test(clean) || !/<OFX>/i.test(clean) || !/<\/OFX>$/i.test(clean))
      throw new Error("OFX inválido");
    const tag = (block: string, key: string) =>
      new RegExp("<" + key + ">([^<\\r\\n]+)", "i").exec(block)?.[1].trim();
    const currencies = clean.match(/<CURDEF>/gi);
    if (currencies?.length !== 1 || tag(clean, "CURDEF") !== currency) throw new Error("Moeda incompatível");
    const blocks = clean.split(/<STMTTRN>/i).slice(1);
    for (const block of blocks) {
      if (!/<\/STMTTRN>/i.test(block)) throw new Error("Evento incompleto");
      const item = block.split(/<\/STMTTRN>/i)[0];
      const day = tag(item, "DTPOSTED")?.slice(0, 8);
      lines.push(
        line.parse({
          date: day?.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"),
          amount: tag(item, "TRNAMT"),
          description: tag(item, "MEMO") ?? tag(item, "NAME"),
          id: tag(item, "FITID"),
        }),
      );
    }
  }
  if (!lines.length || lines.length > 1000) throw new Error("Quantidade inválida");
  const seen = new Set<string>();
  const fileHash = digest(clean);
  return lines.map((item, i) => {
    const externalId = kind.toLowerCase() + "-" + digest([accountId, item.id ?? [fileHash, i]]);
    if (seen.has(externalId)) throw new Error("Identidade repetida no arquivo");
    seen.add(externalId);
    return { ...item, externalId };
  });
}

export async function processFile(input: unknown, commit = false) {
  const parsed = importSchema.parse(input);
  const account = await prisma.account.findUniqueOrThrow({ where: { id: parsed.accountId } });
  const lines = parseFile(parsed, account.currency);
  const dates = lines.map((r) => Date.parse(r.date));
  return prisma.$transaction(async (db) => {
    if (commit) await db.$executeRaw`SELECT pg_advisory_xact_lock(9823403)`;
    const rules = await db.classificationRule.findMany({
      where: { isActive: true },
      orderBy: { priority: "desc" },
    });
    const current = await db.transaction.findMany({
      where: {
        accountId: account.id,
        OR: [
          { externalId: { in: lines.map((l) => l.externalId) } },
          {
            date: {
              gte: new Date(Math.min(...dates) - 3 * 86400000),
              lt: new Date(Math.max(...dates) + 4 * 86400000),
            },
          },
        ],
      },
      select: {
        externalId: true,
        type: true,
        date: true,
        amount: true,
        settledAmount: true,
        rawDescription: true,
      },
    });
    const identities = new Map(current.map((r) => [r.externalId, r]));
    const rows = lines.map((l) => {
      const old = identities.get(l.externalId);
      const type = l.amount < 0 ? ("EXPENSE" as const) : ("INCOME" as const);
      const amount = Math.abs(l.amount);
      const date = new Date(l.date + "T12:00:00Z");
      if (
        old &&
        (Number(old.amount) !== amount ||
          old.type !== type ||
          old.date.toISOString().slice(0, 10) !== l.date ||
          old.rawDescription !== l.description)
      )
        throw new Error("Identidade conflitante");
      const classified = classifyTransaction(
        {
          accountId: account.id,
          institution: account.institution,
          date,
          amount,
          type,
          description: l.description,
          rawDescription: l.description,
        },
        rules,
      );
      const possibleTransfer =
        !classified.isInternalTransfer &&
        (/mesma titularidade|conta pr[oó]pria|entre contas|transfer[eê]ncia interna|same person transfer/i.test(
          l.description,
        ) ||
          /fatura|card payment/i.test(l.description) ||
          (account.type === "CREDIT_CARD" && type === "INCOME"));
      const ambiguous =
        !l.id ||
        possibleTransfer ||
        current.some(
          (r) =>
            r.type === type &&
            Math.abs(+r.date - +date) <= 3 * 86400000 &&
            Math.abs(Number(r.settledAmount ?? r.amount)) === amount,
        );
      return {
        date,
        accountId: account.id,
        externalId: l.externalId,
        source: parsed.kind,
        type,
        amount,
        originalAmount: amount,
        originalCurrency: account.currency,
        settledAmount: amount,
        accountCurrency: account.currency,
        ...classified,
        description: l.description,
        rawDescription: l.description,
        reconciliation: old ? "EXISTING" : ("PENDING" as string),
        ambiguous,
      };
    });
    const fresh = rows.filter((r) => r.reconciliation !== "EXISTING");
    if (commit && fresh.length)
      await db.transaction.createMany({
        data: fresh.map(({ ambiguous, ...r }) => ({
          ...r,
          reconciliation: ambiguous ? "PENDING" : "CONFIRMED",
        })),
        skipDuplicates: true,
      });
    return rows.map((r) => ({
      date: r.date.toISOString().slice(0, 10),
      description: r.description,
      amount: r.amount * (r.type === "INCOME" ? 1 : -1),
      currency: account.currency,
      status: r.reconciliation === "EXISTING" ? "Já registrado" : r.ambiguous ? "Revisar" : "Novo",
    }));
  });
}
