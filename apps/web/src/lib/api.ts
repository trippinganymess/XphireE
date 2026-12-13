import { getLocalActor, type LocalActor } from "@opportunity-os/core";
import { z } from "zod";
import { auth } from "./auth";

export function apiError(error: string, status: number) {
  return Response.json({ error }, { status });
}

export async function authenticated(action: (actor: LocalActor) => Promise<Response>) {
  try {
    const session = await auth();
    const actor = await getLocalActor(session?.user?.email);
    if (!actor) return apiError("Sign in to access your workspace.", 401);
    return await action(actor);
  } catch (error) {
    console.error("Workspace API request failed", error instanceof Error ? error.name : typeof error);
    return apiError("The workspace request failed. Try again.", 500);
  }
}

export async function jsonBody<T extends z.ZodType>(request: Request, schema: T, action: (body: z.output<T>) => Promise<Response>) {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return apiError("Send an application/json request body.", 415);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("The request body is not valid JSON.", 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return apiError(issue ? `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}` : "Invalid input.", 400);
  }
  return action(parsed.data);
}

export async function workspaceMutation(action: () => Promise<unknown>) {
  try {
    return Response.json(await action());
  } catch (error) {
    if (error instanceof Error && "status" in error &&
      typeof error.status === "number" && [400, 404, 409, 422, 429, 503].includes(error.status)) {
      return apiError(error.message, error.status);
    }
    throw error;
  }
}
