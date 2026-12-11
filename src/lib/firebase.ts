import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      { experimentalAutoDetectLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testFirestoreConnection();

export const MAKER_EMAIL = 'atharvnile33@gmail.com';

export function isMakerUser(user: User | null | undefined): boolean {
  return Boolean(
    user?.emailVerified && user.email && user.email.trim().toLowerCase() === MAKER_EMAIL
  );
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const AUTHOR_ROLE_KEY = 'athzu_session_role';
let inMemoryAuthorToken = '';

export function getAuthorSessionToken(): string {
  return inMemoryAuthorToken;
}

export function setAuthorSession(role: 'user' | 'author', authorToken = ''): void {
  if (typeof window !== 'undefined') {
    window.sessionStorage.setItem(AUTHOR_ROLE_KEY, role);
  }
  inMemoryAuthorToken = role === 'author' ? authorToken.trim() : '';
}

export function hasSelectedSessionRole(): boolean {
  if (typeof window === 'undefined') return false;
  const val = window.sessionStorage.getItem(AUTHOR_ROLE_KEY);
  return val === 'user' || val === 'author';
}

export function getStoredSessionRole(): 'user' | 'author' {
  if (typeof window === 'undefined') return 'user';
  return window.sessionStorage.getItem(AUTHOR_ROLE_KEY) === 'author' ? 'author' : 'user';
}

export function clearAuthorSession(): void {
  inMemoryAuthorToken = '';
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(AUTHOR_ROLE_KEY);
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutAccount(): Promise<void> {
  clearAuthorSession();
  await signOut(auth);
}

export async function authFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (inMemoryAuthorToken) {
    headers.set('x-author-token', inMemoryAuthorToken);
  }
  return fetch(input, {
    ...init,
    headers,
  });
}
