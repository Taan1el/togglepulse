import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlag, fetchFlags, readApiResponse, updateRollout } from './api';

const respond = (status: number, body: unknown, type: string) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': type } });

afterEach(() => { vi.unstubAllGlobals(); });

describe('API error parsing', () => {
  it('reads application/problem+json and shows its error text', async () => {
    const problem = {
      success: false, code: 'VALIDATION_ERROR', error: 'Key and Name are required', type: 'urn:togglepulse:problem:validation-error',
      title: 'Bad Request', status: 400, detail: 'Key and Name are required', instance: 'urn:request:abc',
    };
    vi.stubGlobal('fetch', vi.fn(async () => respond(400, problem, 'application/problem+json; charset=utf-8')));
    await expect(createFlag({ key: '', name: '', description: '', tags: [] })).rejects.toThrow('Key and Name are required');
  });

  it('shows the message of a 412 and a 429 problem', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(respond(412, { success: false, code: 'PRECONDITION_FAILED', error: 'The flag changed since you read it. Fetch it again and repeat the change.' }, 'application/problem+json'))
      .mockResolvedValueOnce(respond(429, { success: false, code: 'RATE_LIMITED', error: 'Too many admin requests. Try again in 30 seconds.' }, 'application/problem+json')));
    await expect(updateRollout('a', { rolloutPercentage: 5 })).rejects.toThrow(/changed since you read it/);
    await expect(updateRollout('a', { rolloutPercentage: 5 })).rejects.toThrow(/Try again in 30 seconds/);
  });

  it('still reads application/json successes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(200, { success: true, data: [{ key: 'a' }] }, 'application/json; charset=utf-8')));
    await expect(fetchFlags()).resolves.toEqual([{ key: 'a' }]);
  });

  it.each([
    ['an HTML error page', '<html>Bad gateway</html>', 'text/html'],
    ['an empty body', '', 'application/json'],
    ['broken JSON', '{"success":', 'application/json'],
  ])('turns %s into a plain message with the status', async (_name, body, type) => {
    vi.stubGlobal('fetch', vi.fn(async () => respond(502, body, type)));
    await expect(fetchFlags()).rejects.toThrow('Failed to fetch flags (HTTP 502)');
  });

  it('accepts JSON media types with parameters and structured suffixes only', async () => {
    for (const type of ['application/json', 'application/problem+json', 'Application/Problem+JSON; charset=utf-8']) {
      await expect(readApiResponse(respond(200, { success: true }, type), 'x')).resolves.toEqual({ success: true });
    }
    await expect(readApiResponse(respond(200, { success: true }, 'text/json'), 'x')).rejects.toThrow('x (HTTP 200)');
  });
});
