import { z } from 'zod';
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const d = new Date(value + 'T00:00:00Z');
    return (
      Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value
    );
  });
export const scheduleSchema = z
  .object({
    kind: z.enum(['once', 'daily', 'weekly', 'interval', 'custom']),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    startDate: date,
    everyDays: z.number().int().min(1).max(365).default(1),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  })
  .strict()
  .refine((s) => s.kind !== 'weekly' || s.weekdays.length > 0, {
    message: 'Choose at least one weekday.',
  });
export const routineInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    objective: z.string().trim().min(3).max(4000),
    context: z.string().max(6000).default(''),
    timezone: z
      .string()
      .max(100)
      .refine(
        (zone) => {
          try {
            if (/^[+-]\d|^GMT[+-]/.test(zone)) return false;
            new Intl.DateTimeFormat('en', { timeZone: zone });
            return true;
          } catch {
            return false;
          }
        },
        { message: 'Choose a valid IANA timezone.' },
      ),
    schedule: scheduleSchema,
  })
  .strict();
export type RoutineInput = z.infer<typeof routineInput>;
export type RoutineSchedule = z.infer<typeof scheduleSchema>;
export interface DotRoutine extends RoutineInput {
  id: string;
  dotId: string;
  enabled: boolean;
  concurrencyPolicy: 'skip';
  createdAt: number;
  lastRunAt: number | null;
  nextRunAt: number | null;
  lastTaskId: string | null;
  lastError: string | null;
  deletedAt: number | null;
}
export interface RoutineOccurrence {
  attempts?: number;
  id: string;
  routineId: string;
  scheduledFor: number;
  manual: number;
  status: 'pending' | 'creating' | 'dispatched' | 'skipped' | 'failed';
  taskId: string | null;
  error: string | null;
  createdAt: number;
  lease: string | null;
  leaseUntil: number | null;
}
export interface WorkNotification {
  id: number;
  dotId: string;
  taskId: string | null;
  routineId: string | null;
  kind:
    | 'completed'
    | 'failed'
    | 'approval'
    | 'routine_failed'
    | 'retry'
    | 'approval_completed'
    | 'approval_failed'
    | 'approval_rejected'
    | 'approval_expired';
  approvalId?: string | null;
  createdAt: number;
  readAt: number | null;
}
