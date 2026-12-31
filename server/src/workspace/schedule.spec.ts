import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ChatbotService } from '../chatbot/chatbot.service';
import type { DatabaseService } from '../database/database.service';
import {
  clearStaffDirectory,
  setStaffDirectory,
} from '../whatsapp/whatsapp.audience';
import {
  dateInIndia,
  findOverlappingSchedules,
  formatDisplayDate,
  formatTimeRange,
  inspectConfiguredMpNumbers,
  parseConfiguredMpNumbers,
  parseScheduleRequest,
  SCHEDULE_EVENT_TYPES,
  SCHEDULE_STATUSES,
  SCHEDULE_TEMPLATES,
  sortSchedules,
  toPublicScheduleEvent,
  toScheduleItem,
  validateScheduleInput,
  type PublicScheduleEvent,
} from './schedule';
import {
  buildScheduleSvgs,
  clearScheduleImageCache,
  IMAGE_HEIGHT,
  IMAGE_WIDTH,
  rasterizeScheduleSvg,
  suggestedScheduleFilename,
} from './schedule-image';
import { ScheduleService, type ScheduleUserContext } from './schedule.service';

function createMockDb(
  initial: Record<string, Array<Record<string, unknown>>> = {},
) {
  const store: Record<string, Array<Record<string, unknown>>> = { ...initial };
  let connected = true;
  let seq = 1;

  const ensure = (name: string) => {
    if (!store[name]) store[name] = [];
    return store[name];
  };

  const matches = (
    doc: Record<string, unknown>,
    filter: Record<string, unknown>,
  ) => {
    for (const [k, v] of Object.entries(filter)) {
      if (
        v &&
        typeof v === 'object' &&
        '$in' in (v as Record<string, unknown>)
      ) {
        const list = (v as { $in: unknown[] }).$in;
        if (!list.includes(doc[k])) return false;
      } else if (k === '_id') {
        if (String(doc._id) !== String(v)) return false;
      } else if (doc[k] !== v) {
        return false;
      }
    }
    return true;
  };

  const db = {
    setConnected: (val: boolean) => {
      connected = val;
    },
    store,
    ensureConnected: async () => connected,
    query: async () => [],
    collection: (name: string) => ({
      find: (filter: Record<string, unknown> = {}) => ({
        toArray: async () => ensure(name).filter((doc) => matches(doc, filter)),
        sort: () => ({
          limit: () => ({
            toArray: async () =>
              ensure(name).filter((doc) => matches(doc, filter)),
          }),
        }),
      }),
      findOne: async (filter: Record<string, unknown> = {}) =>
        ensure(name).find((doc) => matches(doc, filter)) || null,
      insertOne: async (doc: Record<string, unknown>) => {
        const _id = doc._id != null ? String(doc._id) : `${name}-${seq++}`;
        if (ensure(name).some((existing) => String(existing._id) === _id)) {
          const dupErr = new Error('duplicate document') as Error & {
            code: number;
          };
          dupErr.code = 11000;
          throw dupErr;
        }
        const saved = { ...doc, _id };
        ensure(name).push(saved);
        return { insertedId: _id };
      },
      findOneAndUpdate: async (
        filter: Record<string, unknown>,
        update: { $set?: Record<string, unknown> },
      ) => {
        const found = ensure(name).find((doc) => matches(doc, filter));
        if (!found) return null;
        Object.assign(found, update.$set || {});
        return { ...found };
      },
    }),
  };

  return db as unknown as DatabaseService & {
    store: Record<string, Array<Record<string, unknown>>>;
    setConnected: (val: boolean) => void;
  };
}

const paUser: ScheduleUserContext = {
  id: 'u1',
  email: 'pa@janavignanam.local',
  name: 'Personal Assistant',
  role: 'pa',
  workspaceId: 'default',
};

const mpUser: ScheduleUserContext = {
  id: 'u-mp',
  email: 'mp@janavignanam.local',
  name: 'MP',
  role: 'mp',
  workspaceId: 'default',
};

describe('Schedule domain helpers', () => {
  it('defines the exact mandatory event types, statuses, and 5 templates', () => {
    expect(SCHEDULE_EVENT_TYPES).toHaveLength(10);
    expect(SCHEDULE_STATUSES).toEqual([
      'Scheduled',
      'Confirmed',
      'Completed',
      'Postponed',
      'Cancelled',
    ]);
    expect(SCHEDULE_TEMPLATES.map((t) => t.label)).toEqual([
      'Executive Classic',
      'Vertical Timeline',
      'Premium Schedule Cards',
      'Official Yellow Bulletin',
      'Minimal Agenda',
    ]);
  });

  it('formats display dates and time ranges accurately', () => {
    expect(formatDisplayDate('2026-12-23')).toBe('Wednesday, 23 December 2026');
    expect(formatTimeRange('09:30', '10:45')).toBe('9:30 AM – 10:45 AM');
    expect(formatTimeRange('14:00', '')).toBe('2:00 PM');
    expect(formatTimeRange('', '')).toBe('Time not set');
  });

  it('validates mandatory and optional fields properly', () => {
    const bad = validateScheduleInput({
      title: '   ',
      scheduleDate: '2026-02-31',
      startTime: '14:00',
      endTime: '13:00',
      venue: '',
      eventType: 'Invalid Type',
      status: 'Invalid',
      contactNumber: '123',
    });
    expect(bad.errors.title).toBeDefined();
    expect(bad.errors.scheduleDate).toBeDefined();
    expect(bad.errors.endTime).toBeDefined();
    expect(bad.errors.venue).toBeDefined();
    expect(bad.errors.eventType).toBeDefined();
    expect(bad.errors.status).toBeDefined();
    expect(bad.errors.contactNumber).toBeDefined();

    const good = validateScheduleInput({
      title: 'Review Meeting',
      scheduleDate: '2026-12-23',
      startTime: '10:00',
      endTime: '11:00',
      venue: 'Collectorate',
      eventType: 'Review Meeting',
      status: 'Scheduled',
      contactNumber: '9876543210',
    });
    expect(Object.keys(good.errors)).toHaveLength(0);
  });

  it('sorts schedules chronologically with untimed legacy items placed last', () => {
    const items = [
      toScheduleItem({
        _id: '3',
        section: 'visits',
        title: 'Legacy untimed',
        visitDate: '2026-12-23',
        place: 'Vinukonda',
      }),
      toScheduleItem({
        _id: '2',
        section: 'schedules',
        title: 'Afternoon meeting',
        scheduleDate: '2026-12-23',
        startTime: '14:00',
        venue: 'Narasaraopet',
      }),
      toScheduleItem({
        _id: '1',
        section: 'schedules',
        title: 'Morning meeting',
        scheduleDate: '2026-12-23',
        startTime: '09:30',
        venue: 'Sattenapalli',
      }),
    ];
    const sorted = sortSchedules(items);
    expect(sorted.map((s) => s.id)).toEqual(['1', '2', '3']);
  });

  it('detects overlapping active schedules and ignores inactive/self/untimed records', () => {
    const existing = [
      toScheduleItem({
        _id: 'a',
        section: 'schedules',
        title: 'Meeting A',
        scheduleDate: '2026-12-23',
        startTime: '10:00',
        endTime: '11:00',
        status: 'Scheduled',
      }),
      toScheduleItem({
        _id: 'b',
        section: 'schedules',
        title: 'Cancelled B',
        scheduleDate: '2026-12-23',
        startTime: '10:00',
        endTime: '11:00',
        status: 'Cancelled',
      }),
      toScheduleItem({
        _id: 'c',
        section: 'visits',
        title: 'Untimed Visit',
        visitDate: '2026-12-23',
        status: 'Visit',
      }),
    ];

    expect(
      findOverlappingSchedules(
        {
          scheduleDate: '2026-12-23',
          startTime: '10:30',
          endTime: '11:30',
          status: 'Confirmed',
        },
        existing,
      ).map((x) => x.id),
    ).toEqual(['a']);

    expect(
      findOverlappingSchedules(
        {
          id: 'a',
          scheduleDate: '2026-12-23',
          startTime: '10:00',
          endTime: '11:00',
          status: 'Scheduled',
        },
        existing,
      ),
    ).toHaveLength(0);
  });

  it('strips private contact numbers and remarks from public image events', () => {
    const item = toScheduleItem({
      _id: 'secret-id',
      section: 'schedules',
      title: 'Public Meeting',
      scheduleDate: '2026-12-23',
      startTime: '10:00',
      venue: 'Town Hall',
      contactNumber: '9999988888',
      remarks: 'Confidential internal note',
    });
    const pub = toPublicScheduleEvent(item) as unknown as Record<
      string,
      unknown
    >;
    expect(pub.contactNumber).toBeUndefined();
    expect(pub.leadPhone).toBeUndefined();
    expect(pub.remarks).toBeUndefined();
    expect(pub.id).toBeUndefined();
  });

  it('parses English and Telugu WhatsApp schedule requests accurately', () => {
    const now = new Date('2026-12-23T05:00:00Z'); // 2026-12-23 in Asia/Kolkata
    expect(parseScheduleRequest('Schedule', now)).toEqual({
      date: '2026-12-23',
      isToday: true,
    });
    expect(parseScheduleRequest("Today's schedule", now)).toEqual({
      date: '2026-12-23',
      isToday: true,
    });
    expect(parseScheduleRequest("Show tomorrow's meetings", now)).toEqual({
      date: '2026-12-24',
      isToday: false,
    });
    expect(parseScheduleRequest('Schedule for 25 December 2026', now)).toEqual({
      date: '2026-12-25',
      isToday: false,
    });
    expect(parseScheduleRequest('ఈరోజు షెడ్యూల్', now)).toEqual({
      date: '2026-12-23',
      isToday: true,
    });
    expect(parseScheduleRequest('రేపటి షెడ్యూల్', now)).toEqual({
      date: '2026-12-24',
      isToday: false,
    });
    expect(parseScheduleRequest('నా షెడ్యూల్ చూపించు', now)).toEqual({
      date: '2026-12-23',
      isToday: true,
    });
    expect(
      parseScheduleRequest('Water problem grievance status', now),
    ).toBeNull();
    expect(parseScheduleRequest('Hello sir', now)).toBeNull();
  });
});

describe('ScheduleService persistence, filtering, RBAC, and Send to MP', () => {
  beforeEach(() => {
    clearScheduleImageCache();
    clearStaffDirectory();
  });

  it('creates, prevents duplicates, detects overlap, edits preserving metadata, and filters views', async () => {
    const today = dateInIndia(new Date('2026-12-23T05:00:00Z'));
    const db = createMockDb({
      jv_records: [
        {
          _id: 'legacy-1',
          section: 'visits',
          title: 'Old Uploaded Visit',
          visitDate: '2026-12-20',
          visitTime: '',
          place: 'Vinukonda',
          createdAt: '2026-12-19T10:00:00Z',
          createdBy: 'admin',
          source: 'import',
        },
      ],
    });
    const service = new ScheduleService(db);

    // Create with idempotency key
    const created = await service.createSchedule(
      {
        title: 'Official Review',
        scheduleDate: today,
        startTime: '10:00',
        endTime: '11:00',
        eventType: 'Review Meeting',
        venue: 'Camp Office',
        constituency: 'Narasaraopet',
        contactNumber: '9876543210',
        remarks: 'Internal note',
        status: 'Scheduled',
        idempotencyKey: 'idem-1',
      },
      paUser,
    );
    expect(created.saved).toBe(true);
    expect(created.schedule?.id).toBeTruthy();

    // Repeat identical idempotency key returns saved record without duplicating
    const dup = await service.createSchedule(
      {
        title: 'Official Review',
        scheduleDate: today,
        startTime: '10:00',
        endTime: '11:00',
        eventType: 'Review Meeting',
        venue: 'Camp Office',
        status: 'Scheduled',
        idempotencyKey: 'idem-1',
      },
      paUser,
    );
    expect(dup.schedule?.id).toBe(created.schedule?.id);
    expect(
      db.store.jv_records.filter((r) => r.section === 'schedules'),
    ).toHaveLength(1);

    // Overlapping schedule warns before saving
    const overlap = await service.createSchedule(
      {
        title: 'Second Meeting',
        scheduleDate: today,
        startTime: '10:30',
        endTime: '11:30',
        eventType: 'Official Meeting',
        venue: 'Collectorate',
        status: 'Scheduled',
      },
      paUser,
    );
    expect(overlap.saved).toBe(false);
    expect(overlap.requiresOverlapConfirmation).toBe(true);
    expect(overlap.conflicts).toHaveLength(1);

    // Proceeds with confirmOverlap
    const forced = await service.createSchedule(
      {
        title: 'Second Meeting',
        scheduleDate: today,
        startTime: '10:30',
        endTime: '11:30',
        eventType: 'Official Meeting',
        venue: 'Collectorate',
        status: 'Confirmed',
        confirmOverlap: true,
      },
      paUser,
    );
    expect(forced.saved).toBe(true);

    // Edit preserves ID, createdAt, createdBy and increments revision
    const origId = created.schedule!.id;
    const origCreatedAt = created.schedule!.createdAt;
    const edited = await service.updateSchedule(
      origId,
      {
        title: 'Official Review Updated',
        scheduleDate: today,
        startTime: '09:00',
        endTime: '09:45',
        eventType: 'Review Meeting',
        venue: 'MP Camp Office',
        status: 'Confirmed',
      },
      paUser,
    );
    expect(edited.saved).toBe(true);
    expect(edited.schedule?.id).toBe(origId);
    expect(edited.schedule?.createdAt).toBe(origCreatedAt);
    expect(edited.schedule?.createdBy).toBe(paUser.email);
    expect(edited.schedule?.revision).toBe(2);
    expect(edited.schedule?.title).toBe('Official Review Updated');

    // View filtering
    const todayList = await service.listSchedules({
      view: 'today',
      user: paUser,
      now: new Date('2026-12-23T05:00:00Z'),
    });
    expect(todayList.items).toHaveLength(2);
    expect(todayList.items[0].id).toBe(origId);

    const pastList = await service.listSchedules({
      view: 'past',
      user: paUser,
      now: new Date('2026-12-23T05:00:00Z'),
    });
    expect(pastList.items).toHaveLength(1);
    expect(pastList.items[0].id).toBe('legacy-1');
    expect(pastList.items[0].startTime).toBe('');

    const allList = await service.listSchedules({
      view: 'all',
      user: paUser,
      now: new Date('2026-12-23T05:00:00Z'),
    });
    expect(allList.total).toBe(3);

    // Concurrent duplicate submissions with the same idempotency key create only ONE record
    const [c1, c2] = await Promise.all([
      service.createSchedule(
        {
          title: 'Concurrent Event',
          scheduleDate: today,
          startTime: '17:00',
          eventType: 'Official Meeting',
          venue: 'Collectorate',
          status: 'Scheduled',
          idempotencyKey: 'concurrent-key',
        },
        paUser,
      ),
      service.createSchedule(
        {
          title: 'Concurrent Event',
          scheduleDate: today,
          startTime: '17:00',
          eventType: 'Official Meeting',
          venue: 'Collectorate',
          status: 'Scheduled',
          idempotencyKey: 'concurrent-key',
        },
        paUser,
      ),
    ]);
    expect(c1.schedule?.id).toBe(c2.schedule?.id);
    expect(
      db.store.jv_records.filter((r) => r.title === 'Concurrent Event'),
    ).toHaveLength(1);

    // Fail-closed RBAC checks:
    // 1. Missing role cannot view, create, edit, or send
    const noRoleUser: ScheduleUserContext = {
      id: 'u-norole',
      email: 'legacy@test.local',
      name: 'Legacy No Role',
      workspaceId: 'default',
    };
    await expect(
      service.listSchedules({ view: 'today', user: noRoleUser }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.createSchedule(
        {
          title: 'Blocked',
          scheduleDate: today,
          startTime: '16:00',
          eventType: 'Other',
          venue: 'Test',
          status: 'Scheduled',
        },
        noRoleUser,
      ),
    ).rejects.toThrow(ForbiddenException);

    // 2. Missing workspaceId fails closed
    const noWsUser: ScheduleUserContext = {
      id: 'u-nows',
      email: 'nows@test.local',
      name: 'No WS',
      role: 'pa',
    };
    await expect(
      service.listSchedules({ view: 'today', user: noWsUser }),
    ).rejects.toThrow(ForbiddenException);

    // 3. Viewer cannot view/create/edit/send
    await expect(
      service.createSchedule(
        {
          title: 'Unauthorized',
          scheduleDate: today,
          startTime: '16:00',
          eventType: 'Other',
          venue: 'Test',
          status: 'Scheduled',
        },
        {
          id: 'u2',
          email: 'viewer@test.local',
          name: 'Viewer',
          role: 'viewer',
          workspaceId: 'default',
        },
      ),
    ).rejects.toThrow(ForbiddenException);

    // 4. MP can view own workspace schedule, CANNOT create/edit/send
    const mpView = await service.listSchedules({
      view: 'today',
      user: mpUser,
      now: new Date('2026-12-23T05:00:00Z'),
    });
    expect(mpView.total).toBeGreaterThan(0);
    await expect(
      service.createSchedule(
        {
          title: 'MP Edit Attempt',
          scheduleDate: today,
          startTime: '18:00',
          eventType: 'Other',
          venue: 'Test',
          status: 'Scheduled',
        },
        mpUser,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.sendScheduleToMp(
        { mode: 'daily', date: today, templateId: 1, confirmed: true },
        mpUser,
      ),
    ).rejects.toThrow(ForbiddenException);

    // 5. Cross-workspace isolation
    const otherWsPa: ScheduleUserContext = {
      id: 'u-ws2',
      email: 'other@test.local',
      name: 'Other WS PA',
      role: 'pa',
      workspaceId: 'other-workspace',
    };
    await expect(
      service.getScheduleByIdAuthorized(origId, otherWsPa),
    ).rejects.toThrow(ForbiddenException);
    const otherList = await service.listSchedules({
      view: 'all',
      user: otherWsPa,
    });
    expect(otherList.total).toBe(0);
  });

  it('rejects unconfirmed send and enforces 24-hour Meta policy when no template is configured', async () => {
    const db = createMockDb({
      jv_records: [
        {
          _id: 's1',
          section: 'schedules',
          title: 'Test Event',
          scheduleDate: '2026-12-23',
          startTime: '10:00',
          venue: 'Town Hall',
          status: 'Scheduled',
        },
      ],
      birthday_contacts: [
        {
          _id: 'mp1',
          phone: '919876543210',
          role: 'mp',
          lastInboundAt: '2026-12-20T00:00:00Z', // closed (>24h)
        },
      ],
    });
    const service = new ScheduleService(db);
    const env = {
      WHATSAPP_ENABLED: 'true',
      WHATSAPP_ACCESS_TOKEN: 'test-token',
      WHATSAPP_PHONE_NUMBER_ID: '12345',
    } as NodeJS.ProcessEnv;

    await expect(
      service.sendScheduleToMp(
        { mode: 'daily', date: '2026-12-23', templateId: 1, confirmed: false },
        paUser,
        fetch,
        env,
      ),
    ).rejects.toThrow(BadRequestException);

    const log = await service.sendScheduleToMp(
      {
        mode: 'daily',
        date: '2026-12-23',
        templateId: 1,
        confirmed: true,
        idempotencyKey: 'send-1',
      },
      paUser,
      fetch,
      env,
    );
    expect(log.status).toBe('configuration_required');
    expect(log.userMessage).toBe(
      'WhatsApp schedule template configuration is missing. Please contact the administrator.',
    );

    // PENDING template blocks sending with exact message
    const pendingFetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: '1139192029122433',
              name: 'jv_mp_daily_schedule',
              language: 'en',
              status: 'PENDING',
              category: 'UTILITY',
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;
    const pendingEnv = {
      ...env,
      WHATSAPP_WABA_ID: '1669971407595004',
      WHATSAPP_SCHEDULE_TEMPLATE_NAME: 'jv_mp_daily_schedule',
      WHATSAPP_SCHEDULE_TEMPLATE_LANGUAGE: 'en',
    } as NodeJS.ProcessEnv;
    const pendingLog = await service.sendScheduleToMp(
      {
        mode: 'daily',
        date: '2026-12-23',
        templateId: 1,
        confirmed: true,
        idempotencyKey: 'send-pending',
      },
      paUser,
      pendingFetch,
      pendingEnv,
    );
    expect(pendingLog.status).toBe('configuration_required');
    expect(pendingLog.userMessage).toBe(
      'Schedule sharing is temporarily unavailable because the WhatsApp message template is awaiting Meta approval.',
    );

    // REJECTED template blocks sending with exact message
    const rejectedFetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: '1139192029122433',
              name: 'jv_mp_daily_schedule',
              language: 'en',
              status: 'REJECTED',
              category: 'UTILITY',
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;
    const rejectedLog = await service.sendScheduleToMp(
      {
        mode: 'daily',
        date: '2026-12-23',
        templateId: 1,
        confirmed: true,
        idempotencyKey: 'send-rejected',
      },
      paUser,
      rejectedFetch,
      pendingEnv,
    );
    expect(rejectedLog.status).toBe('configuration_required');
    expect(rejectedLog.userMessage).toBe(
      'Schedule sharing is unavailable because the WhatsApp message template requires correction and approval.',
    );

    // APPROVED template uploads dynamic PNG and sends IMAGE-header template with date param
    const sentCalls: Array<{ url: string; body: unknown }> = [];
    const approvedFetch = (async (url: string, init?: RequestInit) => {
      const u = String(url);
      sentCalls.push({ url: u, body: init?.body });
      if (u.includes('/message_templates')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: '1139192029122433',
                name: 'jv_mp_daily_schedule',
                language: 'en',
                status: 'APPROVED',
                category: 'UTILITY',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes('/media')) {
        return new Response(JSON.stringify({ id: 'runtime-media-999' }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({ messages: [{ id: 'wamid-tpl-1' }] }),
        {
          status: 200,
        },
      );
    }) as typeof fetch;

    const approvedLog = await service.sendScheduleToMp(
      {
        mode: 'daily',
        date: '2026-12-23',
        templateId: 1,
        confirmed: true,
        idempotencyKey: 'send-approved',
      },
      paUser,
      approvedFetch,
      pendingEnv,
    );
    expect(approvedLog.status).toBe('accepted');
    expect(approvedLog.usedTemplate).toBe(true);
    expect(approvedLog.userMessage).toBe(
      'Schedule submitted to WhatsApp successfully.',
    );
    const msgCall = sentCalls.find((c) => c.url.includes('/messages'));
    const bodyJson = JSON.parse(String(msgCall?.body || '{}'));
    expect(bodyJson.type).toBe('template');
    expect(bodyJson.template.name).toBe('jv_mp_daily_schedule');
    expect(bodyJson.template.language.code).toBe('en');
    expect(bodyJson.template.components[0]).toEqual({
      type: 'header',
      parameters: [{ type: 'image', image: { id: 'runtime-media-999' } }],
    });
    expect(bodyJson.template.components[1]).toEqual({
      type: 'body',
      parameters: [{ type: 'text', text: '23 December 2026' }],
    });

    // Media upload failure returns exact user message
    const failUploadFetch = (async (url: string) => {
      const u = String(url);
      if (u.includes('/message_templates')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: '1',
                name: 'jv_mp_daily_schedule',
                language: 'en',
                status: 'APPROVED',
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ error: { message: 'upload failed' } }),
        { status: 500 },
      );
    }) as typeof fetch;
    const failLog = await service.sendScheduleToMp(
      {
        mode: 'daily',
        date: '2026-12-23',
        templateId: 1,
        confirmed: true,
        idempotencyKey: 'send-upload-fail',
      },
      paUser,
      failUploadFetch,
      pendingEnv,
    );
    expect(failLog.status).toBe('failed');
    expect(failLog.userMessage).toBe(
      'Unable to upload the schedule image. Please try again.',
    );

    // Open 24-hour messaging window uses normal image message instead of paid template
    db.store.birthday_contacts[0].lastInboundAt = new Date().toISOString();
    sentCalls.length = 0;
    const openLog = await service.sendScheduleToMp(
      {
        mode: 'daily',
        date: '2026-12-23',
        templateId: 2,
        confirmed: true,
        idempotencyKey: 'send-open',
      },
      paUser,
      approvedFetch,
      pendingEnv,
    );
    expect(openLog.status).toBe('accepted');
    expect(openLog.usedTemplate).toBe(false);
    expect(openLog.userMessage).toBe(
      'Schedule submitted to WhatsApp successfully.',
    );
    const openMsg = sentCalls.find((c) => c.url.includes('/messages'));
    expect(JSON.parse(String(openMsg?.body || '{}')).type).toBe('image');

    // Ambiguous MP recipients (>1 role:'mp' in same workspace) MUST fail safely
    db.store.birthday_contacts.push({
      _id: 'mp2',
      phone: '919111111111',
      role: 'mp',
    });
    const ambiguous = await service.resolveAuthorizedMpPhone('default');
    expect(ambiguous).toBeNull();

    // Multi-number MP_WHATSAPP_NUMBERS with independent 24-hour windows
    const multiEnv = {
      ...pendingEnv,
      MP_WHATSAPP_NUMBERS: '919000001111,919000002222',
    } as NodeJS.ProcessEnv;
    db.store.birthday_contacts.push(
      {
        _id: 'e1',
        phone: '919000001111',
        role: 'superadmin',
        lastInboundAt: new Date().toISOString(),
      },
      {
        _id: 'e2',
        phone: '919000002222',
        role: 'mp',
        lastInboundAt: '2026-10-01T00:00:00Z',
      },
    );
    const list = await service.resolveAuthorizedMpRecipients(
      'default',
      multiEnv,
    );
    expect(list).toHaveLength(2);
    expect(list[0].last4).toBe('1111');
    expect(list[0].freeTextWindowOpen).toBe(true);
    expect(list[1].last4).toBe('2222');
    expect(list[1].freeTextWindowOpen).toBe(false);

    // Reject arbitrary phone numbers or unknown recipient IDs
    await expect(
      service.sendScheduleToMp(
        {
          mode: 'daily',
          date: '2026-12-23',
          templateId: 1,
          confirmed: true,
          recipientIds: ['919999999999'],
          idempotencyKey: 'send-arbitrary',
        },
        paUser,
        approvedFetch,
        multiEnv,
      ),
    ).rejects.toThrow(BadRequestException);

    // Require explicit recipient choice when multiple MP numbers are configured
    await expect(
      service.sendScheduleToMp(
        {
          mode: 'daily',
          date: '2026-12-23',
          templateId: 1,
          confirmed: true,
          idempotencyKey: 'send-no-choice',
        },
        paUser,
        approvedFetch,
        multiEnv,
      ),
    ).rejects.toThrow(BadRequestException);

    // Sending to BOTH checks each recipient window independently (image for open, template for closed)
    sentCalls.length = 0;
    const bothLog = await service.sendScheduleToMp(
      {
        mode: 'daily',
        date: '2026-12-23',
        templateId: 1,
        confirmed: true,
        recipientIds: ['mp-1', 'mp-2'],
        idempotencyKey: 'send-both',
      },
      paUser,
      approvedFetch,
      multiEnv,
    );
    expect(bothLog.status).toBe('accepted');
    expect(bothLog.results).toHaveLength(2);
    expect(bothLog.results?.[0].usedTemplate).toBe(false);
    expect(bothLog.results?.[1].usedTemplate).toBe(true);
  }, 30000);
});

describe('Schedule image templates & overflow pagination', () => {
  const sampleEvents: PublicScheduleEvent[] = [
    {
      scheduleDate: '2026-12-23',
      startTime: '09:30',
      endTime: '10:30',
      legacyTimeLabel: '',
      title: 'Review Meeting with Irrigation Officials',
      eventType: 'Review Meeting',
      venue: 'MP Camp Office, Narasaraopet',
      constituency: 'Narasaraopet',
      mandal: 'Narasaraopet',
      village: '',
      meetingWith: 'District Collector',
      purpose: 'Discuss canal maintenance and water release schedule.',
      status: 'Confirmed',
    },
    {
      scheduleDate: '2026-12-23',
      startTime: '14:00',
      endTime: '',
      legacyTimeLabel: '',
      title: 'సత్తెనపల్లి నియోజకవర్గ పర్యటన',
      eventType: 'Constituency Visit',
      venue: 'Sattenapalli Town',
      constituency: 'Sattenapalle',
      mandal: 'Sattenapalli',
      village: '',
      meetingWith: '',
      purpose: 'ప్రజా సమస్యల పరిశీలన',
      status: 'Scheduled',
    },
  ];

  it('generates all 5 templates at 1080x1350 with exact branding, colors, and Today vs Daily heading', () => {
    const now = new Date('2026-12-23T05:00:00Z');
    for (const tpl of SCHEDULE_TEMPLATES) {
      const todaySet = buildScheduleSvgs({
        templateId: tpl.id,
        date: '2026-12-23',
        events: sampleEvents,
        now,
      });
      expect(todaySet.totalPages).toBe(1);
      const svg = todaySet.pages[0].svg;
      expect(svg).toContain(`width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}"`);
      expect(svg).toContain('Sri Lavu Sri Krishna Devarayalu');
      expect(svg).toContain('Member of Parliament');
      expect(svg).toContain('TODAY&apos;S SCHEDULE');
      expect(svg).toContain('Wednesday, 23 December 2026');
      expect(svg).toContain('JanaVignanam');
      expect(svg).toContain('#FACC15');
      expect(svg).toContain('#0B0B0B');
      expect(svg).toContain('సత్తెనపల్లి నియోజకవర్గ పర్యటన');
      expect(todaySet.pages[0].filename).toBe(
        suggestedScheduleFilename('2026-12-23', tpl.id, 1, 1),
      );

      // Future date MUST say DAILY SCHEDULE, never TODAY'S SCHEDULE
      const futureSet = buildScheduleSvgs({
        templateId: tpl.id,
        date: '2026-12-25',
        events: sampleEvents,
        now,
      });
      expect(futureSet.pages[0].svg).toContain('DAILY SCHEDULE');
      expect(futureSet.pages[0].svg).not.toContain('TODAY&apos;S SCHEDULE');
    }
  });

  it('splits long schedules into multiple numbered pages preserving all events', () => {
    const many: PublicScheduleEvent[] = Array.from(
      { length: 14 },
      (_, idx) => ({
        scheduleDate: '2026-12-23',
        startTime: `${String(8 + Math.floor(idx / 2)).padStart(2, '0')}:${idx % 2 === 0 ? '00' : '30'}`,
        endTime: '',
        legacyTimeLabel: '',
        title: `Schedule Event Number ${idx + 1}`,
        eventType: 'Official Meeting',
        venue: `Venue Hall ${idx + 1}`,
        constituency: 'Narasaraopet',
        mandal: 'Narasaraopet',
        village: '',
        meetingWith: `Official ${idx + 1}`,
        purpose: 'Agenda item details for review and action.',
        status: 'Scheduled',
      }),
    );
    const set = buildScheduleSvgs({
      templateId: 1,
      date: '2026-12-23',
      events: many,
      now: new Date('2026-12-23T05:00:00Z'),
    });
    expect(set.totalPages).toBeGreaterThan(1);
    set.pages.forEach((page, i) => {
      expect(page.svg).toContain('Sri Lavu Sri Krishna Devarayalu');
      expect(page.svg).toContain(`Page ${i + 1} of ${set.totalPages}`);
    });
    const combined = set.pages.map((p) => p.svg).join('\n');
    for (let i = 1; i <= 14; i += 1) {
      expect(combined).toContain(`Schedule Event Number ${i}`);
    }
  });

  it('rasterizes SVG to a real PNG buffer on this host', async () => {
    const set = buildScheduleSvgs({
      templateId: 1,
      date: '2026-12-23',
      events: sampleEvents,
      now: new Date('2026-12-23T05:00:00Z'),
    });
    const png = await rasterizeScheduleSvg(set.pages[0].svg);
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(png.length).toBeGreaterThan(5000);
  }, 30000);
});

describe('ChatbotService schedule integration', () => {
  afterEach(() => {
    clearStaffDirectory();
  });

  it('returns the latest schedule image to authorized MP, handles empty and DB unavailable', async () => {
    setStaffDirectory([{ phone: '919000000001', role: 'mp', name: 'MP' }]);
    const db = createMockDb({
      jv_records: [
        {
          _id: 'sc1',
          section: 'schedules',
          title: 'Initial Title',
          scheduleDate: '2026-12-23',
          startTime: '10:00',
          venue: 'Camp Office',
          status: 'Scheduled',
          revision: 1,
          updatedAt: '2026-12-23T04:00:00Z',
        },
      ],
    });
    const scheduleService = new ScheduleService(db);
    const bot = new ChatbotService(
      undefined,
      db,
      undefined,
      undefined,
      undefined,
      undefined,
      scheduleService,
    );

    const calls: Array<{ url: string; body: unknown }> = [];
    const mockFetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body });
      if (String(url).includes('/media')) {
        return new Response(JSON.stringify({ id: 'media-123' }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ messages: [{ id: 'wamid-1' }] }), {
        status: 200,
      });
    }) as typeof fetch;

    const env = {
      WHATSAPP_ENABLED: 'true',
      CHATBOT_ENABLED: 'true',
      WHATSAPP_ACCESS_TOKEN: 'tok',
      WHATSAPP_PHONE_NUMBER_ID: '12345',
    } as NodeJS.ProcessEnv;

    const makePayload = (text: string, id: string, from = '919000000001') => ({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '12345' },
                messages: [{ id, from, type: 'text', text: { body: text } }],
              },
            },
          ],
        },
      ],
    });

    await bot.handle(makePayload('Schedule', 'm1'), {
      env,
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(calls.some((c) => c.url.includes('/media'))).toBe(true);
    const imageMsg = calls.find((c) => c.url.includes('/messages'));
    expect(String(imageMsg?.body || '')).toContain('"type":"image"');
    expect(String(imageMsg?.body || '')).toContain('media-123');
    expect(String(imageMsg?.body || '')).toContain(
      'Please find your schedule for Wednesday, 23 December 2026.',
    );

    // Duplicate webhook message_id does NOT double-send
    calls.length = 0;
    const dupBot = new ChatbotService(
      undefined,
      db,
      undefined,
      undefined,
      undefined,
      undefined,
      scheduleService,
    );
    await dupBot.handle(makePayload('Schedule', 'm1'), {
      env,
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(calls).toHaveLength(0);

    // Unauthorized sender gets ignored
    calls.length = 0;
    await bot.handle(makePayload('Schedule', 'm2', '919999999999'), {
      env,
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(calls).toHaveLength(0);

    // Person role cannot retrieve MP's private schedule even if listed
    setStaffDirectory([
      { phone: '919000000001', role: 'mp', name: 'MP' },
      { phone: '918888888888', role: 'person', name: 'Citizen' },
    ]);
    calls.length = 0;
    await bot.handle(makePayload('Schedule', 'm-person', '918888888888'), {
      env,
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(calls.some((c) => c.url.includes('/media'))).toBe(false);

    // Tomorrow with no schedules returns controlled empty message
    calls.length = 0;
    await bot.handle(makePayload("Tomorrow's schedule", 'm3'), {
      env,
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(String(calls[0]?.body || '')).toContain(
      'Sir, no schedule has been recorded for Thursday, 24 December 2026.',
    );

    // Today with no schedules returns exact required message
    const emptyDb = createMockDb({ jv_records: [] });
    const emptyBot = new ChatbotService(
      undefined,
      emptyDb,
      undefined,
      undefined,
      undefined,
      undefined,
      new ScheduleService(emptyDb),
    );
    calls.length = 0;
    await emptyBot.handle(
      makePayload('SCHEDULE', 'm-empty-today', '919000001111'),
      {
        env: { ...env, MP_WHATSAPP_NUMBERS: '919000001111,919000002222' },
        fetchImpl: mockFetch,
        now: () => new Date('2026-12-23T05:00:00Z'),
      },
    );
    expect(String(calls[0]?.body || '')).toContain(
      'Sir, no schedule has been recorded for today.',
    );

    // MP Number 2 gets reply ONLY to MP Number 2 in same chat (even when MP_WHATSAPP_NUMBERS has both)
    calls.length = 0;
    await bot.handle(makePayload('షెడ్యూల్', 'm-mp2-only', '919000002222'), {
      env: { ...env, MP_WHATSAPP_NUMBERS: '919000001111,919000002222' },
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    const mp2Msgs = calls.filter((c) => c.url.includes('/messages'));
    expect(mp2Msgs).toHaveLength(1);
    expect(JSON.parse(String(mp2Msgs[0].body || '{}')).to).toBe('919000002222');
    expect(JSON.parse(String(mp2Msgs[0].body || '{}')).type).toBe('image');

    // Edit schedule then request again -> reflects latest edited data
    await scheduleService.updateSchedule(
      'sc1',
      {
        title: 'Updated After Edit',
        scheduleDate: '2026-12-23',
        startTime: '11:00',
        eventType: 'Official Meeting',
        venue: 'New Venue Hall',
        status: 'Confirmed',
      },
      paUser,
    );
    calls.length = 0;
    await bot.handle(makePayload('ఈరోజు షెడ్యూల్', 'm-te-updated'), {
      env,
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(calls.some((c) => c.url.includes('/media'))).toBe(true);

    // Database unavailable returns controlled unavailable message
    db.setConnected(false);
    calls.length = 0;
    await bot.handle(makePayload('Schedule', 'm4'), {
      env,
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(String(calls[0]?.body || '')).toContain(
      'Unable to retrieve your schedule at the moment. Please try again shortly.',
    );

    // Directory unloaded -> fails closed (unless explicit env MP_WHATSAPP_NUMBER)
    clearStaffDirectory();
    calls.length = 0;
    await bot.handle(makePayload('Schedule', 'm-unloaded', '919777777777'), {
      env: { ...env, WHATSAPP_RECIPIENTS: '919777777777' },
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    expect(String(calls[0]?.body || '')).toContain('not authorized');

    // Quoted JSON-array MP_WHATSAPP_NUMBERS + quoted workspace ID works identically in chatbot
    db.setConnected(true);
    calls.length = 0;
    await bot.handle(makePayload('Schedule', 'm-json-mp', '919000002222'), {
      env: {
        ...env,
        MP_WHATSAPP_NUMBERS: '"[\\"919000001111\\", \\"+91-90000-02222\\"]"',
        MP_WHATSAPP_WORKSPACE_ID: '"default"',
      },
      fetchImpl: mockFetch,
      now: () => new Date('2026-12-23T05:00:00Z'),
    });
    const jsonMpMsgs = calls.filter((c) => c.url.includes('/messages'));
    expect(jsonMpMsgs).toHaveLength(1);
    expect(JSON.parse(String(jsonMpMsgs[0].body || '{}')).to).toBe(
      '919000002222',
    );
    expect(JSON.parse(String(jsonMpMsgs[0].body || '{}')).type).toBe('image');
  }, 30000);
});

describe('MP WhatsApp recipient parsing & sanitized diagnostics', () => {
  const paUser: ScheduleUserContext = {
    id: 'pa-1',
    email: 'pa@janavignanam.com',
    name: 'Personal Assistant',
    role: 'pa',
    workspaceId: 'default',
  };

  it('normalizes quoted, JSON array, semicolon, newline, whitespace, +91, 0-prefixed, and spaced formats', () => {
    expect(
      parseConfiguredMpNumbers({
        MP_WHATSAPP_NUMBERS: '"919000001111, 919000002222"',
      }),
    ).toEqual(['919000001111', '919000002222']);

    expect(
      parseConfiguredMpNumbers({
        MP_WHATSAPP_NUMBERS: '["919000001111","919000002222"]',
      }),
    ).toEqual(['919000001111', '919000002222']);

    expect(
      parseConfiguredMpNumbers({
        MP_WHATSAPP_NUMBERS: "'+91 90000 01111; 09000002222\n00919000001111'",
      }),
    ).toEqual(['919000001111', '919000002222']);

    expect(
      parseConfiguredMpNumbers({
        MP_WHATSAPP_NUMBERS: '9000001111 9000002222',
      }),
    ).toEqual(['919000001111', '919000002222']);

    const inspected = inspectConfiguredMpNumbers({
      MP_WHATSAPP_NUMBERS: '919000001111, not-a-phone, 919000001111',
      MP_WHATSAPP_WORKSPACE_ID: ' "default" ',
    });
    expect(inspected).toEqual({
      numbers: ['919000001111'],
      envVarPresent: true,
      sourceVars: ['MP_WHATSAPP_NUMBERS'],
      rawCount: 3,
      validCount: 1,
      invalidCount: 1,
      workspaceId: 'default',
    });
  });

  it('returns sanitized diagnostics in getShareMeta without exposing raw phone numbers', async () => {
    const db = createMockDb({
      jv_records: [],
      birthday_contacts: [
        {
          _id: 'c1',
          phone: '919000001111',
          role: 'mp',
          lastInboundAt: new Date().toISOString(),
        },
        {
          _id: 'c2',
          phone: '919000002222',
          role: 'mp',
          lastInboundAt: '2026-10-01T00:00:00Z',
        },
      ],
    });
    const service = new ScheduleService(db);

    const resolvedMeta = await service.getShareMeta({
      mode: 'daily',
      date: '2026-12-23',
      user: paUser,
      env: {
        MP_WHATSAPP_NUMBERS: '"919000001111,919000002222"',
        WHATSAPP_SCHEDULE_TEMPLATE_NAME: 'jv_mp_daily_schedule',
        RAILWAY_GIT_COMMIT_SHA: 'abc123def456',
      },
    });
    expect(resolvedMeta.mpConfigured).toBe(true);
    expect(resolvedMeta.recipients).toHaveLength(2);
    expect(resolvedMeta.diagnostics).toMatchObject({
      configPresent: true,
      configuredCount: 2,
      validCount: 2,
      invalidCount: 0,
      authorizedCount: 2,
      workspaceMatched: true,
      configSource: 'env',
      sourceVars: ['MP_WHATSAPP_NUMBERS'],
      resolutionStatus: 'resolved',
      deployedCommit: 'abc123def456',
    });
    expect(JSON.stringify(resolvedMeta)).not.toContain('919000001111');
    expect(JSON.stringify(resolvedMeta)).not.toContain('919000002222');

    const invalidMeta = await service.getShareMeta({
      mode: 'daily',
      date: '2026-12-23',
      user: paUser,
      env: { MP_WHATSAPP_NUMBERS: 'invalid-entry' },
    });
    expect(invalidMeta.mpConfigured).toBe(false);
    expect(invalidMeta.diagnostics.resolutionStatus).toBe('invalid_format');
    expect(invalidMeta.diagnostics.invalidCount).toBe(1);

    const mismatchMeta = await service.getShareMeta({
      mode: 'daily',
      date: '2026-12-23',
      user: paUser,
      env: {
        MP_WHATSAPP_NUMBERS: '919000001111,919000002222',
        MP_WHATSAPP_WORKSPACE_ID: 'other-workspace',
      },
    });
    expect(mismatchMeta.mpConfigured).toBe(false);
    expect(mismatchMeta.diagnostics.resolutionStatus).toBe(
      'workspace_mismatch',
    );
    expect(mismatchMeta.diagnostics.workspaceMatched).toBe(false);

    const ambiguousMeta = await service.getShareMeta({
      mode: 'daily',
      date: '2026-12-23',
      user: paUser,
      env: {},
    });
    expect(ambiguousMeta.mpConfigured).toBe(false);
    expect(ambiguousMeta.diagnostics.resolutionStatus).toBe(
      'ambiguous_directory',
    );
    expect(ambiguousMeta.diagnostics.recipientAmbiguity).toBe(true);
  });

  it('resolves two explicit MP recipients cleanly despite 3 role:mp DB contacts and excludes the third contact', async () => {
    const db = createMockDb({
      jv_records: [
        {
          _id: 'sc-3mp',
          section: 'schedules',
          title: 'Constituency Review',
          scheduleDate: '2026-12-23',
          startTime: '10:00',
          venue: 'Camp Office',
          status: 'Confirmed',
          revision: 1,
          updatedAt: '2026-12-23T04:00:00Z',
        },
      ],
      birthday_contacts: [
        {
          _id: 'c1',
          phone: '919000001111',
          role: 'superadmin',
          allowReplies: true,
          lastInboundAt: new Date().toISOString(),
        },
        {
          _id: 'c2',
          phone: '919000002222',
          role: 'mp',
          allowReplies: true,
          lastInboundAt: '2026-10-01T00:00:00Z',
        },
        {
          _id: 'c3',
          phone: '919000003333',
          role: 'mp',
          allowReplies: true,
          lastInboundAt: '2026-10-01T00:00:00Z',
        },
        {
          _id: 'c4',
          phone: '919000004444',
          role: 'mp',
          allowReplies: true,
          lastInboundAt: '2026-10-01T00:00:00Z',
        },
      ],
    });
    setStaffDirectory([
      { phone: '919000001111', role: 'superadmin', name: 'MP 1' },
      { phone: '919000002222', role: 'mp', name: 'MP 2' },
      { phone: '919000003333', role: 'mp', name: 'Third MP DB Contact' },
      { phone: '919000004444', role: 'mp', name: 'Fourth MP DB Contact' },
    ]);

    try {
      const env = {
        MP_WHATSAPP_NUMBERS: '919000001111,919000002222',
        WHATSAPP_ENABLED: 'true',
        CHATBOT_ENABLED: 'true',
        WHATSAPP_ACCESS_TOKEN: 'tok',
        WHATSAPP_PHONE_NUMBER_ID: '12345',
        WHATSAPP_WABA_ID: '1669971407595004',
        WHATSAPP_SCHEDULE_TEMPLATE_NAME: 'jv_mp_daily_schedule',
        WHATSAPP_SCHEDULE_TEMPLATE_LANGUAGE: 'en',
      } as NodeJS.ProcessEnv;

      const service = new ScheduleService(db);
      const meta = await service.getShareMeta({
        mode: 'daily',
        date: '2026-12-23',
        user: paUser,
        env,
      });

      expect(meta.mpConfigured).toBe(true);
      expect(meta.recipients).toHaveLength(2);
      expect(meta.recipients.map((r) => `${r.label}:${r.last4}`)).toEqual([
        'MP Number 1:1111',
        'MP Number 2:2222',
      ]);
      expect(meta.diagnostics).toMatchObject({
        configPresent: true,
        configuredCount: 2,
        validCount: 2,
        invalidCount: 0,
        authorizedCount: 2,
        workspaceMatched: true,
        recipientAmbiguity: false,
        configSource: 'env',
        resolutionStatus: 'resolved',
      });

      // Mixed valid + invalid explicit config must fail safely without selecting DB fallback
      const partialInvalidMeta = await service.getShareMeta({
        mode: 'daily',
        date: '2026-12-23',
        user: paUser,
        env: { ...env, MP_WHATSAPP_NUMBERS: '919000001111,invalid-number' },
      });
      expect(partialInvalidMeta.mpConfigured).toBe(false);
      expect(partialInvalidMeta.recipients).toEqual([]);
      expect(partialInvalidMeta.diagnostics.resolutionStatus).toBe(
        'invalid_format',
      );

      // Opted-out configured contact is rejected
      db.store.birthday_contacts[1].optedOut = true;
      const optOutMeta = await service.getShareMeta({
        mode: 'daily',
        date: '2026-12-23',
        user: paUser,
        env,
      });
      expect(optOutMeta.recipients.map((r) => r.last4)).toEqual(['1111']);
      delete db.store.birthday_contacts[1].optedOut;

      // Both configured MP numbers independently receive Schedule PNG only in their own chat,
      // while the 3rd role:'mp' DB contact is excluded from schedule sharing.
      const calls: Array<{ url: string; body: unknown }> = [];
      const mockFetch = (async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), body: init?.body });
        if (String(url).includes('/media')) {
          return new Response(JSON.stringify({ id: 'media-mp-img' }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({ messages: [{ id: 'wamid-ok' }] }),
          {
            status: 200,
          },
        );
      }) as typeof fetch;

      const bot = new ChatbotService(
        undefined,
        db,
        undefined,
        undefined,
        undefined,
        undefined,
        service,
      );
      const makeMsg = (from: string, id: string) => ({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'waba',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: '12345' },
                  messages: [
                    { id, from, type: 'text', text: { body: 'Schedule' } },
                  ],
                },
              },
            ],
          },
        ],
      });
      const parseBody = (raw: unknown) =>
        JSON.parse(typeof raw === 'string' ? raw : '{}') as {
          to?: string;
          type?: string;
          text?: { body?: string };
        };

      await bot.handle(makeMsg('919000001111', 'msg-mp1'), {
        env,
        fetchImpl: mockFetch,
        now: () => new Date('2026-12-23T05:00:00Z'),
      });
      const mp1Msgs = calls.filter((c) => c.url.includes('/messages'));
      expect(mp1Msgs).toHaveLength(1);
      expect(parseBody(mp1Msgs[0].body).to).toBe('919000001111');
      expect(parseBody(mp1Msgs[0].body).type).toBe('image');

      calls.length = 0;
      await bot.handle(makeMsg('919000002222', 'msg-mp2'), {
        env,
        fetchImpl: mockFetch,
        now: () => new Date('2026-12-23T05:00:00Z'),
      });
      const mp2Msgs = calls.filter((c) => c.url.includes('/messages'));
      expect(mp2Msgs).toHaveLength(1);
      expect(parseBody(mp2Msgs[0].body).to).toBe('919000002222');
      expect(parseBody(mp2Msgs[0].body).type).toBe('image');

      calls.length = 0;
      await bot.handle(makeMsg('919000003333', 'msg-mp3-excluded'), {
        env,
        fetchImpl: mockFetch,
        now: () => new Date('2026-12-23T05:00:00Z'),
      });
      expect(calls.some((c) => c.url.includes('/media'))).toBe(false);
      const mp3Msgs = calls.filter((c) => c.url.includes('/messages'));
      expect(mp3Msgs).toHaveLength(1);
      expect(parseBody(mp3Msgs[0].body).type).toBe('text');
      expect(parseBody(mp3Msgs[0].body).text?.body).toContain('not authorized');

      // ConfigService fallback works when keys live in ConfigService instead of process.env
      const configValues: Record<string, string> = {
        MP_WHATSAPP_NUMBERS: '919000001111,919000002222',
        WHATSAPP_SCHEDULE_TEMPLATE_NAME: 'jv_mp_daily_schedule',
        WHATSAPP_SCHEDULE_TEMPLATE_LANGUAGE: 'en',
      };
      const fakeConfig = {
        get: (key: string) => configValues[key],
      } as unknown as ConfigService;
      const cfgService = new ScheduleService(db, fakeConfig);
      const origEnv = process.env.MP_WHATSAPP_NUMBERS;
      const origSingle = process.env.MP_WHATSAPP_NUMBER;
      delete process.env.MP_WHATSAPP_NUMBERS;
      delete process.env.MP_WHATSAPP_NUMBER;
      try {
        const cfgMeta = await cfgService.getShareMeta({
          mode: 'daily',
          date: '2026-12-23',
          user: paUser,
        });
        expect(cfgMeta.mpConfigured).toBe(true);
        expect(cfgMeta.recipients).toHaveLength(2);
        expect(cfgMeta.approvedMediaTemplate).toBe('jv_mp_daily_schedule');
      } finally {
        if (origEnv !== undefined) process.env.MP_WHATSAPP_NUMBERS = origEnv;
        if (origSingle !== undefined)
          process.env.MP_WHATSAPP_NUMBER = origSingle;
      }
    } finally {
      clearStaffDirectory();
    }
  }, 30000);
});
