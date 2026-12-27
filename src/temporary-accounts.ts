interface Credential {
  readonly salt: Uint8Array<ArrayBuffer>;
  readonly hash: ArrayBuffer;
}

/** Demo accounts only. Credentials stay in memory for the current page. */
export class TemporaryAccounts {
  private readonly accounts = new Map<string, Credential>();

  has(email: string): boolean {
    return this.accounts.has(email);
  }

  add(email: string, credential: Credential): void {
    this.accounts.set(email, credential);
  }

  clear(): void {
    this.accounts.clear();
  }

  async derive(password: string): Promise<Credential> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return { salt, hash: await this.hash(password, salt) };
  }

  async matches(email: string, password: string): Promise<boolean> {
    const credential = this.accounts.get(email);
    if (!credential) return false;
    const actual = new Uint8Array(await this.hash(password, credential.salt));
    return new Uint8Array(credential.hash).every((byte, index) => byte === actual[index]);
  }

  private async hash(password: string, salt: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 }, key, 256);
  }
}
