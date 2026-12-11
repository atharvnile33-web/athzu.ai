import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import fs from 'fs';
import path from 'path';
import {
  isAppUserRemoved,
  upsertAppUserRegistry,
} from '../database/db_manager.ts';

export const MAKER_EMAIL = 'atharvnile33@gmail.com';
const AUTHOR_PASSCODE = (process.env.ATHZU_AUTHOR_PASSCODE || '2name@24').trim();
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32);
const AUTHOR_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

function getSessionSecret(): Buffer {
  const envSecret = (process.env.ATHZU_SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return EPHEMERAL_SESSION_SECRET;
}

export function isMakerEmail(email?: string | null): boolean {
  return Boolean(email && email.trim().toLowerCase() === MAKER_EMAIL);
}

export function verifyAuthorPasscodeValue(candidate: string): boolean {
  const normalizedCandidate = candidate.trim();
  if (!normalizedCandidate || !AUTHOR_PASSCODE) return false;
  const candidateDigest = crypto.createHash('sha256').update(normalizedCandidate).digest();
  const expectedDigest = crypto.createHash('sha256').update(AUTHOR_PASSCODE).digest();
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function issueAuthorToken(uid: string): string {
  const expiresAt = Date.now() + AUTHOR_TOKEN_TTL_MS;
  const payload = `${uid}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyAuthorToken(token: string, expectedUid: string): boolean {
  if (!token || !expectedUid) return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;
  const [uid, expStr, sigHex] = parts;
  if (uid !== expectedUid || !/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/i.test(sigHex)) {
    return false;
  }
  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return false;
  }
  const payload = `${uid}.${expStr}`;
  const expectedHex = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expectedHex, 'hex'));
}

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();
const registryTouchCache = new Map<string, number>();

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = rateBuckets.get(bucketKey) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, bucket);
    return { allowed: false, retryAfterSec };
  }

  bucket.timestamps.push(now);
  rateBuckets.set(bucketKey, bucket);

  // Periodic cleanup to avoid unbounded memory growth
  if (rateBuckets.size > 2000) {
    for (const [k, b] of rateBuckets.entries()) {
      const fresh = b.timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else b.timestamps = fresh;
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function recordRateFailure(
  bucketKey: string,
  maxFailures: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  return checkRateLimit(bucketKey, maxFailures, windowMs);
}

export function clearRateFailures(bucketKey: string): void {
  rateBuckets.delete(bucketKey);
}

export function isRateLimited(
  bucketKey: string,
  maxFailures: number,
  windowMs: number
): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = rateBuckets.get(bucketKey);
  if (!bucket) return { limited: false, retryAfterSec: 0 };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
  if (bucket.timestamps.length >= maxFailures) {
    const oldest = bucket.timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { limited: true, retryAfterSec };
  }
  return { limited: false, retryAfterSec: 0 };
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): { projectId: string; firestoreDatabaseId?: string } {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error('Firebase configuration file is missing.');
  }
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
  if (!raw.projectId || raw.projectId === 'remixed-project-id') {
    throw new Error('Firebase project is not provisioned yet.');
  }
  return {
    projectId: raw.projectId,
    firestoreDatabaseId: raw.firestoreDatabaseId,
  };
}

function getFirebaseAdminApp() {
  const { projectId } = loadFirebaseConfig();
  return getApps().length > 0 ? getApp() : initializeApp({ projectId });
}

function getFirebaseAuthVerifier() {
  return getAuth(getFirebaseAdminApp());
}

export function getFirebaseAdminDb() {
  const { firestoreDatabaseId } = loadFirebaseConfig();
  const app = getFirebaseAdminApp();
  return firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
}

export function hasAuthorAccess(req: Request): boolean {
  if (!req.authUser) return false;
  if (req.authUser.emailVerified && isMakerEmail(req.authUser.email)) return true;
  const headerToken = String(req.headers['x-author-token'] || '');
  return verifyAuthorToken(headerToken, req.authUser.uid);
}

export async function verifyFirebaseBearerToken(token: string): Promise<AuthenticatedUser> {
  const cleaned = token.trim();
  if (!cleaned) {
    throw new Error('Authentication token is missing.');
  }
  const decoded = await getFirebaseAuthVerifier().verifyIdToken(cleaned);
  if (!decoded.uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(decoded.uid)) {
    throw new Error('Invalid user identifier in token.');
  }
  if (decoded.email && decoded.email_verified === false) {
    throw new Error('Verified Google account required.');
  }
  return {
    uid: decoded.uid,
    email: decoded.email || '',
    emailVerified: decoded.email_verified === true,
    name: typeof decoded.name === 'string' ? decoded.name : '',
    picture: typeof decoded.picture === 'string' ? decoded.picture : undefined,
  };
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Authentication token is missing.' });
      return;
    }

    const user = await verifyFirebaseBearerToken(token);
    req.authUser = user;

    if (
      isAppUserRemoved(user.uid) &&
      !isMakerEmail(user.email) &&
      !hasAuthorAccess(req) &&
      req.path !== '/author/verify'
    ) {
      res.status(403).json({
        error: 'Your access to Athzu has been removed by the Author.',
        code: 'USER_REMOVED',
      });
      return;
    }

    const now = Date.now();
    const lastTouched = registryTouchCache.get(user.uid) || 0;
    if (now - lastTouched > 60_000) {
      registryTouchCache.set(user.uid, now);
      try {
        upsertAppUserRegistry(user);
      } catch {
        // Never block user API flow if registry metric insert fails
      }
    }
    next();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'Verified Google account required.') {
      res.status(403).json({ error: msg });
      return;
    }
    res.status(401).json({ error: 'Session expired or unauthorized. Please sign in again.' });
  }
}

export function requireMaker(req: Request, res: Response, next: NextFunction): void {
  if (!hasAuthorAccess(req)) {
    res.status(403).json({ error: 'Restricted: Author access required.' });
    return;
  }
  next();
}
