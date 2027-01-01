import { describe, expect, it } from 'vitest';
import { redactEvent, redactPii } from './redact.js';

describe('redactPii', () => {
  it('replaces email addresses and phone numbers', () => {
    expect(redactPii('OTP for +201012345678 and ali.m@example.com failed')).toBe(
      'OTP for [phone] and [email] failed',
    );
    expect(redactPii('user 01012345678 not found')).toBe('user [phone] not found');
  });

  it('keeps dates, ids and short numbers', () => {
    const text = 'at 2026-12-17 id 0193f1a2-7c4b-7d10-9a3e-1b2c3d4e5f60 code 123456';
    expect(redactPii(text)).toBe(text);
  });
});

describe('redactEvent', () => {
  it('drops bodies, cookies, query strings and secret headers, and keeps only the user id', () => {
    const event = redactEvent({
      message: 'login failed for a@b.co',
      exception: { values: [{ value: 'phone 01012345678 taken' }] },
      request: {
        cookies: { lernova_rt: 'x' },
        data: { password: 'secret' },
        query_string: 'identifier=a@b.co',
        url: 'https://lernova.app/api/v1/auth/login?identifier=a@b.co',
        headers: { Authorization: 'Bearer t', 'x-csrf-token': 'c', 'user-agent': 'Edge' },
      },
      user: { id: 'u1', email: 'a@b.co', ip_address: '1.2.3.4' },
      breadcrumbs: [{ message: 'GET /x', data: { url: '/me?email=a@b.co', status: 200 } }],
    });
    expect(event.message).toBe('login failed for [email]');
    expect(event.exception?.values?.[0]?.value).toBe('phone [phone] taken');
    expect(event.request).toEqual({
      url: 'https://lernova.app/api/v1/auth/login',
      headers: { 'user-agent': 'Edge' },
    });
    expect(event.user).toEqual({ id: 'u1' });
    expect(event.breadcrumbs?.[0]?.data).toEqual({ url: '/me?email=[email]', status: 200 });
  });
});
