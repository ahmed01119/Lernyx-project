/** One change to record in the audit log. Request data (actor, workspace, ip, request id) is added automatically. */
export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  /** Defaults to the signed-in user of the request (e.g. set explicitly during signup). */
  actorUserId?: string;
  /** Defaults to `USER` when there is an actor user, otherwise `SYSTEM`. */
  actorType?: 'USER' | 'PLATFORM_ADMIN' | 'SYSTEM';
}
