import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../database/database.service';
import { RagService } from './rag.service';

describe('RagService production retrieval config', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevUrl = process.env.RETRIEVAL_ENGINE_URL;

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevUrl === undefined) delete process.env.RETRIEVAL_ENGINE_URL;
    else process.env.RETRIEVAL_ENGINE_URL = prevUrl;
  });

  it('skips probing localhost python retrieval engine in production when RETRIEVAL_ENGINE_URL is unset', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.RETRIEVAL_ENGINE_URL;

    const config = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService;
    const db = {} as unknown as DatabaseService;
    const service = new RagService(config, db);

    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const res = await service.checkPythonEngineHealth();

    expect(res).toEqual({ available: false });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
