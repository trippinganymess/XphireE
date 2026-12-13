import {
  deleteProviderConfig,
  providerCredentialInputSchema,
  providerCredentialKeySchema,
  readWorkspaceProviderSettings,
  saveProviderConfig
} from "@opportunity-os/core";
import { apiError, authenticated, jsonBody, workspaceMutation } from "@/lib/api";

export function GET() {
  return authenticated(async (actor) => Response.json({
    providers: (await readWorkspaceProviderSettings(actor.workspaceId)).providers
  }));
}

export function PUT(request: Request) {
  return authenticated((actor) => jsonBody(request, providerCredentialInputSchema, async (input) => {
    return workspaceMutation(async () => {
      await saveProviderConfig(actor, input);
      return {
        providers: (await readWorkspaceProviderSettings(actor.workspaceId)).providers
      };
    });
  }));
}

export function DELETE(request: Request) {
  return authenticated(async (actor) => {
    const requested = new URL(request.url).searchParams.get("providerKey");
    const parsed = providerCredentialKeySchema.safeParse(requested);
    if (!parsed.success) {
      return apiError("Choose a valid provider.", 400);
    }
    return workspaceMutation(async () => {
      await deleteProviderConfig(actor, parsed.data);
      return {
        providers: (await readWorkspaceProviderSettings(actor.workspaceId)).providers
      };
    });
  });
}
