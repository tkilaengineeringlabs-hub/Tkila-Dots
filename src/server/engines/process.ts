import { spawn } from 'node:child_process';
import type { EngineCommandOptions, EngineCommandResult } from './contract.js';

const defaultMaxOutputBytes = 8 * 1024 * 1024;

function append(
  current: string,
  chunk: Buffer,
  limit: number,
  state: { bytes: number; truncated: boolean },
) {
  const remaining = limit - state.bytes;
  if (remaining <= 0) {
    state.truncated = true;
    return current;
  }
  state.bytes += chunk.length;
  if (chunk.length <= remaining) return current + chunk.toString('utf8');
  state.truncated = true;
  return current + chunk.subarray(0, remaining).toString('utf8');
}

export function runEngineCommand(
  command: string,
  args: string[],
  options: EngineCommandOptions = {},
): Promise<EngineCommandResult> {
  return new Promise((resolve) => {
    const limit = options.maxOutputBytes ?? defaultMaxOutputBytes;
    const state = { bytes: 0, truncated: false };
    let stdout = '',
      stderr = '',
      timedOut = false,
      aborted = false,
      spawnError: string | null = null,
      settled = false,
      killTimer: ReturnType<typeof setTimeout> | undefined;
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    const terminate = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try {
        if (process.platform === 'win32') child.kill(signal);
        else process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          /* already exited */
        }
      }
    };
    const finish = (exitCode: number | null, signal: string | null) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        signal,
        stdout,
        stderr,
        timedOut,
        aborted,
        truncated: state.truncated,
        spawnError,
      });
    };
    const stop = () => {
      terminate('SIGTERM');
      if (killTimer) return;
      killTimer = setTimeout(() => terminate('SIGKILL'), 2000);
      killTimer.unref?.();
    };
    const onAbort = () => {
      aborted = true;
      stop();
    };
    const timeout = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          stop();
        }, options.timeoutMs)
      : undefined;
    timeout?.unref?.();
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk, limit, state);
      if (state.truncated) stop();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk, limit, state);
      if (state.truncated) stop();
    });
    child.on('error', (error) => {
      spawnError = error.message;
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
  });
}
