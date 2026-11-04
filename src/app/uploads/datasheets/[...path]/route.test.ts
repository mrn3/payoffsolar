// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { GET } from './route';

vi.mock('fs', () => ({ existsSync: vi.fn() }));
vi.mock('fs/promises', () => ({ readFile: vi.fn() }));

const request = new NextRequest('http://localhost/uploads/datasheets/panel.pdf');
const context = (path = ['panel.pdf']) => ({ params: Promise.resolve({ path }) });

describe('product datasheet downloads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(existsSync).mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('awaits route params and serves PDF bytes with the existing headers', async () => {
    const pdf = Buffer.from('%PDF-1.7\nbinary data: \x00\xff\n%%EOF', 'latin1');
    vi.mocked(readFile).mockResolvedValue(pdf);

    const response = await GET(request, context());

    expect(response.status).toBe(200);
    expect(readFile).toHaveBeenCalledWith(
      join(process.cwd(), 'public', 'uploads', 'datasheets', 'panel.pdf')
    );
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(pdf);
  });

  it('continues to support nested paths and uppercase PDF extensions', async () => {
    vi.mocked(readFile).mockResolvedValue(Buffer.from('%PDF-1.7'));

    const response = await GET(request, context(['boviet', 'panel.PDF']));

    expect(response.status).toBe(200);
    expect(readFile).toHaveBeenCalledWith(
      join(process.cwd(), 'public', 'uploads', 'datasheets', 'boviet', 'panel.PDF')
    );
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
  });

  it('returns 404 for a missing datasheet without trying to read it', async () => {
    vi.mocked(existsSync).mockReturnValue(false);

    const response = await GET(request, context());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'File not found' });
    expect(readFile).not.toHaveBeenCalled();
  });

  it('logs read failures and returns a server error', async () => {
    const error = new Error('Permission denied');
    vi.mocked(readFile).mockRejectedValue(error);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await GET(request, context());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal server error' });
    expect(log).toHaveBeenCalledWith('Error serving file:', error);
  });
});
