import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * 店铺 API 凭据加密模块（AES-256-GCM），对齐《整体架构方案》凭据安全边界：
 * 密钥默认存放在数据库同目录的 .cred.key 中，也可通过环境变量 INSPECTOR_CRED_KEY 指定；
 * 仅在后端发起签名请求时解密，接口返回永远脱敏。
 */
export class CredentialCipher {
  private readonly key: Buffer;

  constructor(dbPath: string) {
    if (process.env.INSPECTOR_CRED_KEY) {
      this.key = createHash('sha256').update(process.env.INSPECTOR_CRED_KEY, 'utf8').digest();
      return;
    }
    if (dbPath === ':memory:') {
      this.key = randomBytes(32);
      return;
    }
    const keyFile = resolve(dirname(dbPath), '.cred.key');
    if (existsSync(keyFile)) {
      const hex = readFileSync(keyFile, 'utf8').trim();
      this.key = Buffer.from(hex, 'hex');
    } else {
      mkdirSync(dirname(keyFile), { recursive: true });
      this.key = randomBytes(32);
      writeFileSync(keyFile, this.key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    }
  }

  encryptJson(obj: unknown): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const plain = Buffer.from(JSON.stringify(obj), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
  }

  decryptJson<T>(cipherText: string): T {
    const parts = cipherText.split('.');
    if (parts.length !== 3) {
      throw new Error('凭据密文格式损坏，请重新录入店铺授权凭据');
    }
    const [ivB64, tagB64, encB64] = parts;
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(encB64, 'base64')), decipher.final()]);
    return JSON.parse(plain.toString('utf8')) as T;
  }
}

export function maskSecret(val: string | undefined): string {
  if (!val) return '';
  if (val.length <= 6) return '****';
  return `${val.slice(0, 2)}****${val.slice(-4)}`;
}
