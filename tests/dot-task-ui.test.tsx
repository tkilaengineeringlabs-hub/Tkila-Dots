import { expect, it, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DotAvatar } from '../src/client/dots/DotAvatar';
import { transcriptContent } from '../src/client/ChatTranscript';
import { setLanguage } from '../src/client/i18n';
import { taskAvatarState } from '../src/client/tasks/state';
import type { Task } from '../src/shared/types';
afterEach(() => setLanguage('en'));
it('maps persisted task states to avatar states and preserves static indicators', () => {
  const base = { status: 'queued', phase: 'idle' } as Task;
  for (const [task, state] of [
    [base, 'idle'],
    [{ ...base, status: 'running', phase: 'thinking' }, 'thinking'],
    [{ ...base, status: 'running', phase: 'working' }, 'working'],
    [{ ...base, status: 'paused', phase: 'waiting_approval' }, 'waiting'],
    [{ ...base, status: 'completed', phase: 'completed' }, 'success'],
    [{ ...base, status: 'failed', phase: 'failed' }, 'error'],
  ] as const) {
    expect(taskAvatarState(task)).toBe(state);
    const markup = renderToStaticMarkup(<DotAvatar state={state} />);
    expect(markup).toContain(`data-state="${state}"`);
    if (state !== 'idle') expect(markup).toContain('dot-state-indicator');
  }
});
it('shows the original task objective and explicit approval instead of internal execution directives, without changing ordinary chat', () => {
  const message = {
    id: 'task-user',
    role: 'user' as const,
    content: 'Internal execution directives',
    metadata: { opendotsSource: 'dot_task', objective: 'My actual objective' },
  };
  expect(transcriptContent(message)).toBe('My actual objective');
  setLanguage('es');
  expect(
    transcriptContent({
      ...message,
      metadata: { ...message.metadata, approval: '¿Puedo guardar?' },
    }),
  ).toBe('Aprobado: ¿Puedo guardar?');
  expect(
    transcriptContent({
      id: 'chat',
      role: 'user',
      content: 'User-written chat',
    }),
  ).toBe('User-written chat');
});
it('groups actual persisted states and derives a short title without changing the objective', async () => {
  const { taskGroup, taskTitle } = await import('../src/client/tasks/groups');
  expect(taskGroup({ status: 'running', phase: 'working' } as Task)).toBe(
    'active',
  );
  expect(
    taskGroup({ status: 'paused', phase: 'waiting_approval' } as Task),
  ).toBe('waiting');
  for (const status of ['completed', 'failed', 'cancelled'] as const)
    expect(taskGroup({ status } as Task)).toBe(status);
  const task = {
    prompt: 'A concrete objective\nAdditional instructions',
  } as Task;
  expect(taskTitle(task)).toBe('A concrete objective');
  expect(task.prompt).toContain('Additional instructions');
});
