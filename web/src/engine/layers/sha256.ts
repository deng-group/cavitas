/** SHA-256 (FIPS 180-4), for pages a browser gives no `crypto.subtle`: any plain `http://` address. */
const primes: number[] = [];
for (let n = 2; primes.length < 64; n++) if (primes.every(prime => n % prime)) primes.push(n);
const fractionBits = (value: number): number => (value % 1) * 2 ** 32 | 0;
const START = primes.slice(0, 8).map(prime => fractionBits(Math.sqrt(prime)));
const ROUND = Int32Array.from(primes, prime => fractionBits(Math.cbrt(prime)));

export function sha256(bytes: Uint8Array): string {
  const state = Int32Array.from(START), w = new Int32Array(64);
  const block = (view: DataView, at: number): void => {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = w[i - 16] + w[i - 7] + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3) + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10) | 0;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
      const first = h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + ROUND[i] + w[i] | 0;
      const second = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c) | 0;
      h = g; g = f; f = e; e = d + first | 0; d = c; c = b; b = a; a = first + second | 0;
    }
    state[0] += a; state[1] += b; state[2] += c; state[3] += d; state[4] += e; state[5] += f; state[6] += g; state[7] += h;
  };
  const whole = bytes.length - bytes.length % 64, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at < whole; at += 64) block(view, at);
  // The rest of the message, a one bit, zeros, and its length in bits.
  const left = bytes.length - whole, tail = new Uint8Array(left < 56 ? 64 : 128), end = new DataView(tail.buffer);
  tail.set(bytes.subarray(whole)); tail[left] = 0x80;
  end.setUint32(tail.length - 8, Math.floor(bytes.length / 2 ** 29)); end.setUint32(tail.length - 4, bytes.length * 8 >>> 0);
  for (let at = 0; at < tail.length; at += 64) block(end, at);
  return Array.from(state, word => (word >>> 0).toString(16).padStart(8, "0")).join("");
}

/** The digest of `bytes`, by the browser's own hashing where the page may use it. */
export async function digestOf(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) return sha256(bytes);
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
