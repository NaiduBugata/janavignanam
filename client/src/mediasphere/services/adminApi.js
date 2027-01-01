import api from './api';
import { readAuthSession } from '../../lib/authSession';

const ADMIN_TOKEN_KEY = 'mediasphere.admin.token';

export function getAdminToken() {
  try {
    const unified = readAuthSession()?.token;
    if (unified) return unified;
    return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAdminToken(token) {
  try {
    if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
    else localStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export function clearAdminToken() {
  setAdminToken('');
}

function adminHeaders() {
  const token = getAdminToken();
  return token
    ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    : { 'Content-Type': 'application/json' };
}

export async function adminLogin(username, password) {
  // Longer timeout: Render Free cold-start often exceeds the default 30s.
  const { data } = await api.post(
    '/admin/auth/login',
    { username, password },
    { timeout: 90000 },
  );
  if (data?.token) setAdminToken(data.token);
  return data;
}

export async function adminLogout() {
  try {
    await api.post('/admin/auth/logout', {}, { headers: adminHeaders() });
  } catch {
    /* ignore */
  }
  clearAdminToken();
}

export async function adminMe() {
  const { data } = await api.get('/admin/auth/me', { headers: adminHeaders() });
  return data;
}

export async function getAdminFetchStatus() {
  const { data } = await api.get('/admin/fetch/status', {
    headers: adminHeaders(),
    params: { _t: Date.now() },
  });
  return data;
}

export async function triggerAdminFetch() {
  const { data, status } = await api.post(
    '/admin/fetch/trigger',
    {},
    { headers: adminHeaders(), validateStatus: () => true }
  );
  return { data, status };
}

export async function retryAdminFetch(runId) {
  const { data, status } = await api.post(
    `/admin/fetch/retry/${encodeURIComponent(runId)}`,
    {},
    { headers: adminHeaders(), validateStatus: () => true }
  );
  return { data, status };
}

export async function getAdminFetchHistory(params = {}) {
  const { data } = await api.get('/admin/fetch/history', {
    headers: adminHeaders(),
    params: { ...params, _t: Date.now() },
  });
  return data;
}

export async function getAdminFetchDetail(runId) {
  const { data } = await api.get(`/admin/fetch/${encodeURIComponent(runId)}`, {
    headers: adminHeaders(),
  });
  return data;
}

export async function getUploadKinds() {
  const { data } = await api.get('/admin/upload/kinds', { headers: adminHeaders() });
  return data;
}

export async function downloadUploadTemplate(kind) {
  const { data } = await api.get(`/admin/upload/template/${encodeURIComponent(kind)}`, {
    headers: adminHeaders(),
    responseType: 'blob',
  });
  return data;
}

export async function uploadAdminFile(kind, file) {
  const token = getAdminToken();
  const body = new FormData();
  body.append('kind', kind);
  body.append('file', file);
  const response = await api.post('/admin/upload', body, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    transformRequest: [(data, headers) => {
      delete headers['Content-Type'];
      return data;
    }],
    validateStatus: () => true,
  });
  return { status: response.status, data: response.data };
}

export async function getMpAccess() {
  const { data } = await api.get('/admin/desk/mp', { headers: adminHeaders() });
  return data;
}

export async function grantMpAccess(phone) {
  const { data } = await api.put('/admin/desk/mp', { phone }, { headers: adminHeaders() });
  return data;
}

export async function revokeMpAccess(id) {
  const { data } = await api.delete(`/admin/desk/mp/${encodeURIComponent(id)}`, { headers: adminHeaders() });
  return data;
}

export async function getDemoData() {
  const { data } = await api.get('/admin/desk/demo', { headers: adminHeaders() });
  return data;
}

export async function setDemoData(enabled) {
  const { data } = await api.put('/admin/desk/demo', { enabled }, { headers: adminHeaders() });
  return data;
}

export async function getAdminHealth() {
  const { data } = await api.get('/admin/health', {
    headers: adminHeaders(),
    params: { _t: Date.now() },
  });
  return data;
}
