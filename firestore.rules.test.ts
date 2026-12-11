/**
 * Adversarial Rules Test Suite ("Dirty Dozen") for Tokqen Launcher.
 * Designed for @firebase/rules-unit-testing against Firestore Emulator.
 */
import assert from 'node:assert/strict';

export interface DirtyDozenScenario {
  id: number;
  name: string;
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED' | 'ALLOW';
}

const VALID_BASE = {
  id: 'app-valid-1',
  name: 'Calculadora WASM',
  description: 'Módulo de prueba',
  runtime: 'wasm',
  category: 'Utilidades',
  pinned: false,
  sizeBytes: 1024,
  accentColor: '#2563EB',
  authorUid: 'admin-uid',
  createdAt: 'SERVER_TIMESTAMP',
  updatedAt: 'SERVER_TIMESTAMP',
};

export const DIRTY_DOZEN_SCENARIOS: DirtyDozenScenario[] = [
  {
    id: 1,
    name: 'Unauthenticated create blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: null,
    payload: VALID_BASE,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Non-admin verified user create blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: { uid: 'stranger-uid', email: 'stranger@example.com', email_verified: true },
    payload: { ...VALID_BASE, authorUid: 'stranger-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Spoofed unverified admin email blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: { uid: 'spoof-uid', email: 'sargames12@gmail.com', email_verified: false },
    payload: { ...VALID_BASE, authorUid: 'spoof-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow ghost field on create blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: { ...VALID_BASE, isVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'AuthorUid tamper on update blocked',
    operation: 'update',
    path: 'apps/app-valid-1',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: { authorUid: 'hijack-uid', updatedAt: 'SERVER_TIMESTAMP' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Client timestamp forgery on create blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: { ...VALID_BASE, createdAt: 1700000000000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Immutable createdAt mutation on update blocked',
    operation: 'update',
    path: 'apps/app-valid-1',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: { createdAt: 'SERVER_TIMESTAMP', updatedAt: 'SERVER_TIMESTAMP' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Path ID poisoning blocked',
    operation: 'create',
    path: 'apps/bad$id!with/invalid',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: { ...VALID_BASE, id: 'bad$id' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized name string poisoning blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: { ...VALID_BASE, name: 'A'.repeat(250) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Invalid runtime enum value poisoning blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: { ...VALID_BASE, runtime: 'native_shell' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Oversized bundleFiles array poisoning blocked',
    operation: 'create',
    path: 'apps/app-valid-1',
    auth: { uid: 'admin-uid', email: 'sargames12@gmail.com', email_verified: true },
    payload: {
      ...VALID_BASE,
      runtime: 'bundle',
      bundleFiles: Array.from({ length: 45 }, (_, i) => ({
        path: `f${i}.js`,
        mimeType: 'application/javascript',
        contentBase64: 'YWJj',
      })),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Self-assigned admin escalation blocked',
    operation: 'create',
    path: 'admins/stranger-uid',
    auth: { uid: 'stranger-uid', email: 'stranger@example.com', email_verified: true },
    payload: { uid: 'stranger-uid', grantedAt: 'SERVER_TIMESTAMP' },
    expected: 'PERMISSION_DENIED',
  },
];

assert.equal(DIRTY_DOZEN_SCENARIOS.length, 12);
