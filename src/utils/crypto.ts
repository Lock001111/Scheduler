// Real browser-native Web Crypto utilities (AES-GCM 256 + PBKDF2-SHA256)
// Supports wrapped Data Encryption Key (DEK) so admin password changes or
// recovery via security question / emergency key never lose encrypted data.

const PBKDF2_ITERATIONS = 100000;

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function randomBytes(len = 16): Uint8Array {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return arr;
}

export function generateCryptographicRecoveryKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(12);
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `REC-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

async function deriveKeyBits(secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits', 'deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']
  );
}

export async function createSecretVerifier(secret: string): Promise<{ salt: string; verifier: string }> {
  const salt = randomBytes(16);
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return {
    salt: toBase64(salt),
    verifier: toBase64(new Uint8Array(bits)),
  };
}

export async function verifySecret(secret: string, saltB64: string, expectedVerifierB64: string): Promise<boolean> {
  if (!secret || !saltB64 || !expectedVerifierB64) return false;
  try {
    const salt = fromBase64(saltB64);
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: salt as unknown as BufferSource,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      baseKey,
      256
    );
    const actual = toBase64(new Uint8Array(bits));
    if (actual.length !== expectedVerifierB64.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) {
      diff |= actual.charCodeAt(i) ^ expectedVerifierB64.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}

export async function generateDek(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function wrapDekWithSecret(dek: CryptoKey, secret: string, saltB64: string): Promise<string> {
  const salt = fromBase64(saltB64);
  const wrappingKey = await deriveKeyBits(secret, salt);
  const iv = randomBytes(12);
  const rawDek = await crypto.subtle.exportKey('raw', dek);
  const wrapped = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    wrappingKey,
    rawDek
  );
  return JSON.stringify({
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(wrapped)),
  });
}

export async function unwrapDekWithSecret(
  wrappedPayloadJson: string,
  secret: string,
  saltB64: string
): Promise<CryptoKey | null> {
  if (!wrappedPayloadJson || !secret || !saltB64) return null;
  try {
    const parsed = JSON.parse(wrappedPayloadJson) as { iv: string; ct: string };
    const salt = fromBase64(saltB64);
    const wrappingKey = await deriveKeyBits(secret, salt);
    const iv = fromBase64(parsed.iv);
    const ct = fromBase64(parsed.ct);
    const rawDek = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      wrappingKey,
      ct as unknown as BufferSource
    );
    return crypto.subtle.importKey('raw', rawDek, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  } catch {
    return null;
  }
}

export interface EncryptedStorageEnvelope {
  encrypted: true;
  alg: 'AES-GCM-256';
  iv: string;
  ciphertext: string;
}

export async function encryptJsonWithDek(data: unknown, dek: CryptoKey): Promise<EncryptedStorageEnvelope> {
  const iv = randomBytes(12);
  const enc = new TextEncoder();
  const plaintext = enc.encode(JSON.stringify(data));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    dek,
    plaintext
  );
  return {
    encrypted: true,
    alg: 'AES-GCM-256',
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ct)),
  };
}

export async function decryptJsonWithDek<T>(envelope: EncryptedStorageEnvelope, dek: CryptoKey): Promise<T> {
  const iv = fromBase64(envelope.iv);
  const ct = fromBase64(envelope.ciphertext);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    dek,
    ct as unknown as BufferSource
  );
  const dec = new TextDecoder();
  return JSON.parse(dec.decode(plainBuf)) as T;
}

export function isEncryptedEnvelope(val: unknown): val is EncryptedStorageEnvelope {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as EncryptedStorageEnvelope).encrypted === true &&
      typeof (val as EncryptedStorageEnvelope).iv === 'string' &&
      typeof (val as EncryptedStorageEnvelope).ciphertext === 'string'
  );
}

// Standalone password-encrypted backup file format (.enc.json)
export interface EncryptedBackupFileEnvelope {
  format: 'teknisi-shift-encrypted-backup-v2';
  alg: 'PBKDF2-SHA256+AES-GCM-256';
  salt: string;
  iv: string;
  ciphertext: string;
  createdAt: string;
}

export async function encryptBackupPayload(data: unknown, passphrase: string): Promise<EncryptedBackupFileEnvelope> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKeyBits(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as unknown as BufferSource }, key, plaintext);
  return {
    format: 'teknisi-shift-encrypted-backup-v2',
    alg: 'PBKDF2-SHA256+AES-GCM-256',
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ct)),
    createdAt: new Date().toISOString(),
  };
}

export async function decryptBackupPayload<T>(envelope: EncryptedBackupFileEnvelope, passphrase: string): Promise<T> {
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ct = fromBase64(envelope.ciphertext);
  const key = await deriveKeyBits(passphrase, salt);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    ct as unknown as BufferSource
  );
  return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
}

export function isEncryptedBackupFile(val: unknown): val is EncryptedBackupFileEnvelope {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as EncryptedBackupFileEnvelope).format === 'teknisi-shift-encrypted-backup-v2' &&
      typeof (val as EncryptedBackupFileEnvelope).salt === 'string' &&
      typeof (val as EncryptedBackupFileEnvelope).iv === 'string' &&
      typeof (val as EncryptedBackupFileEnvelope).ciphertext === 'string'
  );
}
