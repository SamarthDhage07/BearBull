import crypto from "crypto";
import { argon2id, argon2Verify } from "hash-wasm";

/**
 * Hashes a password with Argon2id (compatible with standard $argon2id$ PHC strings).
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return argon2id({
    password,
    salt,
    parallelism: 1,
    iterations: 3,
    memorySize: 65536, // 64 MiB
    hashLength: 32,
    outputType: "encoded",
  });
}

/**
 * Verifies a plaintext password against an Argon2id PHC string (or legacy scrypt string).
 */
export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  try {
    if (!storedHash || storedHash === "AGENT_NO_LOGIN") return false;
    if (storedHash.startsWith("$argon2")) {
      return await argon2Verify({ password, hash: storedHash });
    }
    if (storedHash.startsWith("$scrypt$")) {
      const [, , saltHex, hashHex] = storedHash.split("$");
      if (!saltHex || !hashHex) return false;
      const derived = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 32);
      const expected = Buffer.from(hashHex, "hex");
      return (
        derived.length === expected.length &&
        crypto.timingSafeEqual(derived, expected)
      );
    }
    return false;
  } catch {
    return false;
  }
}
