import { displayNameSchema, emailSchema, uuidSchema } from '@tandem/shared';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
}

export interface JwtService {
  sign(user: AuthenticatedUser): Promise<string>;
  verify(token: string): Promise<AuthenticatedUser | null>;
}

const jwtClaimsSchema = z.object({
  sub: uuidSchema,
  email: emailSchema,
  displayName: displayNameSchema
});

export function createJwtService(secret: string, expiresIn = '7d'): JwtService {
  const signingKey = new TextEncoder().encode(secret);

  return {
    async sign(user: AuthenticatedUser): Promise<string> {
      return new SignJWT({
        email: user.email,
        displayName: user.displayName
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(user.id)
        .setIssuedAt()
        .setExpirationTime(expiresIn)
        .sign(signingKey);
    },

    async verify(token: string): Promise<AuthenticatedUser | null> {
      try {
        const { payload } = await jwtVerify(token, signingKey, {
          algorithms: ['HS256']
        });
        const parsed = jwtClaimsSchema.safeParse(payload);
        if (!parsed.success) {
          return null;
        }
        return {
          id: parsed.data.sub,
          email: parsed.data.email,
          displayName: parsed.data.displayName
        };
      } catch {
        return null;
      }
    }
  };
}
