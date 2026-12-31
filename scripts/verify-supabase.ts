import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getVaultSession } from "../src/lib/auth-session";

// Deliberately independent of the app's URL, database and service role.
const config = z.object({
  VAULT_TEST_URL: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/),
  VAULT_TEST_ANON_KEY: z.string().min(1),
  VAULT_TEST_EMAIL: z.string().email().endsWith("@example.invalid"),
  VAULT_TEST_PASSWORD: z.string().min(8),
  VAULT_TEST_OWNER_ID: z.string().uuid(),
});

const tables = [...Object.values(Prisma.ModelName), "_prisma_migrations"];

async function verifyDenied(client: SupabaseClient) {
  for (const table of tables) {
    const result = await client.from(table).select("*").limit(1);
    assert.ok([401, 403].includes(result.status), `Acesso inesperado a ${table} (HTTP ${result.status})`);
    assert.equal(result.error?.code, "42501", `Permissão não comprovada em ${table}`);
  }
}

async function main() {
  const settings = config.safeParse(process.env);
  if (!settings.success) throw new Error("Configure somente a instância local de teste de A5.");
  const env = settings.data;
  const client = createClient(env.VAULT_TEST_URL, env.VAULT_TEST_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000) }) },
  });
  const policy = {
    ALLOWED_USER_EMAIL: env.VAULT_TEST_EMAIL,
    ALLOWED_USER_ID: env.VAULT_TEST_OWNER_ID,
    AUTH_REQUIRE_MFA: "1",
  };
  const { data, error } = await client.auth.signUp({
    email: `signup-${randomUUID()}@example.invalid`,
    password: randomUUID(),
  });
  assert.equal(error?.code, "signup_disabled");
  assert.ok(!data.user && !data.session);
  assert.equal((await client.auth.signInAnonymously()).error?.code, "anonymous_provider_disabled");
  await verifyDenied(client);

  const login = await client.auth.signInWithPassword({
    email: env.VAULT_TEST_EMAIL,
    password: env.VAULT_TEST_PASSWORD,
  });
  assert.ok(login.data.session && login.data.user?.id === env.VAULT_TEST_OWNER_ID);
  try {
    assert.equal((await getVaultSession(client, policy)).status, "MFA_REQUIRED");
    assert.equal((await getVaultSession(client, { ...policy, ALLOWED_USER_ID: randomUUID() })).status, "FORBIDDEN");
    await verifyDenied(client);
  } finally {
    const logout = await client.auth.signOut({ scope: "local" });
    assert.ok(!logout.error);
  }
  assert.equal((await getVaultSession(client, policy)).status, "UNAUTHENTICATED");
  console.log(`A5 aprovado no Supabase local. Cadastro, identidade, sessão e proteção de ${tables.length} tabelas.`);
}

void main().catch((error: unknown) => {
  // The SDK's error objects may contain sensitive request details.
  console.error(error instanceof assert.AssertionError ? "Falha de asserção em A5." : "Falha no ambiente local de A5.");
  process.exitCode = 1;
});
