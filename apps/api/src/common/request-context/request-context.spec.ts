import type { NextFunction, Request, Response } from 'express';
import { requestContext, requestContextMiddleware } from './request-context.js';

function invoke(headers: Record<string, string>) {
  const req = {
    ip: '10.0.0.1',
    header: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
  const setHeader = vi.fn();
  const res = { setHeader } as unknown as Response;
  let seen: ReturnType<typeof requestContext.get>;
  const next: NextFunction = () => {
    seen = requestContext.get();
  };
  requestContextMiddleware(req, res, next);
  return { seen: seen!, setHeader };
}

describe('requestContextMiddleware', () => {
  it('generates a request id and exposes the context to the rest of the chain', () => {
    const { seen, setHeader } = invoke({ 'user-agent': 'test-agent' });
    expect(seen.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen).toMatchObject({ ip: '10.0.0.1', userAgent: 'test-agent' });
    expect(setHeader).toHaveBeenCalledWith('x-request-id', seen.requestId);
  });

  it('keeps a safe incoming request id', () => {
    expect(invoke({ 'x-request-id': 'cf-ray-1234abcd' }).seen.requestId).toBe('cf-ray-1234abcd');
  });

  it('replaces an unsafe incoming request id', () => {
    const { seen } = invoke({ 'x-request-id': 'bad id\nwith newline' });
    expect(seen.requestId).not.toContain('bad');
  });

  it('has no context outside a request', () => {
    expect(requestContext.get()).toBeUndefined();
  });
});
