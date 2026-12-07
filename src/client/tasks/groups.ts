import type { Task } from '../../shared/types';
export const taskGroups = [
  'active',
  'waiting',
  'completed',
  'failed',
  'cancelled',
] as const;
export function taskGroup(task: Task): (typeof taskGroups)[number] {
  if (task.phase === 'waiting_approval' || task.status === 'paused')
    return 'waiting';
  if (task.status === 'completed') return 'completed';
  if (task.status === 'failed') return 'failed';
  if (task.status === 'cancelled') return 'cancelled';
  return 'active';
}
export function taskTitle(task: Task) {
  const title = task.prompt.trim().split('\n')[0];
  return title.length > 100 ? title.slice(0, 100) + '…' : title;
}
