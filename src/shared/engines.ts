import { z } from 'zod';

export const engineIds = ['opencode', 'codex', 'jules'] as const;
export type EngineId = (typeof engineIds)[number];

export const engineOperations = [
  'validateConnection',
  'discoverCapabilities',
  'createSession',
  'executeTask',
  'getStatus',
  'streamEvents',
  'cancelTask',
  'resumeTask',
  'collectArtifacts',
  'healthCheck',
] as const;
export type EngineOperation = (typeof engineOperations)[number];

export const engineCapabilityLevels = [
  'supported',
  'partial',
  'unsupported',
] as const;
export type EngineCapabilityLevel = (typeof engineCapabilityLevels)[number];
export type EngineCapabilities = Record<EngineOperation, EngineCapabilityLevel>;

export const engineAuthMethods = [
  'api_key',
  'oauth',
  'cli_session',
  'service_account',
  'none',
] as const;
export type EngineAuthMethod = (typeof engineAuthMethods)[number];

export const engineProviderKinds = [
  'openai-compatible',
  'native',
  'cloud',
] as const;
export type EngineProviderKind = (typeof engineProviderKinds)[number];

export const reasoningLevels = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
] as const;
export type ReasoningLevel = (typeof reasoningLevels)[number];

export const engineConnectionStatuses = [
  'unverified',
  'connected',
  'degraded',
  'error',
  'disabled',
] as const;
export type EngineConnectionStatus = (typeof engineConnectionStatuses)[number];

export const engineHealthStatuses = [
  'healthy',
  'degraded',
  'unavailable',
  'unknown',
] as const;
export type EngineHealthStatus = (typeof engineHealthStatuses)[number];

export const engineJobStatuses = [
  'queued',
  'starting',
  'running',
  'waiting_approval',
  'waiting_input',
  'paused',
  'completed',
  'failed',
  'cancelled',
  'recovery_required',
] as const;
export type EngineJobStatus = (typeof engineJobStatuses)[number];

export const engineEventTypes = [
  'lifecycle',
  'status',
  'message',
  'tool',
  'command',
  'file',
  'test',
  'usage',
  'approval',
  'artifact',
  'error',
  'checkpoint',
] as const;
export type EngineEventType = (typeof engineEventTypes)[number];

export const engineArtifactKinds = [
  'patch',
  'commit',
  'pull_request',
  'file',
  'log',
  'test_report',
  'screenshot',
  'other',
] as const;
export type EngineArtifactKind = (typeof engineArtifactKinds)[number];

export const engineApprovalKinds = [
  'plan',
  'push',
  'pull_request',
  'install',
  'command',
  'delete',
  'network',
  'other',
] as const;
export type EngineApprovalKind = (typeof engineApprovalKinds)[number];

export const engineApprovalStatuses = [
  'pending',
  'approved',
  'denied',
  'expired',
  'cancelled',
] as const;
export type EngineApprovalStatus = (typeof engineApprovalStatuses)[number];

export const engineErrorCodes = [
  'auth',
  'rate_limited',
  'quota_exhausted',
  'capacity',
  'timeout',
  'network',
  'invalid_request',
  'unsupported',
  'cancelled',
  'conflict',
  'unknown',
] as const;
export type EngineErrorCode = (typeof engineErrorCodes)[number];

export interface EngineDescriptor {
  id: EngineId;
  name: string;
  vendor: string;
  engineVersion: string;
  documentationUrl: string;
  capabilities: EngineCapabilities;
  authMethods: EngineAuthMethod[];
  credentialRefKinds: Array<'env' | 'vault'>;
  notes: string[];
}

export interface EngineProviderDescriptor {
  id: string;
  name: string;
  kind: EngineProviderKind;
  baseUrl: string | null;
  documentationUrl: string | null;
}

export interface EngineModelDescriptor {
  engineId: EngineId;
  providerId: string;
  modelId: string;
  displayName: string;
  reasoningLevels: ReasoningLevel[];
  toolCalling: boolean | null;
  contextWindow: number | null;
  outputLimit: number | null;
  discoveredAt: number;
}

export interface EngineConnection {
  id: string;
  dotId: string | null;
  engineId: EngineId;
  label: string;
  credentialRef: string | null;
  config: Record<string, string | number | boolean | null>;
  enabled: boolean;
  status: EngineConnectionStatus;
  lastCheckedAt: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface EngineConnectionSummary extends Omit<
  EngineConnection,
  'credentialRef'
> {
  credentialConfigured: boolean;
  credentialKind: 'env' | 'vault' | null;
}

export interface EngineConnectionCheck {
  ok: boolean;
  status: EngineConnectionStatus;
  message: string;
  latencyMs: number | null;
  checkedAt: number;
  models: EngineModelDescriptor[];
}

export interface EngineHealth {
  ok: boolean;
  status: EngineHealthStatus;
  message: string;
  latencyMs: number | null;
  checkedAt: number;
}

export interface EngineCapabilityReport {
  engineId: EngineId;
  connectionId: string | null;
  capabilities: EngineCapabilities;
  providers: EngineProviderDescriptor[];
  models: EngineModelDescriptor[];
  checkedAt: number;
}

export interface EngineUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
  currency: string | null;
  source: 'provider' | 'estimated' | 'unreported';
}

export interface EngineErrorInfo {
  code: EngineErrorCode;
  message: string;
  retryable: boolean;
  retryAfterMs: number | null;
  httpStatus: number | null;
  providerCode: string | null;
}

export interface EngineSession {
  engineId: EngineId;
  externalSessionId: string;
  jobId: string;
  status: EngineJobStatus;
  createdAt: number;
  updatedAt: number;
  url: string | null;
}

export interface EngineTaskRequest {
  objective: string;
  workingDirectory: string;
  repository: {
    id: string;
    source: string | null;
    baseBranch: string | null;
  } | null;
  branch: string | null;
  providerId: string;
  modelId: string;
  reasoning: ReasoningLevel | null;
  autonomy: 'supervised' | 'autonomous';
  approvalMode: 'risk_based' | 'always' | 'never';
  timeoutMs: number | null;
  metadata: Record<string, unknown>;
}

export interface EngineRunResult {
  status: EngineJobStatus;
  summary: string;
  externalSessionId: string | null;
  usage: EngineUsage | null;
  artifacts: EngineArtifact[];
  error: EngineErrorInfo | null;
}

export interface EngineEvent {
  type: EngineEventType;
  status: EngineJobStatus | null;
  summary: string;
  data: Record<string, unknown> | null;
  createdAt: number;
}

export interface EngineArtifact {
  kind: EngineArtifactKind;
  uri: string;
  name: string | null;
  metadata: Record<string, unknown> | null;
}

export interface EngineCheckpoint {
  id: string;
  jobId: string;
  attemptId: string;
  sequence: number;
  summary: string;
  safeToResume: boolean;
  createdAt: number;
}

export interface EngineApproval {
  id: string;
  jobId: string;
  attemptId: string;
  kind: EngineApprovalKind;
  status: EngineApprovalStatus;
  summary: string;
  details: Record<string, unknown> | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface EngineTestSummary {
  passed: number;
  failed: number;
  skipped: number;
  summary: string;
}

export interface EngineJob {
  id: string;
  dotId: string;
  agentRunId: string | null;
  taskId: string | null;
  objective: string;
  status: EngineJobStatus;
  autonomy: 'supervised' | 'autonomous';
  repositoryId: string | null;
  branch: string | null;
  worktreePath: string | null;
  currentAttemptId: string | null;
  lastCheckpointId: string | null;
  progress: number;
  modifiedFiles: string[];
  testSummary: EngineTestSummary | null;
  resultSummary: string | null;
  error: EngineErrorInfo | null;
  idempotencyKey: string | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface EngineAttempt {
  id: string;
  jobId: string;
  attemptNumber: number;
  engineId: EngineId;
  providerId: string;
  modelId: string;
  reasoning: ReasoningLevel | null;
  connectionId: string | null;
  externalSessionId: string | null;
  status: EngineJobStatus;
  checkpointId: string | null;
  usage: EngineUsage | null;
  error: EngineErrorInfo | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface DotEngineConfig {
  dotId: string;
  engineId: EngineId;
  providerId: string;
  modelId: string;
  reasoning: ReasoningLevel | null;
  connectionId: string | null;
  fallbacks: EngineTarget[];
  autonomy: 'supervised' | 'autonomous';
  repositoryId: string | null;
  version: number;
  updatedAt: number;
}

export interface EngineTarget {
  engineId: EngineId;
  providerId: string;
  modelId: string;
  reasoning: ReasoningLevel | null;
  connectionId: string | null;
}

export interface EngineJobDetail {
  job: EngineJob;
  attempts: EngineAttempt[];
  events: EngineEventRecord[];
  artifacts: EngineArtifactRecord[];
  approvals: EngineApproval[];
  latestCheckpoint: EngineCheckpoint | null;
}

export interface EngineEventRecord extends EngineEvent {
  id: number;
  jobId: string;
  attemptId: string | null;
  sequence: number;
}

export interface EngineArtifactRecord extends EngineArtifact {
  id: string;
  jobId: string;
  attemptId: string;
  createdAt: number;
}

export const engineIdSchema = z.enum(engineIds);
export const reasoningLevelSchema = z.enum(reasoningLevels);
export const engineJobStatusSchema = z.enum(engineJobStatuses);
export const engineEventTypeSchema = z.enum(engineEventTypes);
export const engineArtifactKindSchema = z.enum(engineArtifactKinds);
export const engineApprovalKindSchema = z.enum(engineApprovalKinds);
export const engineApprovalStatusSchema = z.enum(engineApprovalStatuses);

const providerIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const modelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:@/+~-]*$/);
const shortText = z.string().trim().min(1).max(500);
const safeId = z.string().trim().min(1).max(200);

export const credentialRefSchema = z
  .string()
  .trim()
  .max(200)
  .regex(
    /^(?:env:[A-Z][A-Z0-9_]{0,127}|vault:[A-Za-z0-9][A-Za-z0-9._:/-]{0,180})$/,
  );

const sensitiveConfigKey =
  /(?:api[_-]?key|authorization|credential|password|secret|(?:^|[_-])token$|token$)/i;
const engineConnectionConfigValueSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .superRefine((value, context) => {
    for (const key of Object.keys(value))
      if (sensitiveConfigKey.test(key))
        context.addIssue({
          code: 'custom',
          message:
            'Engine connection secrets must use credentialRef, not config.',
          path: [key],
        });
  });

export const engineConnectionConfigSchema =
  engineConnectionConfigValueSchema.default({});

export const engineTargetSchema = z
  .object({
    engineId: engineIdSchema,
    providerId: providerIdSchema,
    modelId: modelIdSchema,
    reasoning: reasoningLevelSchema.nullable().default(null),
    connectionId: z.uuid().nullable().default(null),
  })
  .strict();

export const engineConnectionInputSchema = z
  .object({
    dotId: z.uuid().nullable().default(null),
    engineId: engineIdSchema,
    label: z.string().trim().min(1).max(120),
    credentialRef: credentialRefSchema.nullable().default(null),
    config: engineConnectionConfigSchema,
    enabled: z.boolean().default(true),
  })
  .strict();

export const engineConnectionPatchSchema = z
  .object({
    label: z.string().trim().min(1).max(120).optional(),
    credentialRef: credentialRefSchema.nullable().optional(),
    config: engineConnectionConfigValueSchema.optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

export const engineModelInputSchema = z
  .object({
    engineId: engineIdSchema,
    providerId: providerIdSchema,
    modelId: modelIdSchema,
    displayName: z.string().trim().min(1).max(160),
    reasoningLevels: z.array(reasoningLevelSchema).max(reasoningLevels.length),
    toolCalling: z.boolean().nullable().default(null),
    contextWindow: z.number().int().positive().nullable().default(null),
    outputLimit: z.number().int().positive().nullable().default(null),
  })
  .strict();

export const dotEngineConfigInputSchema = z
  .object({
    engineId: engineIdSchema,
    providerId: providerIdSchema,
    modelId: modelIdSchema,
    reasoning: reasoningLevelSchema.nullable().default(null),
    connectionId: z.uuid().nullable().default(null),
    fallbacks: z.array(engineTargetSchema).max(8).default([]),
    autonomy: z.enum(['supervised', 'autonomous']).default('supervised'),
    repositoryId: safeId.nullable().default(null),
  })
  .strict();

export const engineJobInputSchema = z
  .object({
    dotId: z.uuid(),
    agentRunId: z.uuid().nullable().default(null),
    taskId: z.uuid().nullable().default(null),
    objective: z.string().trim().min(3).max(4000),
    autonomy: z.enum(['supervised', 'autonomous']).default('supervised'),
    repositoryId: safeId.nullable().default(null),
    branch: safeId.nullable().default(null),
    idempotencyKey: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const engineAttemptInputSchema = z
  .object({
    engineId: engineIdSchema,
    providerId: providerIdSchema,
    modelId: modelIdSchema,
    reasoning: reasoningLevelSchema.nullable().default(null),
    connectionId: z.uuid().nullable().default(null),
  })
  .strict();

export const engineTestSummarySchema = z
  .object({
    passed: z.number().int().min(0),
    failed: z.number().int().min(0),
    skipped: z.number().int().min(0),
    summary: z.string().max(2000),
  })
  .strict();

export const engineErrorInfoSchema = z
  .object({
    code: z.enum(engineErrorCodes),
    message: z.string().max(2000),
    retryable: z.boolean(),
    retryAfterMs: z.number().int().min(0).nullable(),
    httpStatus: z.number().int().min(100).max(599).nullable(),
    providerCode: z.string().max(200).nullable(),
  })
  .strict();

export const engineUsageSchema = z
  .object({
    inputTokens: z.number().int().min(0).nullable(),
    outputTokens: z.number().int().min(0).nullable(),
    totalTokens: z.number().int().min(0).nullable(),
    costUsd: z.number().min(0).nullable(),
    currency: z.string().max(12).nullable(),
    source: z.enum(['provider', 'estimated', 'unreported']),
  })
  .strict();

export const engineJobPatchSchema = z
  .object({
    status: engineJobStatusSchema.optional(),
    repositoryId: safeId.nullable().optional(),
    branch: safeId.nullable().optional(),
    worktreePath: z.string().trim().min(1).max(1000).nullable().optional(),
    currentAttemptId: z.uuid().nullable().optional(),
    lastCheckpointId: z.uuid().nullable().optional(),
    progress: z.number().int().min(0).max(100).optional(),
    modifiedFiles: z.array(safeId).max(2000).optional(),
    testSummary: engineTestSummarySchema.nullable().optional(),
    resultSummary: z.string().max(4000).nullable().optional(),
    error: engineErrorInfoSchema.nullable().optional(),
  })
  .strict();

export const engineAttemptPatchSchema = z
  .object({
    status: engineJobStatusSchema.optional(),
    externalSessionId: z.string().trim().min(1).max(500).nullable().optional(),
    checkpointId: z.uuid().nullable().optional(),
    usage: engineUsageSchema.nullable().optional(),
    error: engineErrorInfoSchema.nullable().optional(),
  })
  .strict();

export const engineEventInputSchema = z
  .object({
    type: engineEventTypeSchema,
    status: engineJobStatusSchema.nullable().default(null),
    summary: shortText,
    data: z.record(z.string(), z.unknown()).nullable().default(null),
  })
  .strict();

export const engineCheckpointInputSchema = z
  .object({
    summary: shortText,
    safeToResume: z.boolean().default(true),
    payload: z.unknown().optional(),
  })
  .strict();

export const engineArtifactInputSchema = z
  .object({
    kind: engineArtifactKindSchema,
    uri: z.string().trim().min(1).max(2000),
    name: z.string().trim().max(200).nullable().default(null),
    metadata: z.record(z.string(), z.unknown()).nullable().default(null),
  })
  .strict();

export const engineApprovalInputSchema = z
  .object({
    kind: engineApprovalKindSchema,
    summary: shortText,
    details: z.record(z.string(), z.unknown()).nullable().default(null),
  })
  .strict();

export function credentialKind(
  reference: string | null,
): 'env' | 'vault' | null {
  if (!reference) return null;
  return reference.startsWith('env:')
    ? 'env'
    : reference.startsWith('vault:')
      ? 'vault'
      : null;
}
