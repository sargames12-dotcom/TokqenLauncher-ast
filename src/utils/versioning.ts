/**
 * Utilities for Semantic Versioning in Tokqen Launcher
 */

export function cleanVersionString(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/^v/i, '');
  if (!trimmed) return '1.0.0';
  const sanitized = trimmed.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32);
  return sanitized || '1.0.0';
}

export function formatVersionTag(version: string | undefined): string {
  const clean = cleanVersionString(version);
  return `v${clean}`;
}

export function bumpVersion(
  current: string | undefined,
  type: 'patch' | 'minor' | 'major',
): string {
  const raw = cleanVersionString(current);
  const match = raw.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);

  if (!match) {
    if (type === 'major') return '2.0.0';
    if (type === 'minor') return '1.1.0';
    return '1.0.1';
  }

  let major = parseInt(match[1], 10);
  let minor = parseInt(match[2], 10);
  let patch = match[3] !== undefined ? parseInt(match[3], 10) : 0;

  if (Number.isNaN(major)) major = 1;
  if (Number.isNaN(minor)) minor = 0;
  if (Number.isNaN(patch)) patch = 0;

  if (type === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (type === 'minor') {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }

  return `${major}.${minor}.${patch}`;
}
