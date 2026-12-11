import type { EngineId } from '../../shared/engines.js';

export interface CircuitBreakerState {
  state: 'closed' | 'open' | 'half-open';
  failures: number;
  successes: number;
  lastFailureAt: number | null;
  lastSuccessAt: number | null;
  nextAttemptAt: number | null;
}

export interface CircuitBreakerConfig {
  failureThreshold: number;
  successThreshold: number;
  timeoutMs: number;
}

const defaultConfig: CircuitBreakerConfig = {
  failureThreshold: 5,
  successThreshold: 2,
  timeoutMs: 60_000,
};

export class CircuitBreaker {
  private states = new Map<string, CircuitBreakerState>();
  private readonly config: CircuitBreakerConfig;

  constructor(config: Partial<CircuitBreakerConfig> = {}) {
    this.config = { ...defaultConfig, ...config };
  }

  private getKey(engineId: EngineId, connectionId: string): string {
    return `${engineId}:${connectionId}`;
  }

  getState(engineId: EngineId, connectionId: string): CircuitBreakerState {
    const key = this.getKey(engineId, connectionId);
    return (
      this.states.get(key) ?? {
        state: 'closed',
        failures: 0,
        successes: 0,
        lastFailureAt: null,
        lastSuccessAt: null,
        nextAttemptAt: null,
      }
    );
  }

  recordSuccess(engineId: EngineId, connectionId: string): void {
    const key = this.getKey(engineId, connectionId);
    const state = this.getState(engineId, connectionId);
    state.successes += 1;
    state.lastSuccessAt = Date.now();
    state.failures = 0;

    if (
      state.state === 'half-open' &&
      state.successes >= this.config.successThreshold
    ) {
      state.state = 'closed';
      state.nextAttemptAt = null;
    }
    this.states.set(key, state);
  }

  recordFailure(
    engineId: EngineId,
    connectionId: string,
    _errorCode?: string,
  ): void {
    const key = this.getKey(engineId, connectionId);
    const state = this.getState(engineId, connectionId);
    state.failures += 1;
    state.lastFailureAt = Date.now();
    state.successes = 0;

    if (
      state.state === 'closed' &&
      state.failures >= this.config.failureThreshold
    ) {
      state.state = 'open';
      state.nextAttemptAt = Date.now() + this.config.timeoutMs;
    } else if (state.state === 'half-open') {
      state.state = 'open';
      state.nextAttemptAt = Date.now() + this.config.timeoutMs;
    }
    this.states.set(key, state);
  }

  canExecute(engineId: EngineId, connectionId: string): boolean {
    const state = this.getState(engineId, connectionId);
    if (state.state === 'closed') return true;
    if (state.state === 'open') {
      if (state.nextAttemptAt && Date.now() >= state.nextAttemptAt) {
        state.state = 'half-open';
        state.successes = 0;
        state.nextAttemptAt = null;
        this.states.set(this.getKey(engineId, connectionId), state);
        return true;
      }
      return false;
    }
    return true;
  }

  reset(engineId: EngineId, connectionId: string): void {
    this.states.delete(this.getKey(engineId, connectionId));
  }

  isAvailable(engineId: EngineId, connectionId: string): boolean {
    const state = this.getState(engineId, connectionId);
    if (state.state === 'closed') return true;
    if (state.state === 'open') {
      return state.nextAttemptAt !== null && Date.now() >= state.nextAttemptAt;
    }
    return true;
  }
}

export const engineCircuitBreaker = new CircuitBreaker();
