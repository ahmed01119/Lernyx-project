/** One change to record in the audit log. Request data (actor, workspace, ip, request id) is added automatically. */
export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  /** Defaults to `USER` when a user is signed in, otherwise `SYSTEM`. */
  actorType?: 'USER' | 'PLATFORM_ADMIN' | 'SYSTEM';
}
