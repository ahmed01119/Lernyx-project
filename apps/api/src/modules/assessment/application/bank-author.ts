import { actingMember } from '../../workspaces/application/acting-member.js';

/**
 * Whose bank questions the member works with (D116): a center's teacher has their own only, like
 * their courses (D97); everybody else allowed in the bank has all of the workspace's.
 */
export function bankAuthor(): string | undefined {
  const actor = actingMember();
  return actor.isTeacher ? actor.userId : undefined;
}
