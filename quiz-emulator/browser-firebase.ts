import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { getStorage, connectStorageEmulator } from 'firebase/storage';

const host = '127.0.0.1';
const projectId = 'demo-tudojang-quiz';
if (location.origin !== 'http://127.0.0.1:15173' || !projectId.startsWith('demo-')) {
  throw new Error('The quiz harness requires the dedicated local demo project.');
}
export const app = initializeApp({ projectId, apiKey: 'demo-key' });
export const isFirebaseConfigured = true;
export const auth = getAuth(app);
connectAuthEmulator(auth, 'http://127.0.0.1:19099', { disableWarnings: true });
export const db = getFirestore(app);
connectFirestoreEmulator(db, host, 18080);
connectFunctionsEmulator(getFunctions(app), host, 15001);
// No production config, Messaging, App Check or analytics in this test entry.
export const appCheck = null;
export const messaging = null;
export const storage = getStorage(app);
connectStorageEmulator(storage, host, 19299);
