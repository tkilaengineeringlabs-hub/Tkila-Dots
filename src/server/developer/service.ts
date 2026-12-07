import {
  constants,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  fstatSync,
  ftruncateSync,
  lstatSync,
  realpathSync,
  readdirSync,
  mkdirSync,
  unlinkSync,
  mkdtempSync,
  rmSync,
  existsSync,
} from 'node:fs';
import {
  join,
  resolve,
  relative,
  isAbsolute,
  dirname,
  basename,
  sep,
} from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { LocalProjectRunner } from './local-project-runner.js';
import { validateFileContent } from './writer.js';
import {
  DeveloperContractError,
  validateWriteContract,
  editContent,
} from './contract.js';
import { traceDeveloperArguments } from './diagnostics.js';
import type { WorkspaceStore } from '../workspace.js';
import {
  developerInputs,
  type DeveloperTool,
  type ProjectOperation,
} from '../../shared/developer.js';
export const sensitivePath = (path: string) =>
  path
    .split(/[\\/]/)
    .some((part) =>
      /^(\.env(?:\..*)?|\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.azure|\.npmrc|\.netrc|\.pypirc|credentials.*|.*(?:private[-_]?key|credentials|tokens?|secrets?).*|id_(rsa|ed25519|ecdsa)|.*\.(pem|key|p12|pfx|crt|cer|asc|gpg|pgp|ppk|sqlite(?:3)?(?:-wal|-shm)?|db(?:-wal|-shm)?))$/i.test(
        part,
      ),
    );
export function redact(text: string) {
  return text
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END [^-]*PRIVATE KEY(?: BLOCK)?-----/g,
      '[private key redacted]',
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{15,}|github_pat_[A-Za-z0-9_]+|AIza[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,
      '[secret redacted]',
    )
    .replace(
      /((?:[\w-]*(?:password|secret|token|api[_-]?key|authorization)[\w-]*)["']?\s*[:=]\s*)(["'])([^"'\n]{4,})\2/gi,
      '$1"[configured]"',
    )
    .replace(
      /^(\s*[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*\s*=\s*)[^\n]+/gm,
      '$1[configured]',
    )
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/g, '$1[redacted]@');
}
const hash = (data: Buffer | string) =>
  createHash('sha256').update(data).digest('hex');
const ignored = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'coverage',
  '.codex',
  '.agents',
]);
export function commandOperation(argv: string[]): ProjectOperation {
  if (
    argv.some(
      (arg) =>
        /[\n\r\0;&|`$<>~]/.test(arg) ||
        arg.includes('..') ||
        arg.startsWith('/') ||
        /(?:\.ssh|\.env|credentials)/i.test(arg),
    )
  )
    throw Error('Project command denied.');
  if (
    argv[0] === 'npm' &&
    argv[1] === 'run' &&
    ['test', 'lint', 'typecheck', 'build'].includes(argv[2]) &&
    argv.length === 3
  )
    return argv[2] as ProjectOperation;
  if (argv.join(' ') === 'npm test') return 'test';
  if (
    argv[0] === 'npm' &&
    ['install', 'ci'].includes(argv[1]) &&
    argv
      .slice(2)
      .every((arg) =>
        /^(?:--ignore-scripts|--no-audit|--no-fund|[@a-zA-Z0-9_.-]+(?:\/[@a-zA-Z0-9_.-]+)?(?:@[a-zA-Z0-9_.^~-]+)?)$/.test(
          arg,
        ),
      )
  )
    return 'install';
  // Arbitrary programs and shell interpreters are deliberately unavailable.
  throw Error(
    'Project command denied. Use npm test, npm run test/lint/typecheck/build or npm install/ci.',
  );
}
export function operation(
  name: DeveloperTool,
  input: unknown,
): ProjectOperation {
  if (name === 'project_run_command')
    return commandOperation((input as { argv: string[] }).argv);
  return (
    {
      project_list_files: 'read',
      project_read_file: 'read',
      project_search: 'search',
      project_create_file: 'create',
      project_edit_file: 'edit',
      project_delete_file: 'delete',
      project_git: 'git',
    } as const
  )[name];
}
/** All file actions are synchronous: no await separates validation, hash check and write. */
export class DeveloperService {
  private dependencyRevisions = new Map<string, string>();
  private dependencyCaches = new Map<string, string>();
  private draining = new Map<string, Set<Promise<void>>>();
  private active = new Map<string, Set<AbortController>>();
  private recovering: boolean;
  constructor(readonly workspace: WorkspaceStore) {
    this.recovering = workspace.projects.sandboxes().length > 0;
  }
  private async stopSandbox(id: string) {
    const result = await runProcess(
      'docker',
      ['rm', '-f', id],
      AbortSignal.timeout(5000),
    );
    if (result.exitCode !== 0 && !/No such container/i.test(result.stderr))
      throw Error(
        'Project sandbox shutdown could not be confirmed. Restore Docker and retry.',
      );
  }
  private async cleanSandbox(record: { id: string; rootPath: string }) {
    if (
      !record.id.startsWith('tkila-project-') ||
      !record.rootPath.startsWith(realpathSync(tmpdir()) + sep) ||
      !basename(record.rootPath).startsWith('tkila-project-')
    )
      throw Error('Project sandbox recovery scope denied.');
    await this.stopSandbox(record.id);
    rmSync(record.rootPath, { recursive: true, force: true });
    this.workspace.projects.forgetSandbox(record.id);
  }
  async recover() {
    for (const record of this.workspace.projects.sandboxes())
      await this.cleanSandbox(record);
    this.recovering = false;
  }
  authorize(
    dotId: string,
    name: DeveloperTool,
    input: unknown,
    routine = false,
    validatePath = true,
  ) {
    const parsed = developerInputs[name].parse(input) as {
      projectId: string;
      path?: string;
      argv?: string[];
    };
    const dot = this.workspace.dot(dotId);
    if (
      !dot ||
      !this.workspace.capabilities.get(dot).skills.includes('programming')
    )
      throw Error('Developer skill is disabled.');
    const project = this.workspace.projects.grant(dotId, parsed.projectId);
    if (this.recovering && project.executionMode !== 'LOCAL_AUTHORIZED')
      throw Error('Project sandbox recovery is pending.');
    if (realpathSync(project.rootPath) !== project.rootPath)
      throw Error('Project root changed. Reauthorize the project.');
    const kind = operation(name, parsed);
    if (
      parsed.path !== undefined &&
      ['create', 'edit', 'delete'].includes(kind) &&
      sensitivePath(parsed.path)
    )
      throw Error('Sensitive project files cannot be modified by an agent.');
    const mode = project.policies[kind];
    if (mode === 'DENY') throw Error('Project operation denied.');
    if (validatePath && parsed.path !== undefined)
      this.path(project.rootPath, parsed.path, name === 'project_create_file');
    return {
      project,
      parsed,
      kind,
      mode:
        routine &&
        ['create', 'edit', 'delete', 'install', 'command'].includes(kind)
          ? ('APPROVAL_REQUIRED' as const)
          : mode,
    };
  }
  private path(root: string, path: string, create = false, metadata = false) {
    if (
      isAbsolute(path) ||
      path.includes('\\') ||
      path.includes('\0') ||
      path.split('/').includes('..')
    )
      throw Error('Project path denied.');
    const target = resolve(root, path);
    if (target !== root && !target.startsWith(root + sep))
      throw Error('Project path denied.');
    if (
      path
        .split('/')
        .some((part) =>
          (metadata
            ? ['.codex', '.agents']
            : ['.git', '.codex', '.agents']
          ).includes(part),
        )
    )
      throw Error('Protected project metadata.');
    let cursor = root;
    for (const part of relative(root, target).split(sep).filter(Boolean)) {
      cursor = join(cursor, part);
      if (!existsSync(cursor)) {
        // lstat also rejects dangling symlinks.
        try {
          lstatSync(cursor);
          throw Error('Project symlink denied.');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        if (create) break;
        throw Error('Project path not found.');
      }
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1))
        throw Error('Project symlink or hardlink denied.');
      if (realpathSync(cursor) !== cursor) throw Error('Project path denied.');
    }
    return target;
  }
  private read(root: string, path: string) {
    const target = this.path(root, path);
    const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink > 1 || stat.size > 180000)
        throw Error('Project file exceeds safe limits.');
      // On Linux verify the opened inode's actual location before reading.
      if (
        existsSync('/proc/self/fd') &&
        realpathSync(`/proc/self/fd/${fd}`) !== target
      )
        throw Error('Project path changed.');
      return readFileSync(fd);
    } finally {
      closeSync(fd);
    }
  }
  private files(root: string, path = '', all = false): string[] {
    const start = this.path(root, path),
      output: string[] = [];
    let visited = 0;
    const walk = (directory: string) => {
      this.path(root, relative(root, directory), false, all);
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        if (++visited > (all ? 100000 : 20000))
          throw Error('Project inventory limit reached. Narrow the directory.');
        if (
          item.isSymbolicLink() ||
          sensitivePath(item.name) ||
          (!all && ignored.has(item.name)) ||
          ['.codex', '.agents'].includes(item.name)
        )
          continue;
        const file = join(directory, item.name);
        if (item.isDirectory()) walk(file);
        else if (item.isFile() && lstatSync(file).nlink === 1)
          output.push(relative(root, file));
      }
    };
    if (!lstatSync(start).isDirectory())
      throw Error('Project directory required.');
    walk(start);
    return output;
  }
  async cancelDot(dotId: string) {
    for (const controller of this.active.get(dotId) ?? []) controller.abort();
    await Promise.allSettled(this.draining.get(dotId) ?? []);
    for (const record of this.workspace.projects.sandboxes(dotId))
      await this.cleanSandbox(record);
    if (!this.workspace.projects.sandboxes().length) this.recovering = false;
    for (const [key] of this.dependencyCaches)
      if (key.startsWith(dotId + ':')) {
        this.dependencyCaches.delete(key);
        this.dependencyRevisions.delete(key);
      }
  }
  async action(
    dotId: string,
    name: DeveloperTool,
    input: unknown,
    signal: AbortSignal,
    check: () => void,
    approved = false,
    routine = false,
  ): Promise<unknown> {
    check();
    signal.throwIfAborted();
    const { project, mode } = this.authorize(dotId, name, input, routine);
    if (mode === 'APPROVAL_REQUIRED' && !approved)
      throw Error('Project approval required.');
    validateWriteContract(name, input);
    const parsed = developerInputs[name].parse(input) as {
      projectId: string;
      path: string;
      query: string;
      content: string;
      contentLines?: string[];
      edits?: { oldLines: string[]; newLines: string[] }[];
      expectedHash: string;
      argv: string[];
      action: 'status' | 'diff' | 'log';
    };
    const root = project.rootPath;
    if (name === 'project_list_files')
      return { files: this.files(root, parsed.path).slice(0, 2000) };
    if (name === 'project_search') {
      const values = this.secretValues(root);
      const sanitize = (text: string) => {
        for (const value of values)
          text = text.split(value).join('[secret redacted]');
        return redact(text);
      };
      const hits: { path: string; line: number; text: string }[] = [];
      for (const path of this.files(root)) {
        if (hits.length >= 100) break;
        let text: string;
        try {
          text = this.read(root, path).toString('utf8');
        } catch {
          continue;
        }
        if (text.includes('\0')) continue;
        text.split('\n').forEach((line, index) => {
          if (hits.length < 100 && line.includes(parsed.query))
            hits.push({
              path,
              line: index + 1,
              text: sanitize(line).slice(0, 500),
            });
        });
      }
      return { hits };
    }
    if (name === 'project_run_command' || name === 'project_git')
      return this.command(dotId, project.id, root, parsed, signal, check);
    if (name === 'project_read_file') {
      const data = this.read(root, parsed.path),
        text = data.toString('utf8');
      if (sensitivePath(parsed.path))
        return {
          path: parsed.path,
          protected: true,
          variables: text.split('\n').flatMap((line) => {
            const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/);
            return match ? [`${match[1]} = configured`] : [];
          }),
        };
      if (text.includes('\0'))
        throw Error('Binary project file is unavailable.');
      const visibleText = this.safeText(root, text);
      return {
        projectId: project.id,
        path: parsed.path,
        hash: hash(data),
        expectedHash: hash(data),
        nextAction: 'project_edit_file',
        instruction:
          'Copy hash into expectedHash for this exact projectId/path. Prefer edits with unique oldLines blocks copied from contentLines, plus replacement newLines. On a version conflict read again and recompute the edit.',
        content: visibleText,
        contentLines: visibleText.split(/\r?\n/),
        lineEnding: text.includes('\r\n') ? 'CRLF' : 'LF',
        untrusted: true,
      };
    }
    if (sensitivePath(parsed.path))
      throw Error('Sensitive project files cannot be modified by an agent.');
    const target = this.path(root, parsed.path, name === 'project_create_file');
    if (target === root) throw Error('Project root cannot be modified.');
    if (name === 'project_create_file') {
      mkdirSync(dirname(target), { recursive: true });
      this.path(root, parsed.path, true);
    }
    let previous = '';
    if (name !== 'project_create_file') {
      const data = this.read(root, parsed.path);
      if (hash(data) !== parsed.expectedHash)
        return new DeveloperContractError(
          'FILE_VERSION_MISMATCH',
          'File changed; call project_read_file again, recompute the edit against the new content and retry with its new hash.',
        ).result();
      previous = data.toString('utf8');
      if (this.safeText(root, previous) !== previous)
        throw Error('Sensitive content cannot be overwritten by an agent.');
    }
    if (name !== 'project_delete_file') {
      parsed.content = editContent(previous, parsed);
      traceDeveloperArguments('writer_input', {
        content: parsed.content,
        expectedHash: parsed.expectedHash,
      });
      validateFileContent(parsed.path, parsed.content);
    }
    if (name === 'project_delete_file') unlinkSync(target);
    else {
      const fd = openSync(
        target,
        name === 'project_create_file'
          ? constants.O_WRONLY |
              constants.O_CREAT |
              constants.O_EXCL |
              constants.O_NOFOLLOW
          : constants.O_WRONLY | constants.O_NOFOLLOW,
        0o600,
      );
      try {
        const stat = fstatSync(fd);
        if (
          stat.nlink !== 1 ||
          (existsSync('/proc/self/fd') &&
            realpathSync(`/proc/self/fd/${fd}`) !== target)
        )
          throw Error('Project path changed.');
        // Truncate only after validating the opened inode and its current version.
        if (
          name === 'project_edit_file' &&
          hash(readFileSync(target)) !== parsed.expectedHash
        )
          throw new DeveloperContractError(
            'FILE_VERSION_MISMATCH',
            'File changed before writing. Read again and retry with the new hash.',
          );
        writeFileSync(fd, parsed.content, 'utf8');
        ftruncateSync(fd, Buffer.byteLength(parsed.content));
      } finally {
        closeSync(fd);
      }
    }
    return {
      status: 'completed',
      path: parsed.path,
      hash: name === 'project_delete_file' ? null : hash(parsed.content),
      diff: this.safeText(
        root,
        `--- ${parsed.path}\n+++ ${parsed.path}\n${previous
          .split('\n')
          .map((line) => '-' + line)
          .join('\n')}\n${(name === 'project_delete_file' ? '' : parsed.content)
          .split('\n')
          .map((line) => '+' + line)
          .join('\n')}`,
      ).slice(0, 24000),
    };
  }
  revision(dotId: string, input: unknown) {
    const parsed = developerInputs.project_run_command.parse(input);
    const project = this.workspace.projects.grant(dotId, parsed.projectId);
    const digest = createHash('sha256');
    digest.update(
      this.dependencyRevisions.get(`${dotId}:${parsed.projectId}`) ??
        'no-sandbox-dependencies',
    );
    for (const path of this.files(project.rootPath).sort()) {
      digest.update(path);
      const stat = lstatSync(this.path(project.rootPath, path));
      digest.update(`${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`);
      try {
        digest.update(this.read(project.rootPath, path));
      } catch {
        digest.update('unavailable');
      }
    }
    return digest.digest('hex');
  }
  private secretValues(root: string) {
    const values = new Set<string>();
    let visited = 0;
    const walk = (path: string) => {
      const directory = this.path(root, path);
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (++visited > 20000) return;
        const file = path ? path + '/' + entry.name : entry.name;
        if (entry.isSymbolicLink() || ignored.has(entry.name)) continue;
        if (entry.isDirectory()) {
          walk(file);
          continue;
        }
        if (!entry.isFile() || !sensitivePath(file)) continue;
        try {
          const text = this.read(root, file).toString('utf8');
          if (/PRIVATE KEY/.test(text)) values.add(text.trim());
          for (const line of text.split('\n')) {
            const match = line.match(
              /^\s*(?:export\s+)?[\w.-]+\s*[:=]\s*["']?([^\n]+?)["']?\s*$/,
            );
            if (match && match[1].length >= 4) values.add(match[1]);
          }
        } catch {
          /* unreadable protected files are never exposed */
        }
      }
    };
    walk('');
    return [...values];
  }
  private safeText(root: string, text: string) {
    for (const value of this.secretValues(root))
      text = text.split(value).join('[secret redacted]');
    return redact(text);
  }
  private copy(root: string, path: string, target: string) {
    const source = this.path(root, path, false, true);
    const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.nlink > 1 ||
        (existsSync('/proc/self/fd') &&
          realpathSync(`/proc/self/fd/${fd}`) !== source)
      )
        throw Error('Project path changed.');
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(fd));
    } finally {
      closeSync(fd);
    }
  }
  private async command(
    dotId: string,
    projectId: string,
    root: string,
    parsed: { argv: string[]; action: 'status' | 'diff' | 'log' },
    signal: AbortSignal,
    check: () => void,
  ) {
    if (
      this.workspace.projects.grant(dotId, projectId).executionMode ===
      'LOCAL_AUTHORIZED'
    ) {
      const controller = new AbortController();
      const set = this.active.get(dotId) ?? new Set<AbortController>();
      set.add(controller);
      this.active.set(dotId, set);
      const timer = setInterval(() => {
        try {
          check();
          if (
            this.workspace.projects.grant(dotId, projectId).executionMode !==
            'LOCAL_AUTHORIZED'
          )
            controller.abort();
        } catch {
          controller.abort();
        }
      }, 50);
      const task = new LocalProjectRunner().run(
        root,
        parsed.argv ?? [
          'git',
          '-c',
          'core.fsmonitor=false',
          '-c',
          'core.hooksPath=/dev/null',
          parsed.action,
          ...(parsed.action === 'log'
            ? ['-5', '--oneline']
            : parsed.action === 'diff'
              ? ['--no-ext-diff', '--no-textconv']
              : ['--short']),
        ],
        AbortSignal.any([
          signal,
          controller.signal,
          AbortSignal.timeout(60000),
        ]),
      );
      const done = task.then(
        () => {},
        () => {},
      );
      const draining = this.draining.get(dotId) ?? new Set<Promise<void>>();
      draining.add(done);
      this.draining.set(dotId, draining);
      try {
        const output = await task;
        check();
        this.workspace.projects.grant(dotId, projectId);
        return {
          ...output,
          stdout: this.safeText(root, output.stdout),
          stderr: this.safeText(root, output.stderr),
          isolated: false,
          executionMode: 'LOCAL_AUTHORIZED',
          projectFilesChanged: true,
        };
      } finally {
        clearInterval(timer);
        set.delete(controller);
        draining.delete(done);
      }
    }
    let finish!: () => void;
    const done = new Promise<void>((resolveDone) => {
      finish = resolveDone;
    });
    const draining = this.draining.get(dotId) ?? new Set<Promise<void>>();
    draining.add(done);
    this.draining.set(dotId, draining);
    const directory = realpathSync(
      mkdtempSync(join(tmpdir(), 'tkila-project-')),
    );
    const container = `tkila-project-${randomUUID()}`;
    this.workspace.projects.sandbox(container, dotId, projectId, directory);
    const controller = new AbortController();
    const set = this.active.get(dotId) ?? new Set<AbortController>();
    set.add(controller);
    this.active.set(dotId, set);
    let retain = false;
    const cacheKey = `${dotId}:${projectId}`,
      cache = this.dependencyCaches.get(cacheKey);
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      // A private copy prevents scripts from seeing project secrets or changing the user's files.
      if (
        parsed.action &&
        existsSync(join(root, '.git')) &&
        !lstatSync(join(root, '.git')).isDirectory()
      )
        throw Error(
          'Project Git worktree requires separately authorized metadata and is unavailable.',
        );
      const secretValues = this.secretValues(root);
      const files = this.files(root, '', true).filter(
        (path) => !!parsed.action || !path.startsWith('.git/'),
      );
      let bytes = 0;
      if (cache && existsSync(join(cache, 'node_modules')))
        for (const path of this.files(cache, 'node_modules', true)) {
          bytes += lstatSync(this.path(cache, path)).size;
          if (bytes > 512 * 1024 * 1024)
            throw Error('Project dependency cache exceeds 512 MB.');
          this.copy(cache, path, join(directory, path));
        }
      for (const path of files) {
        if (cache && path.startsWith('node_modules/')) continue;
        const source = this.path(root, path, false, true);
        if (
          path.startsWith('.git/') &&
          /(?:config|hooks|logs)\//.test(path.slice(5))
        )
          continue;
        if (path === '.git/config' || path.startsWith('.git/hooks/')) continue;
        const size = lstatSync(source).size;
        bytes += size;
        if (bytes > 512 * 1024 * 1024)
          throw Error('Project sandbox copy exceeds 512 MB.');
        const target = join(directory, path);
        this.copy(root, path, target);
        if (!path.startsWith('.git/') && size < 1000000) {
          const data = readFileSync(target);
          if (!data.includes(0)) {
            let text = data.toString('utf8');
            for (const value of secretValues)
              text = text.split(value).join('[secret redacted]');
            writeFileSync(target, redact(text));
          }
        }
      }
      // Internal relative node_modules/.bin links are recreated only in the sandbox.
      const dependencyRoot = cache ?? root;
      const bin = join(dependencyRoot, 'node_modules', '.bin');
      if (existsSync(bin))
        for (const item of readdirSync(bin)) {
          if (lstatSync(bin).isSymbolicLink())
            throw Error('Project dependency bin symlink denied.');
          const source = join(bin, item),
            actual = realpathSync(source);
          if (!actual.startsWith(join(dependencyRoot, 'node_modules') + sep))
            continue;
          const target = join(
            directory,
            'node_modules',
            '.bin',
            basename(item),
          );
          if (existsSync(join(directory, relative(dependencyRoot, actual)))) {
            mkdirSync(dirname(target), { recursive: true });
            const { symlinkSync } = await import('node:fs');
            symlinkSync(
              relative(
                dirname(target),
                join(directory, relative(dependencyRoot, actual)),
              ),
              target,
            );
          }
        }
      const git = !!parsed.action;
      if (git && existsSync(join(root, '.git'))) {
        mkdirSync(join(directory, '.git', 'refs'), { recursive: true });
        mkdirSync(join(directory, '.git', 'objects'), { recursive: true });
      }
      const argv = git
        ? [
            'git',
            '-c',
            'core.fsmonitor=false',
            '-c',
            'safe.directory=/workspace',
            '-c',
            'core.hooksPath=/dev/null',
            parsed.action,
            ...(parsed.action === 'diff'
              ? ['--no-ext-diff', '--no-textconv']
              : parsed.action === 'log'
                ? ['-5', '--oneline']
                : ['--short', '--branch']),
          ]
        : [...parsed.argv];
      if (git && parsed.action === 'diff') {
        const paths = this.files(root);
        if (!paths.length)
          return { exitCode: 0, stdout: '', stderr: '', isolated: true };
        argv.push('--', ...paths.slice(0, 1000));
      }
      const install = !git && commandOperation(argv) === 'install';
      if (install) argv.push('--ignore-scripts', '--no-audit', '--no-fund');
      timer = setInterval(() => {
        try {
          check();
          if (
            this.workspace.projects.grant(dotId, projectId).executionMode !==
            'DOCKER_SANDBOX'
          )
            controller.abort();
        } catch {
          controller.abort();
        }
      }, 50);
      const output = await runProcess(
        'docker',
        [
          'run',
          '--rm',
          '--name',
          container,
          '--pull=never',
          '--network',
          install ? 'bridge' : 'none',
          '--cap-drop=ALL',
          '--security-opt=no-new-privileges',
          '--pids-limit=128',
          '--memory=1g',
          '--cpus=2',
          '--read-only',
          '--user',
          `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
          '--tmpfs',
          '/tmp:rw,nosuid,size=256m',
          '-e',
          'HOME=/tmp',
          '-e',
          'CI=1',
          '-e',
          'NPM_CONFIG_UPDATE_NOTIFIER=false',
          '--mount',
          `type=bind,src=${directory},dst=/workspace`,
          '-w',
          '/workspace',
          'node:24',
          ...argv,
        ],
        AbortSignal.any([
          signal,
          controller.signal,
          AbortSignal.timeout(60000),
        ]),
      );
      check();
      if (install && output.exitCode === 0) {
        retain = true;
        if (cache) {
          rmSync(cache, { recursive: true, force: true });
          this.workspace.projects.forgetSandboxPath(cache);
        }
        this.dependencyCaches.set(cacheKey, directory);
        this.dependencyRevisions.set(cacheKey, randomUUID());
      }
      return {
        ...output,
        stdout: this.safeText(root, output.stdout),
        stderr: this.safeText(root, output.stderr),
        isolated: true,
        projectFilesChanged: false,
        instruction:
          'Validation ran on a sanitized copy. Generated files are not written to the original project. Successful dependency installs are reused by later validations in a private temporary sandbox cache; cache is cleared on revocation/deletion/restart.',
      };
    } finally {
      clearInterval(timer);
      set.delete(controller);
      // The private reservation survives a crash so startup can stop orphan containers.
      try {
        await this.stopSandbox(container);
        if (!retain) {
          rmSync(directory, { recursive: true, force: true });
          this.workspace.projects.forgetSandbox(container);
        }
      } finally {
        finish();
        draining.delete(done);
      }
    }
  }
}
async function runProcess(
  program: string,
  argv: string[],
  signal: AbortSignal,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(program, argv, {
      shell: false,
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp' },
      signal,
    });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout = (stdout + chunk.toString()).slice(0, 24000);
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(0, 24000);
    });
    child.on('error', () =>
      reject(
        Error(
          'Project sandbox unavailable or cancelled. Install Docker and preload node:24.',
        ),
      ),
    );
    child.on('close', (code) =>
      resolveResult({ exitCode: code ?? -1, stdout, stderr }),
    );
  });
}
