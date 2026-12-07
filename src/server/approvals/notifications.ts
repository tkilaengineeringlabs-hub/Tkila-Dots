import type { Store } from '../store.js';
export interface ApprovalNotification {
  approvalId: string;
  dotId: string;
  taskId: string | null;
  routineId: string | null;
  kind:
    | 'approval'
    | 'approval_completed'
    | 'approval_failed'
    | 'approval_rejected'
    | 'approval_expired';
  // Relative deep link only: never put OAuth credentials or owner bearer tokens in URLs.
  url: string;
}
export interface NotificationProvider {
  notify(event: ApprovalNotification): void | Promise<void>;
}
/** Future Web Push adapters implement NotificationProvider; no push credentials/subscriptions are fabricated. */
export class NotificationService {
  private providers: NotificationProvider[];
  constructor(store: Store) {
    this.providers = [
      {
        notify: (event) =>
          store.routines.notify(
            `approval:${event.approvalId}:${event.kind}`,
            event.dotId,
            event.taskId,
            event.routineId,
            event.kind,
            event.approvalId,
          ),
      },
    ];
  }
  register(provider: NotificationProvider) {
    this.providers.push(provider);
  }
  publish(row: Record<string, unknown>, kind: ApprovalNotification['kind']) {
    const event: ApprovalNotification = {
      approvalId: String(row.id),
      dotId: String(row.dotId),
      taskId: row.taskId ? String(row.taskId) : null,
      routineId: row.routineId ? String(row.routineId) : null,
      kind,
      url: `/approvals/${encodeURIComponent(String(row.id))}`,
    };
    for (const provider of this.providers) {
      try {
        void Promise.resolve(provider.notify(event)).catch(() => {});
      } catch {
        /* Notification failure never changes execution success or causes replay. */
      }
    }
  }
  notifyApprovalRequested(row: Record<string, unknown>) {
    this.publish(row, 'approval');
  }
  notifyApprovalCompleted(row: Record<string, unknown>) {
    this.publish(row, 'approval_completed');
  }
  notifyApprovalFailed(row: Record<string, unknown>) {
    this.publish(row, 'approval_failed');
  }
}
