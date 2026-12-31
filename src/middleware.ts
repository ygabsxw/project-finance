import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { MFA_PATH } from "@/lib/auth-email";
import { getVaultSession } from "@/lib/auth-session";

const LOGIN_PATH = "/login";
const BEARER_ROUTES = new Set(["/api/cron/sync", "/api/webhook/shortcut"]);

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (
    pathname.startsWith("/_next") ||
    pathname === "/manifest.json" ||
    pathname.startsWith("/icons/") ||
    BEARER_ROUTES.has(pathname)
  ) {
    return NextResponse.next();
  }

  const isApi = pathname.startsWith("/api/");
  const isAuthPage = pathname === LOGIN_PATH || pathname === MFA_PATH;
  let response = NextResponse.next({ request });

  function carryCookies(target: NextResponse) {
    for (const cookie of response.cookies.getAll()) target.cookies.set(cookie);
    target.headers.set("Cache-Control", "no-store");
    return target;
  }

  function redirectTo(path: string, error?: string) {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    if (error) url.searchParams.set("error", error);
    return carryCookies(NextResponse.redirect(url, 303));
  }

  function denyApi() {
    return carryCookies(NextResponse.json({ error: "Acesso não autorizado." }, { status: 401 }));
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    if (pathname === LOGIN_PATH) return response;
    return isApi ? denyApi() : redirectTo(LOGIN_PATH, "config");
  }

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        const updated = NextResponse.next({ request });
        for (const cookie of response.cookies.getAll()) updated.cookies.set(cookie);
        for (const { name, value, options } of cookiesToSet) updated.cookies.set(name, value, options);
        response = updated;
      },
    },
  });

  const session = await getVaultSession(supabase).catch(() => null);
  if (session?.status === "AUTHORIZED") {
    return isAuthPage && request.method === "GET" ? redirectTo("/") : response;
  }
  if (session?.status === "MFA_REQUIRED") {
    if (pathname === MFA_PATH) return response;
    return isApi ? denyApi() : redirectTo(MFA_PATH);
  }
  if (session?.status === "FORBIDDEN") {
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  }

  if (pathname === LOGIN_PATH) return response;
  return isApi ? denyApi() : redirectTo(LOGIN_PATH, session?.status === "FORBIDDEN" ? "acesso" : undefined);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
