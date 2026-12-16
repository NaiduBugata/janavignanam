import { HealthController } from './health.controller';
import type { DatabaseService } from '../database/database.service';
import type { PipelineStateRepository } from '../database/repositories/pipeline-state.repository';

describe('HealthController', () => {
  it('returns legacy mongo boolean alongside accurate Neon PostgreSQL metadata', async () => {
    const db = {
      dbName: 'neondb',
      ensureConnected: jest.fn().mockResolvedValue(true),
      ping: jest.fn().mockResolvedValue({ ok: true, latencyMs: 12 }),
    } as unknown as DatabaseService;
    const pipelineState = {} as unknown as PipelineStateRepository;

    const controller = new HealthController(db, pipelineState);
    const res = await controller.health();

    expect(res).toEqual({
      status: 'ok',
      mongo: true,
      database_ok: true,
      database: 'neondb',
      engine: 'postgresql',
      provider: 'neon',
    });
  });

  it('reports disconnected cleanly without throwing when Neon is unreachable', async () => {
    const db = {
      dbName: 'neondb',
      ensureConnected: jest.fn().mockResolvedValue(false),
      ping: jest.fn(),
    } as unknown as DatabaseService;
    const pipelineState = {} as unknown as PipelineStateRepository;

    const controller = new HealthController(db, pipelineState);
    const res = await controller.health();

    expect(res).toEqual({
      status: 'ok',
      mongo: false,
      database_ok: false,
      database: 'neondb',
      engine: 'postgresql',
      provider: 'neon',
    });
  });
});
