import { corsHeaders, handleCors } from "../_shared/cors.ts";
import { createAdminClient, createUserClient, getAuthenticatedUser } from "../_shared/supabaseClient.ts";
import { GenerationStop, isReportUuid, previewConfigVersion, previewReportSelection, resolveGenerationContext,
  type SelectionRuntime } from "../_shared/report-generation.ts";

function reply(body: unknown, status: number) {
  return Response.json(body, { status, headers: { ...corsHeaders, "Cache-Control": "no-store" } });
}

export function createPreviewHandler(runtime?: SelectionRuntime) {
  return async (req: Request) => {
    const corsResponse = handleCors(req);
    if (corsResponse) return corsResponse;
    if (req.method !== "POST") return reply({ code: "method_not_allowed" }, 405);

    try {
      if (!await getAuthenticatedUser(req)) return reply({ code: "unauthenticated" }, 401);
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== "object" || Array.isArray(body) || !isReportUuid(body.clientId) ||
          Object.keys(body).some(key => !["clientId", "configVersionId", "window"].includes(key))) {
        return reply({ code: "invalid_request" }, 400);
      }
      const versionId = previewConfigVersion(body.configVersionId, body.window);
      const { data: client, error } = await createUserClient(req).from("clients")
        .select("id, agency_id, github_project_id").eq("id", body.clientId.toLowerCase()).maybeSingle();
      if (error) return reply({ code: "routing_unavailable" }, 503);
      if (!client) return reply({ code: "not_found" }, 404);

      const db = createAdminClient();
      const context = await resolveGenerationContext(db, client);
      return reply(await previewReportSelection(db, client, context, versionId, runtime), 200);
    } catch (error) {
      if (error instanceof GenerationStop) return reply({ code: error.code }, error.status);
      return reply({ code: "preview_unavailable" }, 503);
    }
  };
}

Deno.serve(createPreviewHandler());
