export type AgentRunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'waiting_tool'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'recovery_required';
export interface AgentRun {
  id: string;
  dotId: string;
  sourceType: 'chat' | 'task' | 'routine';
  sourceId: string;
  threadId: string;
  taskId: string | null;
  routineId: string | null;
  objective: string;
  status: AgentRunStatus;
  createdAt: number;
  startedAt: number | null;
  updatedAt: number;
  completedAt: number | null;
  iterationCount: number;
  toolCount: number;
  resumeCount: number;
  waitingApprovalId: string | null;
  result: string | null;
  error: string | null;
}
export interface AgentRunStep {
  id: number;
  runId: string;
  type: 'model' | 'tool' | 'approval' | 'system';
  tool: string | null;
  capability: string | null;
  status: string;
  startedAt: number;
  completedAt: number | null;
  summary: string;
  count: number | null;
  target?: string | null;
  exitCode?: number | null;
}
export const agentRunLimits = {
  maxIterations: 20,
  maxToolCalls: 40,
  timeoutMs: 90_000,
};
