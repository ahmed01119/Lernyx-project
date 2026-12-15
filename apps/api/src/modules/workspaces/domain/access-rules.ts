import {
  ALL_PERMISSIONS,
  isGrantablePermission,
  type GrantablePermission,
  type Permission,
} from '@edu/shared';

/**
 * Effective permissions of a member (D66): the owner holds everything; anyone else holds the union
 * of their roles' permissions and their extra permissions, limited to the current catalog (codes
 * removed from the catalog stop working without a data migration).
 */
export function effectivePermissions(
  isOwner: boolean,
  rolePermissions: readonly (readonly string[])[],
  extraPermissions: readonly string[],
): Permission[] {
  if (isOwner) return [...ALL_PERMISSIONS];
  const granted = new Set<GrantablePermission>();
  for (const code of [...rolePermissions.flat(), ...extraPermissions]) {
    if (isGrantablePermission(code)) granted.add(code);
  }
  return [...granted].sort();
}

/**
 * Permissions in `requested` that the acting member does not hold. A member may only hand out
 * what they hold themselves, so managing staff can never be used to gain more access (D66).
 */
export function unheldPermissions(
  actor: readonly Permission[],
  requested: readonly string[],
): string[] {
  const held = new Set<string>(actor);
  return [...new Set(requested)].filter((code) => !held.has(code));
}
