import { createRevisionReviewHandler } from "../../functions/_shared/review-revision.ts";

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(await Deno.readTextFile(Deno.args[0]));
if (API_URL !== "http://127.0.0.1:54321" || !ANON_KEY || !SERVICE_ROLE_KEY) throw new Error("Expected disposable Auth");
Deno.env.set("SUPABASE_URL", API_URL);
Deno.env.set("SUPABASE_ANON_KEY", ANON_KEY);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_ROLE_KEY);
const handler = createRevisionReviewHandler();
Deno.serve({ hostname: "127.0.0.1", port: 54328 }, req =>
  new URL(req.url).pathname === "/review" ? handler(req) : new Response(null, { status: 404 }));
