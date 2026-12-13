import type { User, UserRole } from '../types';

export const ROLE_CODE_PREFIX_MAP: Record<string, string> = {
  ADMIN: 'ADM',
  SUB_ADMIN: 'SADM',
  BILLING: 'BE',
  ACCOUNTANT: 'AE',
  ORDER_PUNCHER: 'OP',
  DISPATCHER: 'DISP',
  SALES_EXECUTIVE: 'SR',
  DISTRIBUTOR: 'DIST',
  COMMISSION_AGENT: 'CFS',
  DELIVERY_VAN_EXECUTIVE: 'DVE',
};

const KNOWN_PREFIXES = [
  'SADM',
  'DIST',
  'DISP',
  'ADM',
  'CFS',
  'DVE',
  'BE',
  'AE',
  'OP',
  'SR',
] as const;

const REPEATED_PREFIX_REGEX = new RegExp(
  `^(?:${KNOWN_PREFIXES.join('|')})[-_\\s]+`,
  'i'
);

const COMPACT_PREFIX_REGEX = new RegExp(
  `^(${KNOWN_PREFIXES.join('|')})(\\d+)$`,
  'i'
);

/**
 * Returns the canonical single-prefix code segment for a given UserRole.
 */
export function getRoleCodePrefix(role?: UserRole | string | null): string {
  if (!role) return 'USR';
  const normalizedRole = String(role).trim().toUpperCase();
  return ROLE_CODE_PREFIX_MAP[normalizedRole] || 'USR';
}

/**
 * Normalizes a raw user_code so it NEVER contains doubled prefixes
 * (e.g. "BE-BE-001" -> "BE-001", "ADM-ADM-001" -> "ADM-001") and always
 * uses at most one canonical role prefix ("<PREFIX>-<SUFFIX>").
 * Raw Firestore document IDs ("usr_*") are rejected and return "".
 */
export function normalizeUserCode(
  rawCode?: string | null,
  role?: UserRole | string | null
): string {
  if (!rawCode) return '';
  let trimmed = String(rawCode).trim().toUpperCase();
  if (!trimmed) return '';

  // Never treat internal Firestore document IDs as user codes
  if (/^USR[-_]/i.test(trimmed)) {
    return '';
  }

  let detectedPrefix = '';
  let rest = trimmed;

  // Strip all leading known prefixes repeatedly to eliminate doubled prefixes like BE-BE-001
  while (REPEATED_PREFIX_REGEX.test(rest)) {
    const match = rest.match(REPEATED_PREFIX_REGEX);
    if (!match) break;
    const matchedPrefix = match[0].replace(/[-_\s]+$/, '').toUpperCase();
    if (!detectedPrefix) {
      detectedPrefix = matchedPrefix;
    }
    rest = rest.slice(match[0].length).trim();
  }

  // Handle compact codes like "BE001" -> prefix="BE", rest="001"
  if (!rest && detectedPrefix) {
    return '';
  }
  const compactMatch = rest.match(COMPACT_PREFIX_REGEX);
  if (compactMatch) {
    if (!detectedPrefix) {
      detectedPrefix = compactMatch[1].toUpperCase();
    }
    rest = compactMatch[2];
  }

  if (!rest) return '';

  // Reject raw timestamp-style IDs if left over
  if (/^USR_/i.test(rest)) {
    return '';
  }

  const canonicalPrefix = role
    ? getRoleCodePrefix(role)
    : detectedPrefix || '';

  if (!canonicalPrefix || canonicalPrefix === 'USR') {
    return detectedPrefix ? `${detectedPrefix}-${rest}` : rest;
  }

  // Pad purely numeric suffixes shorter than 3 digits (e.g., "1" -> "001")
  const formattedRest = /^\d{1,2}$/.test(rest)
    ? rest.padStart(3, '0')
    : rest;

  return `${canonicalPrefix}-${formattedRest}`;
}

/**
 * Generates the next unique sequential single-prefixed user_code
 * (e.g. ADM-001, BE-002, SR-003, DIST-001, CFS-001) for the given role.
 */
export function generateNextUserCode(
  role: UserRole | string,
  existingUsers: Array<Pick<User, 'id' | 'role' | 'user_code'>>,
  excludeUserId?: string
): string {
  const prefix = getRoleCodePrefix(role);
  const usedCodes = new Set<string>();
  let maxSeq = 0;

  for (const u of existingUsers || []) {
    if (excludeUserId && u.id === excludeUserId) continue;
    const normalized = normalizeUserCode(u.user_code, u.role);
    if (!normalized) continue;
    usedCodes.add(normalized);

    if (normalized.startsWith(`${prefix}-`)) {
      const suffix = normalized.slice(prefix.length + 1);
      if (/^\d+$/.test(suffix)) {
        const num = parseInt(suffix, 10);
        if (num > maxSeq && num < 999999) {
          maxSeq = num;
        }
      }
    }
  }

  let nextSeq = maxSeq + 1;
  let candidate = `${prefix}-${String(nextSeq).padStart(3, '0')}`;
  while (usedCodes.has(candidate)) {
    nextSeq += 1;
    candidate = `${prefix}-${String(nextSeq).padStart(3, '0')}`;
  }
  return candidate;
}

/**
 * Resolves a clean displayable user_code without ever exposing raw Firestore usr_* IDs
 * or mobile numbers in ID/Code UI slots.
 */
export function resolveDisplayUserCode(
  user?: Partial<Pick<User, 'user_code' | 'role'>> | null,
  fallback = '—'
): string {
  if (!user) return fallback;
  const normalized = normalizeUserCode(user.user_code, user.role);
  if (normalized) return normalized;
  return fallback;
}

/**
 * Ensures every user in an array has a normalized, single-prefixed user_code,
 * preserving already valid codes (e.g. ADM-001, BE-001, SR-001) and backfilling
 * any missing or doubled-prefix codes deterministically.
 */
export function backfillMissingUserCodes<T extends User>(
  users: T[]
): { users: T[]; changedUsers: T[] } {
  const result: T[] = [];
  const changedUsers: T[] = [];

  // First pass: normalize any existing valid codes so sequential backfill avoids collisions
  const prelim = (users || []).map((u) => {
    const normalized = normalizeUserCode(u.user_code, u.role);
    return {
      user: u,
      normalized,
    };
  });

  const poolForGeneration: Array<Pick<User, 'id' | 'role' | 'user_code'>> = prelim
    .filter((item) => Boolean(item.normalized))
    .map((item) => ({
      id: item.user.id,
      role: item.user.role,
      user_code: item.normalized,
    }));

  for (const item of prelim) {
    const { user, normalized } = item;
    if (normalized) {
      if (user.user_code !== normalized) {
        const updated = { ...user, user_code: normalized };
        result.push(updated);
        changedUsers.push(updated);
      } else {
        result.push(user);
      }
    } else {
      const generated = generateNextUserCode(user.role, poolForGeneration, user.id);
      poolForGeneration.push({
        id: user.id,
        role: user.role,
        user_code: generated,
      });
      const updated = { ...user, user_code: generated };
      result.push(updated);
      changedUsers.push(updated);
    }
  }

  return { users: result, changedUsers };
}
