'use strict';
/*
 * V browser account-less sync format v1.
 * The sync code is the only secret. It is never sent to the server:
 * Firestore only sees a SHA-256 document id and an AES-256-GCM envelope.
 * Keep this byte-for-byte compatible with Android; see SYNC-FORMAT.md.
 */
const crypto = require('crypto');

const SYNC_VERSION = 1;
const PBKDF2_ITERATIONS = 100000;
const FIRESTORE_BASE =
  'https://firestore.googleapis.com/v1/projects/kairox-782bb/databases/(default)/documents/vantorSync/';

function normalizeSyncCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
function formatSyncCode(code) {
  const raw = normalizeSyncCode(code);
  return raw.replace(/(.{4})/g, '$1-').replace(/-$/, '');
}
function generateSyncCode() {
  // 20 Crockford-like base32 characters = 100 bits. Ambiguous 0/O/1/I/L
  // are omitted so the code can be read from one device and typed on another.
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(20);
  let raw = '';
  for (const b of bytes) raw += alphabet[b % alphabet.length];
  return formatSyncCode(raw);
}
function assertSyncCode(code) {
  const raw = normalizeSyncCode(code);
  if (raw.length < 16 || raw.length > 64) {
    throw new Error('Enter the full V browser sync code (at least 16 characters).');
  }
  return raw;
}
function syncDocumentId(code) {
  const raw = assertSyncCode(code);
  return crypto.createHash('sha256')
    .update('vantor-sync-id-v1\0' + raw, 'utf8').digest('hex');
}
function deriveKey(code, salt) {
  return crypto.pbkdf2Sync(assertSyncCode(code), salt, PBKDF2_ITERATIONS, 32, 'sha256');
}
function encryptPayload(code, payload) {
  const documentId = syncDocumentId(code);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(code, salt), iv);
  cipher.setAAD(Buffer.from('vantor-sync-v1:' + documentId, 'utf8'));
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    format: 'vantor-sync',
    version: SYNC_VERSION,
    documentId,
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    updatedAt: Number(payload.updatedAt || Date.now())
  };
}
function decryptEnvelope(code, envelope) {
  if (!envelope || envelope.format !== 'vantor-sync' ||
      Number(envelope.version) !== SYNC_VERSION) {
    throw new Error('This is not a supported V browser sync file.');
  }
  const documentId = syncDocumentId(code);
  if (envelope.documentId && envelope.documentId !== documentId) {
    throw new Error('That sync code does not match this sync data.');
  }
  if (Number(envelope.iterations) !== PBKDF2_ITERATIONS) {
    throw new Error('Unsupported sync key settings.');
  }
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm', deriveKey(code, Buffer.from(envelope.salt, 'base64')),
      Buffer.from(envelope.iv, 'base64'));
    decipher.setAAD(Buffer.from('vantor-sync-v1:' + documentId, 'utf8'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final()
    ]);
    const payload = JSON.parse(plaintext.toString('utf8'));
    if (!payload || Number(payload.version) !== SYNC_VERSION) {
      throw new Error('Unsupported sync payload version.');
    }
    return payload;
  } catch (e) {
    if (/sync code|supported|Unsupported/.test(String(e && e.message))) throw e;
    throw new Error('Could not decrypt sync data. Check the sync code.');
  }
}
function firestoreDocument(envelope) {
  return {
    fields: {
      envelope: { stringValue: JSON.stringify(envelope) },
      version: { integerValue: String(SYNC_VERSION) },
      updatedAt: { integerValue: String(envelope.updatedAt || Date.now()) }
    }
  };
}
function parseFirestoreDocument(doc) {
  const value = doc && doc.fields && doc.fields.envelope &&
    doc.fields.envelope.stringValue;
  if (!value) throw new Error('No V browser sync data was found for that code.');
  return JSON.parse(value);
}
async function cloudPush(code, envelope, fetchImpl) {
  const id = syncDocumentId(code);
  const url = FIRESTORE_BASE + encodeURIComponent(id) +
    '?updateMask.fieldPaths=envelope&updateMask.fieldPaths=version&updateMask.fieldPaths=updatedAt';
  const res = await fetchImpl(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(firestoreDocument(envelope))
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    if (res.status === 403) {
      throw new Error('Cloud sync is blocked by the Firebase rules for vantorSync. ' +
        'Use encrypted export/import until the project owner adds the sync rule.');
    }
    throw new Error('Cloud sync upload failed (HTTP ' + res.status + ')' +
      (detail ? ': ' + detail.slice(0, 180) : ''));
  }
  return { documentId: id, updatedAt: envelope.updatedAt };
}
async function cloudPull(code, fetchImpl) {
  const id = syncDocumentId(code);
  const res = await fetchImpl(FIRESTORE_BASE + encodeURIComponent(id), {
    headers: { Accept: 'application/json' }
  });
  if (res.status === 404) throw new Error('No cloud sync data exists for that code yet. Push from the other device first.');
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    if (res.status === 403) {
      throw new Error('Cloud sync is blocked by the Firebase rules for vantorSync. ' +
        'Use encrypted export/import until the project owner adds the sync rule.');
    }
    throw new Error('Cloud sync download failed (HTTP ' + res.status + ')' +
      (detail ? ': ' + detail.slice(0, 180) : ''));
  }
  return parseFirestoreDocument(await res.json());
}

module.exports = {
  SYNC_VERSION, PBKDF2_ITERATIONS, FIRESTORE_BASE,
  normalizeSyncCode, formatSyncCode, generateSyncCode, syncDocumentId,
  encryptPayload, decryptEnvelope, firestoreDocument, parseFirestoreDocument,
  cloudPush, cloudPull
};
