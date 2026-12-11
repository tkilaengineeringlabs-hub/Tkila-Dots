import type {
  EngineArtifact,
  EngineCapabilityReport,
  EngineConnection,
  EngineConnectionCheck,
  EngineDescriptor,
  EngineErrorCode,
  EngineErrorInfo,
  EngineEvent,
  EngineHealth,
  EngineId,
  EngineOperation,
  EngineRunResult,
  EngineSession,
  EngineTaskRequest,
} from '../../shared/engines.js';
import { engineOperations } from '../../shared/engines.js';

export interface EngineAdapterContext {
  ownerId: string;
  connection: EngineConnection;
  credential: string | null;
  signal: AbortSignal;
}

export interface EngineAdapter {
  readonly engineId: EngineId;
  validateConnection(
    context: EngineAdapterContext,
  ): Promise<EngineConnectionCheck>;
  discoverCapabilities(
    context: EngineAdapterContext,
  ): Promise<EngineCapabilityReport>;
  createSession(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
  ): Promise<EngineSession>;
  executeTask(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
    session: EngineSession,
  ): Promise<EngineRunResult>;
  getStatus(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<EngineSession>;
  streamEvents(
    context: EngineAdapterContext,
    session: EngineSession,
  ): AsyncIterable<EngineEvent>;
  cancelTask(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<void>;
  resumeTask(
    context: EngineAdapterContext,
    request: EngineTaskRequest,
    session: EngineSession,
  ): Promise<EngineRunResult>;
  collectArtifacts(
    context: EngineAdapterContext,
    session: EngineSession,
  ): Promise<EngineArtifact[]>;
  healthCheck(context: EngineAdapterContext): Promise<EngineHealth>;
}

export interface EngineCommandOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export interface EngineCommandResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  truncated: boolean;
  spawnError: string | null;
}

export type EngineCommandRunner = (
  command: string,
  args: string[],
  options?: EngineCommandOptions,
) => Promise<EngineCommandResult>;

export interface EngineAdapterDependencies {
  env: Record<string, string | undefined>;
  resolveCredential: (reference: string) => string | null;
  runCommand?: EngineCommandRunner;
  opencodePath?: string;
  codexPath?: string;
}

export type EngineAdapterFactory = (
  dependencies: EngineAdapterDependencies,
) => EngineAdapter;

export class EngineAdapterError extends Error {
  readonly info: EngineErrorInfo;

  constructor(
    code: EngineErrorCode,
    message: string,
    options: {
      retryable?: boolean;
      retryAfterMs?: number | null;
      httpStatus?: number | null;
      providerCode?: string | null;
    } = {},
  ) {
    super(message);
    this.name = 'EngineAdapterError';
    this.info = {
      code,
      message,
      retryable: options.retryable ?? false,
      retryAfterMs: options.retryAfterMs ?? null,
      httpStatus: options.httpStatus ?? null,
      providerCode: options.providerCode ?? null,
    };
  }
}

export function engineErrorInfo(error: unknown): EngineErrorInfo {
  if (error instanceof EngineAdapterError) return error.info;
  if (error instanceof Error && error.name === 'AbortError')
    return {
      code: 'cancelled',
      message: 'Engine operation was cancelled.',
      retryable: false,
      retryAfterMs: null,
      httpStatus: null,
      providerCode: null,
    };
  return {
    code: 'unknown',
    message:
      error instanceof Error
        ? error.message.slice(0, 2000)
        : 'Unknown engine error.',
    retryable: false,
    retryAfterMs: null,
    httpStatus: null,
    providerCode: null,
  };
}

export function unsupportedEngineOperation(
  engineId: EngineId,
  operation: EngineOperation,
): EngineAdapterError {
  return new EngineAdapterError(
    'unsupported',
    `${engineId} does not support ${operation}.`,
  );
}

interface EngineRegistryEntry {
  descriptor: EngineDescriptor;
  factory?: EngineAdapterFactory;
}

export class EngineRegistry {
  private readonly entries = new Map<EngineId, EngineRegistryEntry>();
  private readonly dependencies: EngineAdapterDependencies;

  constructor(
    descriptors: readonly EngineDescriptor[],
    factories: Partial<Record<EngineId, EngineAdapterFactory>> = {},
    dependencies: EngineAdapterDependencies = {
      env: {},
      resolveCredential: () => null,
    },
  ) {
    this.dependencies = dependencies;
    for (const descriptor of descriptors)
      this.register(descriptor, factories[descriptor.id]);
  }

  register(descriptor: EngineDescriptor, factory?: EngineAdapterFactory) {
    for (const operation of engineOperations) {
      const level = descriptor.capabilities[operation];
      if (!level)
        throw new Error(
          `Engine ${descriptor.id} is missing the ${operation} capability.`,
        );
    }
    this.entries.set(descriptor.id, { descriptor, factory });
    return this;
  }

  list(): EngineDescriptor[] {
    return [...this.entries.values()]
      .map((entry) => entry.descriptor)
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  get(id: EngineId): EngineDescriptor | undefined {
    return this.entries.get(id)?.descriptor;
  }

  require(id: EngineId): EngineDescriptor {
    const descriptor = this.get(id);
    if (!descriptor) throw new Error(`Unknown engine: ${id}.`);
    return descriptor;
  }

  hasAdapter(id: EngineId) {
    return !!this.entries.get(id)?.factory;
  }

  adapter(id: EngineId): EngineAdapter {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`Unknown engine: ${id}.`);
    if (!entry.factory)
      throw new EngineAdapterError(
        'unsupported',
        `${entry.descriptor.name} adapter is not installed.`,
      );
    return entry.factory(this.dependencies);
  }
}
