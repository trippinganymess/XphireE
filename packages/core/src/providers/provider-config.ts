import { createDb } from "@opportunity-os/db";
import { auditLogs, providerConfigs } from "@opportunity-os/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { LocalActor } from "../auth/local-owner";
import { loadConfig, type AppConfig } from "../config";
import { decryptSecret, encryptSecret } from "../security/crypto";
import {
  providerCredentialCatalog,
  providerCredentialFields,
  providerCredentialKeySchema,
  providerCredentialKeys,
  providerCredentialValueSchema,
  type ProviderCredentialCategory,
  type ProviderCredentialField,
  type ProviderCredentialFieldKind,
  type ProviderCredentialKey
} from "./credentials";
import type { ProviderHealthOverrides } from "./registry";

export { providerCredentialKeySchema } from "./credentials";

export class ProviderConfigError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ProviderConfigError";
  }
}

export const providerCredentialInputSchema = z.strictObject({
  providerKey: providerCredentialKeySchema,
  values: z.record(z.string(), z.string())
}).superRefine((input, ctx) => {
  const fields = new Map<string, ProviderCredentialField>(
    providerCredentialFields(input.providerKey).map((field) => [field.key, field])
  );
  const entries = Object.entries(input.values);
  if (!entries.length) {
    ctx.addIssue({ code: "custom", path: ["values"], message: "Enter at least one value." });
    return;
  }
  for (const [key, value] of entries) {
    const field = fields.get(key);
    if (!field) {
      ctx.addIssue({ code: "custom", path: ["values", key], message: "Unknown credential for this provider." });
      continue;
    }
    const parsed = providerCredentialValueSchema(field.kind).safeParse(value);
    if (!parsed.success) {
      ctx.addIssue({
        code: "custom",
        path: ["values", key],
        message: parsed.error.issues[0]?.message ?? "Invalid credential value."
      });
    }
  }
}).transform((input) => ({
  providerKey: input.providerKey,
  values: Object.fromEntries(
    Object.entries(input.values).map(([key, value]) => [key, value.trim()])
  )
}));

export type ProviderCredentialInput = z.infer<typeof providerCredentialInputSchema>;

export type ProviderConfigFieldSource = "workspace" | "environment" | "none";
export type ProviderConfigStatus = "Saved" | "Docker" | "Environment" | "Partial" | "Missing" | "Error";

export interface ProviderConfigFieldSummary {
  key: string;
  label: string;
  kind: ProviderCredentialFieldKind;
  hint?: string;
  saved: boolean;
  configured: boolean;
  source: ProviderConfigFieldSource;
}

export interface ProviderConfigSummary {
  key: ProviderCredentialKey;
  name: string;
  category: ProviderCredentialCategory;
  description: string;
  status: ProviderConfigStatus;
  saved: boolean;
  fields: ProviderConfigFieldSummary[];
  error?: string;
}

export interface WorkspaceProviderSettings {
  config: AppConfig;
  healthOverrides: ProviderHealthOverrides;
  providers: ProviderConfigSummary[];
}

interface ProviderConfigRow {
  providerKey: string;
  encryptedSecretsGcm: string | null;
  status: string;
}

interface ProviderSecretState {
  key: ProviderCredentialKey;
  values: Partial<Record<keyof AppConfig, string>>;
  savedFields: string[];
  error?: string;
}

const encryptedPayloadSchema = z.record(z.string(), z.string());

function readRows(workspaceId: string): Promise<ProviderConfigRow[]> {
  return createDb().select({
    providerKey: providerConfigs.providerKey,
    encryptedSecretsGcm: providerConfigs.encryptedSecretsGcm,
    status: providerConfigs.status
  }).from(providerConfigs).where(eq(providerConfigs.workspaceId, workspaceId));
}

function decodeRow(row: ProviderConfigRow, encryptionKey: string): ProviderSecretState | undefined {
  const parsedKey = providerCredentialKeySchema.safeParse(row.providerKey);
  if (!parsedKey.success) {
    return;
  }
  const key = parsedKey.data;
  const fields = providerCredentialFields(key);
  const allowed = new Map<string, ProviderCredentialField>(fields.map((field) => [field.key, field]));
  if (row.status !== "configured" || !row.encryptedSecretsGcm) {
    return { key, values: {}, savedFields: [], error: "Saved credentials are unavailable. Enter them again." };
  }

  try {
    const parsed = encryptedPayloadSchema.parse(JSON.parse(decryptSecret(row.encryptedSecretsGcm, encryptionKey)));
    const values: Partial<Record<keyof AppConfig, string>> = {};
    for (const [fieldKey, rawValue] of Object.entries(parsed)) {
      const field = allowed.get(fieldKey);
      if (!field) continue;
      const value = providerCredentialValueSchema(field.kind).safeParse(rawValue);
      if (!value.success) {
        return { key, values: {}, savedFields: [], error: "Saved credentials are invalid. Enter them again." };
      }
      values[field.key] = value.data;
    }
    const savedFields = fields.map((field) => field.key).filter((fieldKey) => Boolean(values[fieldKey]));
    if (!savedFields.length) {
      return { key, values: {}, savedFields: [], error: "Saved credentials are empty. Enter them again." };
    }
    return { key, values, savedFields };
  } catch {
    // Never surface decryption or payload details: they can identify stored ciphertext.
    return { key, values: {}, savedFields: [], error: "Saved credentials could not be decrypted. Enter them again." };
  }
}

function applySecrets(base: AppConfig, states: ProviderSecretState[]): AppConfig {
  const values: Partial<Record<keyof AppConfig, string>> = {};
  for (const state of states) {
    if (state.error) continue;
    for (const field of providerCredentialFields(state.key)) {
      const value = state.values[field.key];
      if (value) values[field.key] = value;
    }
  }
  return Object.assign({}, base, values) as AppConfig;
}

function summarize(config: AppConfig, states: ProviderSecretState[]): ProviderConfigSummary[] {
  return providerCredentialKeys.map((key) => {
    const definition = providerCredentialCatalog[key];
    const state = states.find((item) => item.key === key);
    const savedFields = new Set(state?.savedFields ?? []);
    const fields = providerCredentialFields(key).map((field): ProviderConfigFieldSummary => {
      const saved = savedFields.has(field.key);
      const configured = Boolean(config[field.key]);
      return {
        key: field.key,
        label: field.label,
        kind: field.kind,
        ...(field.hint ? { hint: field.hint } : {}),
        saved,
        configured,
        source: saved ? "workspace" : configured ? "environment" : "none"
      };
    });
    const complete = fields.every((field) => field.configured);
    const saved = Boolean(state?.savedFields.length);
    const status: ProviderConfigStatus = state?.error ? "Error" :
      key === "searxng" && !complete ? "Docker" :
      complete && saved ? "Saved" : complete ? "Environment" : saved ? "Partial" : "Missing";
    return {
      key,
      name: definition.name,
      category: definition.category,
      description: definition.description,
      status,
      saved,
      fields,
      ...(state?.error ? { error: state.error } : {})
    };
  });
}

export async function readWorkspaceProviderSettings(workspaceId: string): Promise<WorkspaceProviderSettings> {
  const base = loadConfig();
  const states = (await readRows(workspaceId)).flatMap((row) => {
    const state = decodeRow(row, base.ENCRYPTION_KEY);
    return state ? [state] : [];
  });
  const openRouterKey = states.find(({ key }) => key === "openrouter")?.values.OPENROUTER_API_KEY;
  const routing = openRouterKey ? loadConfig({ ...process.env, OPENROUTER_API_KEY: openRouterKey }) : base;
  const config = applySecrets(routing, states);
  const healthOverrides: ProviderHealthOverrides = {};
  for (const state of states) {
    if (state.error) healthOverrides[state.key] = { degraded: true };
  }
  return { config, healthOverrides, providers: summarize(config, states) };
}

/** Runtime config for workers: workspace-saved credentials override environment fallbacks. */
export async function loadWorkspaceConfig(workspaceId: string): Promise<AppConfig> {
  return (await readWorkspaceProviderSettings(workspaceId)).config;
}

export async function saveProviderConfig(actor: LocalActor, input: ProviderCredentialInput): Promise<void> {
  const config = loadConfig();
  const fields = providerCredentialFields(input.providerKey);
  const db = createDb();
  const [existingRow] = await db.select({
    providerKey: providerConfigs.providerKey,
    encryptedSecretsGcm: providerConfigs.encryptedSecretsGcm,
    status: providerConfigs.status
  }).from(providerConfigs).where(and(
    eq(providerConfigs.workspaceId, actor.workspaceId),
    eq(providerConfigs.providerKey, input.providerKey)
  ));

  let existing: Partial<Record<keyof AppConfig, string>> = {};
  if (existingRow) {
    const decoded = decodeRow(existingRow, config.ENCRYPTION_KEY);
    if (decoded?.error) {
      const replacement = fields.every((field) => Boolean(input.values[field.key]));
      if (!replacement) {
        throw new ProviderConfigError("Saved credentials could not be read. Enter every value for this provider again.", 409);
      }
    } else if (decoded) {
      existing = decoded.values;
    }
  }

  const merged: Partial<Record<keyof AppConfig, string>> = { ...existing };
  for (const field of fields) {
    const submitted = input.values[field.key];
    if (submitted) merged[field.key] = submitted;
  }
  const missing = fields.filter((field) => !merged[field.key]);
  if (missing.length) {
    throw new ProviderConfigError(
      `Enter ${missing.map((field) => `${field.label} (${field.key})`).join(", ")}.`,
      400
    );
  }

  const ciphertext = encryptSecret(
    JSON.stringify(Object.fromEntries(fields.map((field) => [field.key, merged[field.key]]))),
    config.ENCRYPTION_KEY
  );
  const savedFields = fields.filter((field) => Boolean(input.values[field.key])).map((field) => field.key);
  await db.transaction(async (tx) => {
    await tx.insert(providerConfigs).values({
      workspaceId: actor.workspaceId,
      providerKey: input.providerKey,
      encryptedSecretsGcm: ciphertext,
      status: "configured"
    }).onConflictDoUpdate({
      target: [providerConfigs.workspaceId, providerConfigs.providerKey],
      set: { encryptedSecretsGcm: ciphertext, status: "configured" }
    });
    await tx.insert(auditLogs).values({
      workspaceId: actor.workspaceId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "provider_config.saved",
      entityType: "provider_config",
      metadataJson: { providerKey: input.providerKey, fields: savedFields }
    });
  });
}

export async function deleteProviderConfig(actor: LocalActor, providerKey: ProviderCredentialKey): Promise<boolean> {
  return createDb().transaction(async (tx) => {
    const deleted = await tx.delete(providerConfigs).where(and(
      eq(providerConfigs.workspaceId, actor.workspaceId),
      eq(providerConfigs.providerKey, providerKey)
    )).returning({ providerKey: providerConfigs.providerKey });
    if (!deleted.length) return false;
    await tx.insert(auditLogs).values({
      workspaceId: actor.workspaceId,
      actorType: "user",
      actorUserId: actor.userId,
      action: "provider_config.removed",
      entityType: "provider_config",
      metadataJson: { providerKey }
    });
    return true;
  });
}
