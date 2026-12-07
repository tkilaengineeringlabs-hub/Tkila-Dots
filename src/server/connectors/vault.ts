import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
export class ConnectorVault {
  private key?: Buffer;
  constructor(value?: string) {
    if (value && /^[A-Za-z0-9+/]{43}=$/.test(value)) {
      const key = Buffer.from(value, 'base64');
      if (key.length === 32) this.key = key;
    }
  }
  get configured() {
    return !!this.key;
  }
  seal(value: unknown, context: string) {
    if (!this.key) throw Error('Connectors are not configured.');
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([
      cipher.update(JSON.stringify(value), 'utf8'),
      cipher.final(),
    ]);
    return [
      'v1',
      iv.toString('base64'),
      cipher.getAuthTag().toString('base64'),
      data.toString('base64'),
    ].join('.');
  }
  open<T>(value: string, context: string): T {
    if (!this.key) throw Error('Connectors are not configured.');
    try {
      const [version, iv, tag, data] = value.split('.');
      if (version !== 'v1') throw Error();
      const cipher = createDecipheriv(
        'aes-256-gcm',
        this.key,
        Buffer.from(iv, 'base64'),
      );
      cipher.setAAD(Buffer.from(context));
      cipher.setAuthTag(Buffer.from(tag, 'base64'));
      return JSON.parse(
        Buffer.concat([
          cipher.update(Buffer.from(data, 'base64')),
          cipher.final(),
        ]).toString('utf8'),
      );
    } catch {
      throw Error('Connector credentials cannot be decrypted.');
    }
  }
}
