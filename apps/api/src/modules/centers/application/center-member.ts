import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error.js';
import { actingMember, type ActingMember } from '../../workspaces/application/acting-member.js';

/** The acting member, in a center. */
export function center(): ActingMember {
  const member = actingMember();
  if (member.workspaceType !== 'CENTER') throw new AppError('CENTER_ONLY', HttpStatus.FORBIDDEN);
  return member;
}

/** Holders of `centers.group.view_all` see every group; others, the groups they teach (D98). */
export function seesAll(member: ActingMember): boolean {
  return member.permissions.includes('centers.group.view_all');
}
