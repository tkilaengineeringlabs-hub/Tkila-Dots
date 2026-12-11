import type {
  EngineCapabilities,
  EngineDescriptor,
  EngineId,
} from '../../shared/engines.js';
import { engineOperations } from '../../shared/engines.js';
import {
  EngineRegistry,
  type EngineAdapterDependencies,
  type EngineAdapterFactory,
} from './contract.js';

function capabilities(
  overrides: Partial<EngineCapabilities>,
): EngineCapabilities {
  const value = Object.fromEntries(
    engineOperations.map((operation) => [operation, 'unsupported']),
  ) as EngineCapabilities;
  return { ...value, ...overrides };
}

export const defaultEngineDescriptors: readonly EngineDescriptor[] = [
  {
    id: 'opencode',
    name: 'OpenCode',
    vendor: 'OpenCode',
    engineVersion: '1.19.6',
    documentationUrl: 'https://opencode.ai/docs/',
    capabilities: capabilities({
      validateConnection: 'partial',
      discoverCapabilities: 'supported',
      createSession: 'partial',
      executeTask: 'supported',
      getStatus: 'partial',
      streamEvents: 'partial',
      cancelTask: 'partial',
      resumeTask: 'partial',
      collectArtifacts: 'partial',
      healthCheck: 'supported',
    }),
    authMethods: ['cli_session', 'api_key'],
    credentialRefKinds: ['env', 'vault'],
    notes: [
      'Target runtime is OpenCode 1.19.6; the adapter generates the V1 configuration shape used by that release.',
      'Connection tests verify the CLI and discover models; they do not by themselves prove provider credentials or billing state.',
      'The CLI has no session-create command, so sessions start as pending until the first run captures the real session ID.',
      'Streaming events are replayed from sanitized session exports, not a live event stream.',
      'OpenAI-compatible providers include DeepSeek. NVIDIA NIM is available but disabled by default; enable via connection config.',
      'Artifacts come from Git changes and command output; no native artifact API is assumed.',
    ],
  },
  {
    id: 'codex',
    name: 'Codex',
    vendor: 'OpenAI',
    engineVersion: 'official CLI/SDK',
    documentationUrl: 'https://github.com/openai/codex',
    capabilities: capabilities({
      validateConnection: 'partial',
      discoverCapabilities: 'supported',
      createSession: 'partial',
      executeTask: 'partial',
      getStatus: 'partial',
      streamEvents: 'partial',
      cancelTask: 'partial',
      resumeTask: 'partial',
      collectArtifacts: 'partial',
      healthCheck: 'supported',
    }),
    authMethods: ['cli_session', 'api_key', 'oauth'],
    credentialRefKinds: ['env', 'vault'],
    notes: [
      'Targets Codex CLI 0.174.0 and the official ChatGPT/API-key authentication path. No substitute credentials or invented plan limits.',
      'Non-interactive execution uses codex exec --json. Session resume uses codex exec resume; getStatus and streamEvents are limited to adapter memory.',
      'Model discovery reads the official codex debug models catalog and hides non-listable internal models.',
      'Real task execution was not validated because the ChatGPT account hit its usage limit; executeTask remains partial until a real run succeeds.',
      'Artifacts come from Codex file-change events and Git changes; usage is read from turn.completed.',
    ],
  },
];

export function defaultEngineRegistry(
  factories: Partial<Record<EngineId, EngineAdapterFactory>> = {},
  dependencies?: EngineAdapterDependencies,
) {
  return new EngineRegistry(
    defaultEngineDescriptors,
    factories,
    dependencies ?? {
      env: {},
      resolveCredential: () => null,
    },
  );
}
