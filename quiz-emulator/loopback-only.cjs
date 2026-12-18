const { Socket } = require('node:net');
const connect = Socket.prototype.connect;
for (const [name, expected] of Object.entries({
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:19099',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:18080',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:19299',
})) {
  if (process.env[name] !== expected) throw new Error(`Refusing to run without ${name}=${expected}`);
}
Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === 'object' ? first.host : typeof args[1] === 'string' ? args[1] : undefined;
  if (host && !['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1'].includes(host)) {
    throw Object.assign(new Error('Outbound connection blocked by quiz demo harness'), { code: 'ENETUNREACH' });
  }
  return connect.apply(this, args);
};
