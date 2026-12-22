import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getFirestore, Firestore } from 'firebase/firestore';
import { getAuth, Auth } from 'firebase/auth';
import { getStorage, FirebaseStorage } from 'firebase/storage';

export interface FirebaseCustomConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  databaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

const FIREBASE_CONFIG_STORAGE_KEY = 'goroute_firebase_custom_config';

const getEnvFirebaseConfig = (): FirebaseCustomConfig => {
  const trim = (val: unknown) => (typeof val === 'string' ? val.trim() : '');
  const apiKey = trim(import.meta.env.VITE_FIREBASE_API_KEY);
  const authDomain = trim(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
  const projectId = trim(import.meta.env.VITE_FIREBASE_PROJECT_ID);
  const databaseId = trim(import.meta.env.VITE_FIREBASE_DATABASE_ID);
  const storageBucket = trim(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
  const messagingSenderId = trim(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID);
  const appId = trim(import.meta.env.VITE_FIREBASE_APP_ID);

  return {
    ...(apiKey ? { apiKey } : {}),
    ...(authDomain ? { authDomain } : {}),
    ...(projectId ? { projectId } : {}),
    ...(databaseId ? { databaseId } : {}),
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(appId ? { appId } : {}),
  };
};

let hasLoggedMissingClientEnv = false;

export const getFirebaseConfig = (): FirebaseCustomConfig => {
  const envConfig = getEnvFirebaseConfig();

  // 1. Check if user configured custom in-app config in localStorage
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed.projectId === 'string' && parsed.projectId.trim() !== '') {
          return {
            ...envConfig,
            ...parsed,
            databaseId: parsed.databaseId?.trim?.() || envConfig.databaseId,
          };
        }
      }
    }
  } catch (e) {
    console.warn('Failed to parse custom firebase config from storage', e);
  }

  // 2. Vite environment variables only (no hardcoded fallback)
  return envConfig;
};

export const isFirebaseConfigured = (): boolean => {
  const config = getFirebaseConfig();
  return Boolean(
    config.projectId &&
      config.projectId.trim() !== '' &&
      config.apiKey &&
      config.apiKey.trim() !== ''
  );
};

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let storageInstance: FirebaseStorage | null = null;

export const initFirebase = (): { app: FirebaseApp | null; db: Firestore | null; auth: Auth | null; storage: FirebaseStorage | null } => {
  const config = getFirebaseConfig();

  const missingVars: string[] = [];
  if (!config.apiKey?.trim()) missingVars.push('VITE_FIREBASE_API_KEY');
  if (!config.projectId?.trim()) missingVars.push('VITE_FIREBASE_PROJECT_ID');

  if (missingVars.length > 0) {
    if (!hasLoggedMissingClientEnv) {
      hasLoggedMissingClientEnv = true;
      console.warn(
        `Firebase client is not configured. Missing environment variables: ${missingVars.join(', ')}.`
      );
    }
    return { app: null, db: null, auth: null, storage: null };
  }

  try {
    if (!getApps().length) {
      appInstance = initializeApp({
        apiKey: config.apiKey!.trim(),
        projectId: config.projectId!.trim(),
        ...(config.authDomain?.trim() ? { authDomain: config.authDomain.trim() } : {}),
        ...(config.storageBucket?.trim() ? { storageBucket: config.storageBucket.trim() } : {}),
        ...(config.messagingSenderId?.trim() ? { messagingSenderId: config.messagingSenderId.trim() } : {}),
        ...(config.appId?.trim() ? { appId: config.appId.trim() } : {}),
      });
    } else {
      appInstance = getApp();
    }

    // Connect to specified databaseId or default
    const targetDbId = config.databaseId && config.databaseId.trim() !== '' && config.databaseId !== '(default)'
      ? config.databaseId.trim()
      : undefined;

    dbInstance = targetDbId ? getFirestore(appInstance, targetDbId) : getFirestore(appInstance);
    authInstance = getAuth(appInstance);
    storageInstance = getStorage(appInstance);

    return { app: appInstance, db: dbInstance, auth: authInstance, storage: storageInstance };
  } catch (error) {
    console.error('Failed to initialize Firebase SDK:', error);
    return { app: null, db: null, auth: null, storage: null };
  }
};

// Lazy singletons
export const getDb = (): Firestore | null => {
  if (!dbInstance && isFirebaseConfigured()) {
    initFirebase();
  }
  return dbInstance;
};

export const getFirebaseAuth = (): Auth | null => {
  if (!authInstance && isFirebaseConfigured()) {
    initFirebase();
  }
  return authInstance;
};

export const getFirebaseStorage = (): FirebaseStorage | null => {
  if (!storageInstance && isFirebaseConfigured()) {
    initFirebase();
  }
  return storageInstance;
};

export const saveCustomFirebaseConfig = (config: FirebaseCustomConfig) => {
  try {
    localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(config));
    // Reset instances to re-initialize with new config
    appInstance = null;
    dbInstance = null;
    authInstance = null;
    storageInstance = null;
    initFirebase();
    return true;
  } catch (e) {
    console.error('Failed to save Firebase config', e);
    return false;
  }
};

export const clearCustomFirebaseConfig = () => {
  localStorage.removeItem(FIREBASE_CONFIG_STORAGE_KEY);
  appInstance = null;
  dbInstance = null;
  authInstance = null;
  storageInstance = null;
};
