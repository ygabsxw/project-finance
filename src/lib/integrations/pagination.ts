import { z } from "zod";

const MAX_PAGES = 1000;
const envelope = z.object({
  page: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
  results: z.unknown().array(),
});

export async function readNumberedPages<T>(
  request: (page: number) => Promise<unknown>,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  identity: (record: T) => string,
) {
  const records: T[] = [];
  const seen = new Set<string>();
  let total = -1;
  let totalPages = 1;
  let pages = 0;

  for (let page = 1; page <= totalPages; page++) {
    const response = envelope.parse(await request(page));
    pages++;
    if (page === 1) {
      total = response.total;
      totalPages = Math.max(1, response.totalPages);
    }
    if (response.page !== page || response.total !== total ||
        Math.max(1, response.totalPages) !== totalPages || totalPages > MAX_PAGES ||
        (total > 0 && response.results.length === 0)) throw new Error("INCOMPLETE_PAGE");
    for (const raw of response.results) {
      const record = schema.parse(raw);
      const id = identity(record);
      if (seen.has(id)) throw new Error("REPEATED_INVENTORY_ID");
      seen.add(id);
      records.push(record);
    }
  }
  if (records.length !== total) throw new Error("INCOMPLETE_INVENTORY");
  return { records, pages };
}

export async function readCursorPages<T>(
  request: (after?: string) => Promise<unknown>,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  identity: (record: T) => string,
) {
  const pageSchema = z.object({ results: z.array(schema), next: z.string().nullable() });
  const records: T[] = [];
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let after: string | undefined;

  for (let pages = 1; pages <= MAX_PAGES; pages++) {
    const response = pageSchema.parse(await request(after));
    for (const record of response.results) {
      const id = identity(record);
      if (ids.has(id)) throw new Error("REPEATED_INVENTORY_ID");
      ids.add(id);
      records.push(record);
    }
    if (response.next === null) return { records, pages };
    const cursor = new URL(response.next, "https://api.pluggy.ai").searchParams.get("after");
    if (!cursor || cursors.has(cursor)) throw new Error("INVALID_CURSOR");
    cursors.add(cursor);
    after = cursor;
  }

  throw new Error("INCOMPLETE_PAGE");
}

export function deadlineReader(deadline: number) {
  return async <T>(operation: () => Promise<T>): Promise<T> => {
    const time = Math.min(8_000, deadline - Date.now());
    if (time <= 0) throw new Error("SOURCE_DEADLINE");
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("SOURCE_DEADLINE")), time); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
