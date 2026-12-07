import { spawn } from 'node:child_process';
/** Owner-authorized host execution, deliberately distinct from Docker isolation. */
export class LocalProjectRunner {
  run(
    root: string,
    argv: string[],
    signal: AbortSignal,
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      signal.throwIfAborted();
      const child = spawn(argv[0], argv.slice(1), {
        cwd: root,
        shell: false,
        env: {
          PATH: process.env.PATH,
          HOME: '/tmp',
          CI: '1',
          NPM_CONFIG_UPDATE_NOTIFIER: 'false',
        },
        detached: process.platform !== 'win32',
      });
      const abort = () => {
        if (!child.pid) return;
        try {
          if (process.platform === 'win32') child.kill('SIGKILL');
          else process.kill(-child.pid, 'SIGKILL');
        } catch {
          /* process already exited */
        }
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      let stdout = '',
        stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout = (stdout + chunk.toString()).slice(0, 24000);
      });
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk.toString()).slice(0, 24000);
      });
      child.on('error', (error) => {
        stderr += error.message;
      });
      child.on('close', (code) => {
        signal.removeEventListener('abort', abort);
        resolve({ exitCode: code ?? -1, stdout, stderr });
      });
    });
  }
}
