import type {
  TargetProfileInput,
  UserProfileInput
} from "@opportunity-os/core";

import type { ProviderHealthItem } from "@/components/provider-health-cards";

export type TargetProfileRecord = TargetProfileInput & { id: string };

interface ApiErrorBody {
  error?: unknown;
}

async function parseError(response: Response): Promise<never> {
  let message = `Request failed (${response.status})`;
  try {
    const body = (await response.json()) as ApiErrorBody;
    if (typeof body.error === "string" && body.error.trim().length > 0) {
      message = body.error;
    }
  } catch {
    // Fall back to the status-based message when the body is not JSON.
  }
  throw new Error(message);
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init?.body) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(url, {
    ...init,
    headers,
    cache: "no-store"
  });

  if (!response.ok) {
    return parseError(response);
  }

  return (await response.json()) as T;
}

async function requestNoContent(url: string, init?: RequestInit): Promise<void> {
  const response = await fetch(url, {
    ...init,
    headers: { Accept: "application/json" },
    cache: "no-store"
  });

  if (!response.ok) {
    await parseError(response);
  }
}

export function fetchUserProfile(): Promise<{
  profile: UserProfileInput | null;
}> {
  return requestJson("/api/profiles/user");
}

export function saveUserProfile(
  profile: UserProfileInput
): Promise<{ profile: UserProfileInput }> {
  return requestJson("/api/profiles/user", {
    method: "PUT",
    body: JSON.stringify(profile)
  });
}

export function deleteUserProfile(): Promise<void> {
  return requestNoContent("/api/profiles/user", { method: "DELETE" });
}

export function fetchTargetProfiles(): Promise<{
  profiles: TargetProfileRecord[];
}> {
  return requestJson("/api/profiles/targets");
}

export function createTargetProfile(
  profile: TargetProfileInput
): Promise<{ profile: TargetProfileRecord }> {
  return requestJson("/api/profiles/targets", {
    method: "POST",
    body: JSON.stringify(profile)
  });
}

export function updateTargetProfile(
  id: string,
  profile: TargetProfileInput
): Promise<{ profile: TargetProfileRecord }> {
  return requestJson(`/api/profiles/targets/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(profile)
  });
}

export function deleteTargetProfile(id: string): Promise<void> {
  return requestNoContent(`/api/profiles/targets/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}

export function fetchProviderHealth(): Promise<{
  providers: ProviderHealthItem[];
}> {
  return requestJson("/api/providers/health");
}

export type ProviderConfigStatus =
  | "Saved"
  | "Docker"
  | "Environment"
  | "Partial"
  | "Missing"
  | "Error";

export interface ProviderConfigFieldSummary {
  key: string;
  label: string;
  kind: "secret" | "url" | "text";
  hint?: string;
  saved: boolean;
  configured: boolean;
  source: "workspace" | "environment" | "none";
}

export interface ProviderConfigSummary {
  key: string;
  name: string;
  category: "ai" | "search" | "ats" | "enrichment" | "mail";
  description: string;
  status: ProviderConfigStatus;
  saved: boolean;
  fields: ProviderConfigFieldSummary[];
  error?: string;
}

export function fetchProviderConfig(): Promise<{
  providers: ProviderConfigSummary[];
}> {
  return requestJson("/api/providers/config");
}

export function saveProviderConfig(
  providerKey: string,
  values: Record<string, string>
): Promise<{ providers: ProviderConfigSummary[] }> {
  return requestJson("/api/providers/config", {
    method: "PUT",
    body: JSON.stringify({ providerKey, values })
  });
}

export function deleteProviderConfig(
  providerKey: string
): Promise<{ providers: ProviderConfigSummary[] }> {
  return requestJson(
    `/api/providers/config?providerKey=${encodeURIComponent(providerKey)}`,
    { method: "DELETE" }
  );
}
