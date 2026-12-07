import { z } from 'zod';
import type { ToolEffect } from './tool-policy.js';
export const approvalModes = ['never', 'sensitive', 'always'] as const;
export type ApprovalMode = (typeof approvalModes)[number];
export interface ConnectorCapability {
  id: string;
  tool: string;
  effect: ToolEffect;
  scopes: string[];
  requiresApproval?: boolean;
}
export interface ConnectorDefinition {
  id: string;
  name: string;
  authType: 'oauth2' | 'unavailable';
  icon: 'google' | 'slack' | 'github';
  capabilities: ConnectorCapability[];
}
export const googleScope = (name: string) =>
  `https://www.googleapis.com/auth/${name}`;
export const googleCapabilities: ConnectorCapability[] = [
  {
    id: 'gmail.search',
    tool: 'gmail_search',
    effect: 'read',
    scopes: [googleScope('gmail.readonly')],
  },
  {
    id: 'gmail.read',
    tool: 'gmail_read_message',
    effect: 'read',
    scopes: [googleScope('gmail.readonly')],
  },
  {
    id: 'gmail.createDraft',
    tool: 'gmail_create_draft',
    effect: 'write',
    scopes: [googleScope('gmail.compose')],
  },
  {
    id: 'gmail.send',
    requiresApproval: true,
    tool: 'gmail_send_message',
    effect: 'external',
    scopes: [googleScope('gmail.send'), googleScope('gmail.compose')],
  },
  {
    id: 'calendar.listEvents',
    tool: 'calendar_list_events',
    effect: 'read',
    scopes: [
      googleScope('calendar.events.readonly'),
      googleScope('calendar.events'),
    ],
  },
  {
    id: 'calendar.checkAvailability',
    tool: 'calendar_check_availability',
    effect: 'read',
    scopes: [googleScope('calendar.freebusy')],
  },
  {
    id: 'calendar.createEvent',
    requiresApproval: true,
    tool: 'calendar_create_event',
    effect: 'write',
    scopes: [googleScope('calendar.events')],
  },
  {
    id: 'calendar.updateEvent',
    tool: 'calendar_update_event',
    effect: 'write',
    requiresApproval: true,
    scopes: [googleScope('calendar.events')],
  },
  {
    id: 'calendar.deleteEvent',
    tool: 'calendar_delete_event',
    effect: 'external',
    requiresApproval: true,
    scopes: [googleScope('calendar.events')],
  },
  {
    id: 'gmail.sendDraft',
    tool: 'gmail_send_draft',
    effect: 'external',
    requiresApproval: true,
    scopes: [googleScope('gmail.compose')],
  },
  {
    id: 'drive.search',
    tool: 'drive_search',
    effect: 'read',
    scopes: [googleScope('drive.readonly')],
  },
  {
    id: 'drive.read',
    tool: 'drive_read',
    effect: 'read',
    scopes: [googleScope('drive.readonly')],
  },
];
export const connectorCatalog: ConnectorDefinition[] = [
  {
    id: 'google',
    name: 'Google',
    icon: 'google',
    authType: 'oauth2',
    capabilities: googleCapabilities,
  },
  {
    id: 'slack',
    name: 'Slack',
    icon: 'slack',
    authType: 'unavailable',
    capabilities: [],
  },
  {
    id: 'github',
    name: 'GitHub',
    icon: 'github',
    authType: 'unavailable',
    capabilities: [],
  },
];
export interface ConnectedAccount {
  id: string;
  provider: string;
  displayName: string;
  scopes: string[];
  status: 'CONNECTED' | 'REAUTH_REQUIRED';
  createdAt: number;
  updatedAt: number;
}
export interface DotToolPermission {
  dotId: string;
  connectorId: string;
  accountId: string;
  capability: string;
  enabled: boolean;
  approvalMode: ApprovalMode;
}
export const permissionInput = z
  .object({
    accountId: z.string().max(100),
    capability: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[a-z][a-zA-Z0-9._-]*$/),
    enabled: z.boolean(),
    approvalMode: z.enum(approvalModes),
  })
  .strict();
export interface ToolExecution {
  id: string;
  dotId: string;
  taskId: string | null;
  routineId: string | null;
  connectorId: string;
  capability: string;
  startedAt: number;
  completedAt: number | null;
  status:
    | 'running'
    | 'completed'
    | 'failed'
    | 'waiting_approval'
    | 'rejected'
    | 'interrupted';
  approvalId: string | null;
  safeSummary: string;
  accountId?: string | null;
}
export const approvalStatuses = [
  'pending',
  'approved',
  'executing',
  'completed',
  'failed',
  'rejected',
  'expired',
] as const;
export type ApprovalStatus = (typeof approvalStatuses)[number];
export interface ConnectorApproval {
  id: string;
  dotId: string;
  tool: string;
  capability: string;
  effect: ToolEffect;
  input: unknown;
  status: ApprovalStatus;
  connectorId?: string;
  accountId?: string;
  conversationId?: string | null;
  routineId?: string | null;
  approvedAt?: number | null;
  rejectedAt?: number | null;
  executionStartedAt?: number | null;
  completedAt?: number | null;
  failedAt?: number | null;
  expiredAt?: number | null;
  resultSummary?: string | null;
  errorSummary?: string | null;
  inputSummary?: string;
  confirmation?: {
    provider: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    evidence: Record<string, unknown>;
  };
  transitions?: { status: ApprovalStatus; at: number }[];
  createdAt: number;
  result?: unknown;
  expiresAt?: number;
  accountName?: string;
  threadId?: string | null;
  preview?: ActionPreview;
  taskId?: string | null;
}
export interface ConnectorHub {
  providers: Array<
    ConnectorDefinition & {
      status: 'AVAILABLE' | 'NOT_CONFIGURED' | 'COMING_SOON';
    }
  >;
  accounts: ConnectedAccount[];
  permissions: DotToolPermission[];
  approvals: ConnectorApproval[];
  executions: ToolExecution[];
}

export interface ActionPreview {
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/** Public owner-scoped view; protected input and Google credentials remain server-side. */
export type ApprovalRequest = ConnectorApproval;
