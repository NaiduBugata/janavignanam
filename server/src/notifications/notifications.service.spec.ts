import { NotificationsService } from './notifications.service';
import { ConfigService } from '@nestjs/config';

describe('NotificationsService snapshot', () => {
  it('returns disabled/failed shapes when channels off / unconfigured', async () => {
    const config = {
      get: (key: string) => {
        const map: Record<string, unknown> = {
          'email.enabled': 'false',
          'email.provider': 'auto',
          'email.recipients': '',
          'email.resendApiKey': '',
          'email.smtpUsername': '',
          'email.smtpPassword': '',
          'whatsapp.enabled': 'true',
          'whatsapp.accessToken': '',
          'whatsapp.phoneNumberId': '',
          'whatsapp.recipients': '',
        };
        return map[key];
      },
    } as ConfigService;

    const articles = {
      countWhatsappPending: () => Promise.resolve(0),
    };
    const statusStore = {
      getAll: () => Promise.resolve({ email: null, whatsapp: null }),
    };
    const dailyReports = { latest: () => Promise.resolve(null) };

    const svc = new NotificationsService(
      config,
      articles as never,
      statusStore as never,
      dailyReports as never,
    );
    const snap = await svc.buildStatusSnapshot();
    expect(snap.email.enabled).toBe(false);
    expect(snap.email.status).toBe('disabled');
    expect(snap.whatsapp.enabled).toBe(true);
    expect(snap.whatsapp.configured).toBe(false);
    expect(snap.whatsapp.status).toBe('failed');
    expect(snap.whatsapp.last_error).toBe(
      'missing_token_phone_id_or_recipients',
    );
  });

  it('reports configured state instead of unknown when enabled and configured with no send history yet', async () => {
    const config = {
      get: (key: string) => {
        const map: Record<string, unknown> = {
          'email.enabled': 'true',
          'email.provider': 'resend',
          'email.recipients': 'mp@example.com',
          'email.resendApiKey': 're_test_123',
          'whatsapp.enabled': 'true',
          'whatsapp.accessToken': 'wa_tok',
          'whatsapp.phoneNumberId': '123456',
          'whatsapp.recipients': '919999999999',
        };
        return map[key];
      },
    } as ConfigService;

    const svc = new NotificationsService(
      config,
      { countWhatsappPending: () => Promise.resolve(0) } as never,
      {
        getAll: () => Promise.resolve({ email: null, whatsapp: null }),
      } as never,
      { latest: () => Promise.resolve(null) } as never,
    );
    const snap = await svc.buildStatusSnapshot();
    expect(snap.email.state).toBe('configured');
    expect(snap.email.status).toBe('configured');
    expect(snap.whatsapp.state).toBe('configured');
    expect(snap.whatsapp.status).toBe('configured');
  });
});
