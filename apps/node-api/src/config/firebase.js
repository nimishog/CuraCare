import admin from 'firebase-admin';
import env from './env.js';

if (!admin.apps.length) {
  if (env.firebase.authEmulatorHost) {
    // The Admin SDK reads FIREBASE_AUTH_EMULATOR_HOST from process.env
    // (loaded by dotenv) and needs only a project ID in emulator mode.
    admin.initializeApp({ projectId: env.firebase.projectId });
    // eslint-disable-next-line no-console
    console.log(`[Firebase] Using Auth emulator at ${env.firebase.authEmulatorHost}`);
  } else {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: env.firebase.projectId,
        clientEmail: env.firebase.clientEmail,
        privateKey: env.firebase.privateKey,
      }),
    });
  }
}

export default admin;
