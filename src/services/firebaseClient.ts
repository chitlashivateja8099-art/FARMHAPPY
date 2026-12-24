import { initializeApp, getApps, deleteApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from "firebase/auth";
import {
  getFirestore,
  doc,
  getDocFromServer,
  type Firestore,
} from "firebase/firestore";
import {
  getStorage,
  ref,
  uploadString,
  getDownloadURL,
  type FirebaseStorage,
} from "firebase/storage";
import defaultConfig from "../../firebase-applet-config.json";
import type { CustomFirebaseConfig } from "../types";

export const CUSTOM_FIREBASE_CONFIG_KEY = "happyfarm_custom_firebase_config_v1";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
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

let activeApp: FirebaseApp | null = null;
let activeDb: Firestore | null = null;
let activeAuth: Auth | null = null;
let activeStorage: FirebaseStorage | null = null;
let activeConfigSource: "provisioned" | "custom" = "provisioned";
let activeProjectId = defaultConfig.projectId;
let activeDatabaseId = defaultConfig.firestoreDatabaseId || "(default)";
let lastConnectionError: string | null = null;

export function getStoredCustomFirebaseConfig(): CustomFirebaseConfig | null {
  try {
    const raw = window.localStorage.getItem(CUSTOM_FIREBASE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CustomFirebaseConfig;
    if (!parsed?.apiKey || !parsed?.projectId || !parsed?.appId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCustomFirebaseConfig(config: CustomFirebaseConfig | null): void {
  try {
    if (!config) {
      window.localStorage.removeItem(CUSTOM_FIREBASE_CONFIG_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_FIREBASE_CONFIG_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage errors
  }
}

export function initFirebaseServices() {
  const custom = getStoredCustomFirebaseConfig();
  const cfg = custom || defaultConfig;
  activeConfigSource = custom ? "custom" : "provisioned";
  activeProjectId = cfg.projectId;
  activeDatabaseId = cfg.firestoreDatabaseId || "(default)";

  try {
    if (!activeApp) {
      const existing = getApps()[0];
      activeApp = existing || initializeApp(cfg);
      activeDb = cfg.firestoreDatabaseId
        ? getFirestore(activeApp, cfg.firestoreDatabaseId)
        : getFirestore(activeApp);
      activeAuth = getAuth(activeApp);
      activeStorage = getStorage(activeApp);
    }
  } catch (err) {
    lastConnectionError = err instanceof Error ? err.message : String(err);
  }

  return {
    app: activeApp,
    db: activeDb,
    auth: activeAuth,
    storage: activeStorage,
    projectId: activeProjectId,
    databaseId: activeDatabaseId,
    source: activeConfigSource,
  };
}

export async function reinitializeFirebase(): Promise<void> {
  if (activeApp) {
    try {
      await deleteApp(activeApp);
    } catch {
      // Ignore cleanup failure
    }
    activeApp = null;
    activeDb = null;
    activeAuth = null;
    activeStorage = null;
  }
  initFirebaseServices();
}

export function getFirebaseState() {
  return {
    db: activeDb,
    auth: activeAuth,
    storage: activeStorage,
    projectId: activeProjectId,
    databaseId: activeDatabaseId,
    source: activeConfigSource,
    connectionError: lastConnectionError,
  };
}

/**
 * Startup connectivity validation using getDocFromServer as required by Firebase SDK pattern.
 */
export async function testFirestoreConnection(): Promise<{ ok: boolean; message: string }> {
  const { db } = initFirebaseServices();
  if (!db) {
    lastConnectionError = "Firebase Firestore is not initialized.";
    return { ok: false, message: lastConnectionError };
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    lastConnectionError = null;
    return { ok: true, message: "Connected to Firestore" };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("the client is offline")) {
      lastConnectionError = "Client is offline. Please verify your Firebase configuration.";
      return { ok: false, message: lastConnectionError };
    }
    // Missing document / rules denial still confirms server reachability
    lastConnectionError = null;
    return { ok: true, message: "Firestore reachable" };
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: activeAuth?.currentUser?.uid,
      email: activeAuth?.currentUser?.email,
      emailVerified: activeAuth?.currentUser?.emailVerified,
      isAnonymous: activeAuth?.currentUser?.isAnonymous,
      tenantId: activeAuth?.currentUser?.tenantId,
      providerInfo:
        activeAuth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error:", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGooglePopup(): Promise<User> {
  const { auth } = initFirebaseServices();
  if (!auth) {
    throw new Error("Firebase Authentication is unavailable.");
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signOutFirebase(): Promise<void> {
  if (!activeAuth) return;
  await signOut(activeAuth);
}

/**
 * Uploads captured/selected produce photo to Firebase Storage under
 * produce_images/{farmerId}/{timestamp}.jpg and returns the download URL.
 * Falls back cleanly to the provided data URL if Storage isn't enabled/authorized in preview.
 */
export async function uploadProduceImageToStorage(
  farmerId: string,
  dataUrl: string
): Promise<{ url: string; storedInFirebase: boolean; storagePath?: string }> {
  const { storage, auth } = initFirebaseServices();
  if (!storage || !auth?.currentUser || !dataUrl.startsWith("data:image/")) {
    return { url: dataUrl, storedInFirebase: false };
  }

  const safeFarmerId = farmerId.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64) || "farmer";
  const storagePath = `produce_images/${safeFarmerId}/${Date.now()}.jpg`;

  try {
    const fileRef = ref(storage, storagePath);
    await uploadString(fileRef, dataUrl, "data_url");
    const downloadUrl = await getDownloadURL(fileRef);
    return { url: downloadUrl, storedInFirebase: true, storagePath };
  } catch (err) {
    console.warn("Firebase Storage upload unavailable, using local preview URL:", err);
    return { url: dataUrl, storedInFirebase: false };
  }
}

export function getActiveAuthUser(): User | null {
  return activeAuth?.currentUser ?? null;
}

// Initialize on module load
initFirebaseServices();
