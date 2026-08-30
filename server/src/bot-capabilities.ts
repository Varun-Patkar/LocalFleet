import { createHash, randomBytes } from "node:crypto";

interface CapabilityRecord {
  botId: string;
  expiresAt: number;
  revoked: boolean;
}

export interface BotCapabilityAuthorityOptions {
  ttlMs?: number;
  now?: () => number;
}

export class BotCapabilityAuthority {
  readonly #records = new Map<string, CapabilityRecord>();
  readonly #activeHashByBot = new Map<string, string>();
  readonly #ttlMs: number;
  readonly #now: () => number;

  constructor(options: BotCapabilityAuthorityOptions = {}) {
    this.#ttlMs = options.ttlMs ?? 5 * 60_000;
    this.#now = options.now ?? Date.now;
  }

  mint(botId: string): string {
    this.revokeBot(botId);
    const token = randomBytes(32).toString("base64url");
    const hash = this.#hash(token);
    this.#records.set(hash, { botId, expiresAt: this.#now() + this.#ttlMs, revoked: false });
    this.#activeHashByBot.set(botId, hash);
    return token;
  }

  authorize(token: string | undefined): { botId: string } | undefined {
    if (!token) return undefined;
    const record = this.#records.get(this.#hash(token));
    if (!record || record.revoked || record.expiresAt <= this.#now()) return undefined;
    return { botId: record.botId };
  }

  revokeBot(botId: string): void {
    const hash = this.#activeHashByBot.get(botId);
    if (!hash) return;
    const record = this.#records.get(hash);
    if (record) record.revoked = true;
    this.#activeHashByBot.delete(botId);
  }

  revokeAll(): void {
    for (const record of this.#records.values()) record.revoked = true;
    this.#activeHashByBot.clear();
  }

  inspectForTests(): Array<{ hash: string; botId: string; expiresAt: number; revoked: boolean }> {
    return [...this.#records].map(([hash, record]) => ({ hash, ...record }));
  }

  #hash(token: string): string {
    return createHash("sha256").update(token).digest("base64url");
  }
}
