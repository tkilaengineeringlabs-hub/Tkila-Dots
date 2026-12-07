import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { googleCapabilities } from '../../shared/connectors.js';
import type { ConnectorStore, Credentials } from './store.js';
import { ConnectorVault } from './vault.js';
export interface ConnectorConfig {
  googleClientId?: string;
  googleClientSecret?: string;
  googleRedirectUri?: string;
  connectorEncryptionKey?: string;
}
export const hash = (text: string) =>
  createHash('sha256').update(text).digest('base64url');
export class GoogleOAuth {
  readonly vault: ConnectorVault;
  private refreshes = new Map<string, Promise<string>>();
  constructor(
    readonly store: ConnectorStore,
    readonly config: ConnectorConfig,
  ) {
    this.vault = new ConnectorVault(config.connectorEncryptionKey);
  }
  get configured() {
    try {
      const u = new URL(this.config.googleRedirectUri ?? '');
      return !!(
        this.config.googleClientId &&
        this.config.googleClientSecret &&
        this.vault.configured &&
        u.pathname === '/api/connectors/google/callback' &&
        !u.search &&
        !u.hash &&
        (u.protocol === 'https:' ||
          (u.protocol === 'http:' &&
            ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
      );
    } catch {
      return false;
    }
  }
  async response(url: string, init: RequestInit) {
    let r: Response;
    try {
      r = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: init.signal ?? AbortSignal.timeout(20000),
      });
    } catch {
      throw Error('Google connection failed.');
    }
    if (!r.ok) {
      const data = await r.json().catch(() => null);
      if (data?.error === 'invalid_grant')
        throw Error('Google needs to be reconnected.');
      throw Error(`Google request failed (HTTP ${r.status}).`);
    }
    return r.json();
  }
  start() {
    if (!this.configured) throw Error('Connectors are not configured.');
    const state = randomBytes(32).toString('base64url'),
      cookie = randomBytes(32).toString('base64url'),
      verifier = randomBytes(48).toString('base64url');
    this.store.saveState(
      hash(state),
      hash(cookie),
      this.vault.seal(verifier, `oauth:${this.store.ownerId}:${hash(state)}`),
    );
    const scopes = [
      ...new Set([
        'openid',
        'email',
        ...googleCapabilities.flatMap((c) => c.scopes),
      ]),
    ];
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: this.config.googleClientId!,
      redirect_uri: this.config.googleRedirectUri!,
      response_type: 'code',
      scope: scopes.join(' '),
      state,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      code_challenge: hash(verifier),
      code_challenge_method: 'S256',
    }).toString();
    return { url: url.href, cookie };
  }
  async callback(state: string, cookie: string, code: string) {
    if (!this.configured) throw Error('Connectors are not configured.');
    const record = this.store.takeState(hash(state), hash(cookie));
    if (!record) throw Error('OAuth request expired or is invalid.');
    const verifier = this.vault.open<string>(
      String(record.verifier),
      `oauth:${this.store.ownerId}:${hash(state)}`,
    );
    const tokens = await this.response('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.googleClientId!,
        client_secret: this.config.googleClientSecret!,
        redirect_uri: this.config.googleRedirectUri!,
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
      }),
    });
    if (
      typeof tokens.access_token !== 'string' ||
      typeof tokens.scope !== 'string'
    )
      throw Error('Google returned incomplete authorization.');
    const user = await this.response(
      'https://openidconnect.googleapis.com/v1/userinfo',
      { headers: { Authorization: `Bearer ${tokens.access_token}` } },
    );
    if (typeof user.sub !== 'string' || !user.email_verified)
      throw Error('Google returned incomplete authorization.');
    const existing = this.store.byExternal('google', user.sub),
      id = existing ? String(existing.id) : randomUUID();
    const old =
      existing && !tokens.refresh_token
        ? this.vault.open<Credentials>(
            String(existing.credentials),
            this.context(id),
          )
        : undefined;
    const credentials: Credentials = {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? old?.refreshToken,
      expiresAt:
        Date.now() + Math.max(0, Number(tokens.expires_in) || 0) * 1000,
    };
    if (!credentials.refreshToken)
      throw Error(
        'Google offline access was not granted. Reconnect with consent.',
      );
    const email = String(user.email ?? 'Google');
    const at = email.indexOf('@');
    this.store.saveAccount({
      id,
      provider: 'google',
      externalAccountId: user.sub,
      displayName:
        at > 0 ? email.slice(0, 1) + '•••' + email.slice(at) : 'Google',
      credentials: this.vault.seal(credentials, this.context(id)),
      scopes: tokens.scope.split(' '),
    });
    return id;
  }
  context(id: string) {
    return `account:${this.store.ownerId}:google:${id}`;
  }
  forceRefresh(id: string) {
    const account = this.store.account(id);
    if (!account) throw Error('Connected account not found.');
    const credentials = this.vault.open<Credentials>(
      String(account.credentials),
      this.context(id),
    );
    this.store.updateTokens(
      id,
      this.vault.seal({ ...credentials, expiresAt: 0 }, this.context(id)),
    );
    return this.accessToken(id);
  }
  async accessToken(id: string) {
    if (!this.configured) throw Error('Connectors are not configured.');
    const account = this.store.account(id);
    if (!account || account.status !== 'CONNECTED')
      throw Error('Google needs to be reconnected.');
    const credentials = this.vault.open<Credentials>(
      String(account.credentials),
      this.context(id),
    );
    if (credentials.expiresAt > Date.now() + 60000)
      return credentials.accessToken;
    const inFlight = this.refreshes.get(id);
    if (inFlight) return inFlight;
    const pending = (async () => {
      try {
        if (!credentials.refreshToken)
          throw Error('Google needs to be reconnected.');
        const tokens = await this.response(
          'https://oauth2.googleapis.com/token',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: this.config.googleClientId!,
              client_secret: this.config.googleClientSecret!,
              grant_type: 'refresh_token',
              refresh_token: credentials.refreshToken,
            }),
          },
        );
        if (typeof tokens.access_token !== 'string')
          throw Error('Google returned incomplete authorization.');
        if (!this.store.account(id))
          throw Error('Connected account not found.');
        this.store.updateTokens(
          id,
          this.vault.seal(
            {
              accessToken: tokens.access_token,
              refreshToken: tokens.refresh_token ?? credentials.refreshToken,
              expiresAt: Date.now() + (Number(tokens.expires_in) || 0) * 1000,
            },
            this.context(id),
          ),
        );
        if (typeof tokens.scope === 'string')
          this.store.updateScopes(id, tokens.scope.split(' '));
        return tokens.access_token;
      } catch (e) {
        if (
          e instanceof Error &&
          e.message === 'Google needs to be reconnected.'
        )
          this.store.reauth(id);
        throw e;
      } finally {
        this.refreshes.delete(id);
      }
    })();
    this.refreshes.set(id, pending);
    return pending;
  }
  async disconnect(id: string) {
    const account = this.store.account(id);
    let token: string | undefined;
    try {
      if (account && this.vault.configured) {
        const c = this.vault.open<Credentials>(
          String(account.credentials),
          this.context(id),
        );
        token = c.refreshToken ?? c.accessToken;
      }
    } catch {
      /* Deletion must work even if encryption key was lost. */
    }
    this.store.disconnect(id);
    if (token) {
      try {
        const r = await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token }),
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        return { revoked: r.ok };
      } catch {
        return { revoked: false };
      }
    }
    return { revoked: false };
  }
}
