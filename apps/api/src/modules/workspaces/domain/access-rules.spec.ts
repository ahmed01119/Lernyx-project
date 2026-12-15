import { ALL_PERMISSIONS } from '@edu/shared';
import { effectivePermissions, unheldPermissions } from './access-rules.js';

describe('effectivePermissions', () => {
  it('gives the owner every permission, including owner-only ones', () => {
    const permissions = effectivePermissions(true, [], []);
    expect(permissions).toHaveLength(ALL_PERMISSIONS.length);
    expect(permissions).toContain('billing.manage');
  });

  it('unions several roles and extra permissions without duplicates', () => {
    const permissions = effectivePermissions(
      false,
      [
        ['support.ticket.view', 'students.view'],
        ['students.view', 'assessment.grade'],
      ],
      ['reports.view'],
    );
    expect(permissions).toEqual([
      'assessment.grade',
      'reports.view',
      'students.view',
      'support.ticket.view',
    ]);
  });

  it('never grants owner-only or unknown codes to staff', () => {
    expect(
      effectivePermissions(false, [['billing.manage', 'made.up.code']], ['ownership.transfer']),
    ).toEqual([]);
  });
});

describe('unheldPermissions', () => {
  it('lists what the actor would hand out without holding it', () => {
    expect(
      unheldPermissions(['members.edit', 'students.view'], ['students.view', 'commerce.refund']),
    ).toEqual(['commerce.refund']);
  });
});
