import { traceDeveloperArguments } from '../developer/diagnostics.js';
import { isDeveloperRecoverable } from '../developer/contract.js';
import type { ChatMiddleware, ModelMessage } from '@tanstack/ai';
import type { AgentRunStore } from './store.js';
import { toolEffect } from '../../shared/tool-policy.js';

/** Hooks observe the existing TanStack loop; no second planner or provider. */
export function runMiddleware(
  store: AgentRunStore,
  id: string,
  authorize: (tool: string, args: unknown) => string | undefined,
  resume?: () => Promise<void>,
  fingerprint?: (tool: string, args: unknown) => string | undefined,
): ChatMiddleware {
  const cached = new Set<string>();
  const snapshot = (messages: ReadonlyArray<ModelMessage>) => {
    const saved = store.outputs(id);
    const copy: ModelMessage[] = [];
    for (const message of messages) {
      copy.push(message);
      if (message.role === 'assistant')
        for (const call of message.toolCalls ?? []) {
          const output = saved.get(call.id);
          if (
            output !== undefined &&
            !messages.some((m) => m.role === 'tool' && m.toolCallId === call.id)
          )
            copy.push({
              role: 'tool',
              toolCallId: call.id,
              content: JSON.stringify(output),
            });
        }
    }
    store.save(id, copy);
  };
  return {
    name: 'tkila-agent-run',
    onConfig: async (ctx, config) => {
      if (ctx.phase === 'init') {
        await resume?.();
        const saved = store.restore(id);
        if (saved?.length) return { messages: saved };
      }
      snapshot(config.messages);
    },
    onIteration: (ctx) => {
      store.iterate(id);
      snapshot(ctx.messages);
    },
    onBeforeToolCall: (ctx, call) => {
      store.finishModel(id);
      const run = store.get(id)!;
      if (run.status === 'waiting_approval')
        return {
          type: 'skip',
          result: { status: 'deferred', executed: false },
        };
      if (run.status !== 'running' && run.status !== 'waiting_tool')
        return { type: 'abort', reason: 'run_stopped' };
      if (!call.tool) throw Error('tool_unavailable');
      if (['project_edit_file', 'project_create_file'].includes(call.toolName))
        traceDeveloperArguments(
          'model_decoded',
          call.args,
          call.toolCall.function.arguments,
        );
      const capability = authorize(call.toolName, call.args);
      const reserved = store.reserve(
        id,
        ctx.messages,
        { ...call.toolCall, id: call.toolCallId },
        call.args,
        toolEffect(call.toolName),
        capability,
        fingerprint?.(call.toolName, call.args),
      );
      if (reserved.replay) cached.add(call.toolCallId);
      return reserved.replay
        ? { type: 'skip', result: reserved.result }
        : undefined;
    },
    onAfterToolCall: (ctx, info) => {
      if (!cached.has(info.toolCallId))
        store.result(
          id,
          info.toolCallId,
          info.result,
          info.ok || isDeveloperRecoverable(info.result),
        );
      snapshot(ctx.messages);
      if (!info.ok && !isDeveloperRecoverable(info.result))
        ctx.abort('tool_failed');
    },
    onToolPhaseComplete: (ctx, info) => {
      snapshot(ctx.messages);
      if (
        store.get(id)?.status === 'running' &&
        (info.needsClientExecution.length || info.needsApproval.length)
      )
        store.set(id, 'waiting_tool');
    },
    onShouldContinue: (_ctx, state) => {
      const run = store.get(id)!;
      if (run.status !== 'running') return false;
      if (
        state.lastTurnToolCallCount > 0 &&
        run.iterationCount >= store.limits.maxIterations
      ) {
        store.set(id, 'failed', 'iteration_limit');
        return false;
      }
      return true;
    },
    onFinish: (ctx) => {
      const final = ctx.messages
        .filter((message) => message.role === 'assistant')
        .at(-1);
      if (
        store.get(id)?.status === 'running' &&
        typeof final?.content === 'string' &&
        final.content.trim() &&
        !final.toolCalls?.length
      ) {
        store.complete(id, ctx.messages, final.content);
      } else {
        store.finishModel(id);
        snapshot(ctx.messages);
        if (store.get(id)?.status === 'running')
          store.set(id, 'failed', 'no_final_result');
      }
    },
    onError: () => {
      store.finishModel(id, true);
      if (store.get(id)?.status === 'running')
        store.set(id, 'failed', 'model_failed');
    },
    onAbort: (ctx) => {
      store.finishModel(id, true);
      if (store.get(id)?.status !== 'running') return;
      snapshot(ctx.messages);
      store.interrupt(id);
    },
  };
}
