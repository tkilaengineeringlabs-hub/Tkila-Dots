import type { Task } from '../../shared/types';
import type { DotAvatarState } from '../dots/DotAvatar';
export function taskAvatarState(task: Task): DotAvatarState {
  if (task.phase === 'waiting_approval') return 'waiting';
  if (task.status === 'completed') return 'success';
  if (task.status === 'failed') return 'error';
  if (task.status === 'running')
    return task.phase === 'working' ? 'working' : 'thinking';
  return 'idle';
}
export function dotWorkState(tasks: Task[]): DotAvatarState {
  const active =
    tasks.find((t) => t.phase === 'waiting_approval') ??
    tasks.find((t) => t.status === 'running');
  if (active) return taskAvatarState(active);
  const recent = tasks[0];
  return recent && Date.now() - recent.updatedAt < 15000
    ? taskAvatarState(recent)
    : 'idle';
}
