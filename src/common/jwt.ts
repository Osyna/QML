import { createHmac, createPublicKey, KeyObject, sign, timingSafeEqual, verify } from 'crypto';

export type JwtAlg = 'HS256' | 'RS256' | 'EdDSA';
export type JwtPayload = Record<string, unknown> & { exp?: number; nbf?: number; iat?: number };

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');

/** Compact JWS. HS256 takes a shared secret, RS256/EdDSA a private KeyObject. */
export function signJwt(
  payload: JwtPayload,
  key: string | KeyObject,
  alg: JwtAlg,
  header: Record<string, unknown> = {},
): string {
  const input = `${b64(JSON.stringify({ alg, typ: 'JWT', ...header }))}.${b64(JSON.stringify(payload))}`;
  const signature =
    alg === 'HS256'
      ? createHmac('sha256', key as string)
          .update(input)
          .digest()
      : sign(alg === 'RS256' ? 'sha256' : null, Buffer.from(input), key as KeyObject);
  return `${input}.${b64(signature)}`;
}

export function decodeJwt(token: string): { header: any; payload: JwtPayload } {
  const [h, p] = String(token).split('.');
  return {
    header: JSON.parse(Buffer.from(h ?? '', 'base64url').toString()),
    payload: JSON.parse(Buffer.from(p ?? '', 'base64url').toString()),
  };
}

/**
 * Verify signature and time claims; throws on any problem. The algorithm is pinned by the
 * caller (never taken from the token header), which rules out alg-confusion attacks.
 */
export function verifyJwt(
  token: string,
  key: string | KeyObject | Record<string, unknown>,
  alg: JwtAlg,
  clockSkewSeconds = 60,
): JwtPayload {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const { header, payload } = decodeJwt(token);
  if (header.alg !== alg) throw new Error(`Unexpected token algorithm ${header.alg}`);
  const input = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], 'base64url');
  let ok: boolean;
  if (alg === 'HS256') {
    const expected = createHmac('sha256', key as string)
      .update(input)
      .digest();
    ok = expected.length === signature.length && timingSafeEqual(expected, signature);
  } else {
    const publicKey =
      key instanceof KeyObject ? key : createPublicKey({ key: key as any, format: 'jwk' });
    ok = verify(alg === 'RS256' ? 'sha256' : null, input, publicKey, signature);
  }
  if (!ok) throw new Error('Invalid token signature');
  const now = Date.now() / 1000;
  for (const claim of ['exp', 'nbf'] as const)
    if (payload[claim] !== undefined && !Number.isFinite(payload[claim]))
      throw new Error(`Invalid ${claim} claim`);
  if (payload.exp !== undefined && now > payload.exp + clockSkewSeconds)
    throw new Error('Token expired');
  if (payload.nbf !== undefined && now < payload.nbf - clockSkewSeconds)
    throw new Error('Token not yet valid');
  return payload;
}
