import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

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
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export interface PickedGoogleGmail {
  idToken: string;
  email: string;
  displayName: string;
  photoURL: string;
  uid: string;
}

/**
 * Opens the native Google account chooser (popup) so the customer can pick
 * a Gmail account directly from their phone or browser without typing an email
 * or waiting for a 6-digit verification code.
 */
export async function pickGoogleGmailAccount(): Promise<PickedGoogleGmail> {
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  // Always display the device/browser Google account picker so customers can choose any Gmail on their phone
  provider.setCustomParameters({ prompt: 'select_account' });

  const result = await signInWithPopup(auth, provider);
  const user = result.user;
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    throw new Error('Selected Google account did not share an e-mail address.');
  }
  const idToken = await user.getIdToken(true);
  return {
    idToken,
    email,
    displayName: (user.displayName || '').trim(),
    photoURL: (user.photoURL || '').trim(),
    uid: user.uid,
  };
}

/** Clears the local Firebase Auth session (used if the customer clears their chosen Gmail). */
export async function clearPickedGoogleGmail(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // Ignore sign-out errors if no session is active
  }
}

export function formatGooglePickerError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Gmail selection was cancelled. Tap the button again to choose your Gmail.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google account popup. Please allow popups for this site and tap again.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google. Please check your internet connection and try again.';
    case 'auth/unauthorized-domain':
      return 'Google Sign-In is not yet authorized for this domain. Please contact the shop owner.';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled in Firebase Authentication yet. Please enable Google provider in Firebase Console.';
    case 'auth/web-storage-unsupported':
      return 'Your browser has cookies or site storage disabled. Please enable cookies and try selecting your Gmail again.';
    case 'auth/internal-error':
      return 'Google Sign-In could not finish in this browser view. Please refresh the page, allow popups and cookies, or open the site in Chrome and tap again.';
    default:
      if (err instanceof Error && err.message) {
        return err.message;
      }
      return 'Could not select a Gmail account right now. Please try again.';
  }
}
