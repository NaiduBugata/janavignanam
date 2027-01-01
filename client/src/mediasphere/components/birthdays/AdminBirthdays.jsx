import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Cake, Pencil, RotateCcw, Search, Send, Trash2, Upload, UserPlus, X } from 'lucide-react';
import {
  addBirthday,
  deleteBirthday,
  formatBirthday,
  importBirthdays,
  isBirthdayToday,
  listBirthdays,
  sendBirthdayWish,
  setBirthdayReplies,
  updateBirthday,
} from '../../services/birthdaysApi';
import { apiErrorMessage } from '../../services/visitsApi';
import { formatDateTime } from '../../utils/format';

const EMPTY_FORM = { name: '', phone: '', birthday: '', place: '', designation: '', notes: '', language: 'en' };

function Message({ message }) {
  if (!message.text) return null;
  return <p className={`text-sm ${message.kind === 'error' ? 'text-red-500' : 'text-emerald-500'}`}>{message.text}</p>;
}

function WishCell({ wish, today }) {
  if (!wish) return <span className="text-msmuted">Not wished yet</span>;
  const when = wish.day === today ? 'Today' : wish.day;
  if (wish.status === 'sent') {
    return (
      <span className="text-emerald-600" title={formatDateTime(wish.at)}>
        Sent {when}
        {wish.manual ? ' (manual)' : ''}
      </span>
    );
  }
  return (
    <span className="text-red-500" title={wish.error || ''}>
      Failed {when} ({wish.tries} {wish.tries === 1 ? 'try' : 'tries'})
    </span>
  );
}

export default function AdminBirthdays({ onUnauthorized }) {
  const [info, setInfo] = useState({ contacts: [], today: '', automatic: false, hour: 7, templates: {} });
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState({ kind: '', text: '' });
  const [listMessage, setListMessage] = useState({ kind: '', text: '' });
  const [busyId, setBusyId] = useState('');
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState('all');
  const [whenFilter, setWhenFilter] = useState('all');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editing, setEditing] = useState(null);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef(null);

  const handleError = useCallback(
    (err, fallback) => {
      if (err?.response?.status === 401) {
        onUnauthorized?.();
        return '';
      }
      return apiErrorMessage(err, fallback);
    },
    [onUnauthorized],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setInfo(await listBirthdays({ includeArchived }));
    } catch (err) {
      const text = handleError(err, 'Could not load birthdays');
      if (text) setListMessage({ kind: 'error', text });
    } finally {
      setLoading(false);
    }
  }, [handleError, includeArchived]);

  useEffect(() => {
    load();
  }, [load]);

  const setField = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormMessage({ kind: '', text: '' });
    try {
      const contact = await addBirthday({
        ...form,
        name: form.name.trim(),
        phone: form.phone.trim(),
        place: form.place.trim(),
        designation: form.designation.trim(),
        notes: form.notes.trim(),
      });
      setForm(EMPTY_FORM);
      setFormMessage({ kind: 'success', text: `Added ${contact?.name || form.name}.` });
      await load();
    } catch (err) {
      const text = handleError(err, 'Save failed');
      if (text) setFormMessage({ kind: 'error', text });
    } finally {
      setSaving(false);
    }
  };

  const send = async (contact) => {
    if (!window.confirm(`Send the birthday wish to ${contact.name} on WhatsApp now?`)) return;
    setBusyId(contact.id);
    setListMessage({ kind: '', text: '' });
    try {
      await sendBirthdayWish(contact.id);
      setListMessage({ kind: 'success', text: `Birthday wish sent to ${contact.name}.` });
      await load();
    } catch (err) {
      const text = handleError(err, 'Send failed');
      if (text) setListMessage({ kind: 'error', text });
      await load();
    } finally {
      setBusyId('');
    }
  };

  const toggleReplies = async (contact) => {
    const allow = !contact.allowReplies;
    const question = allow
      ? `Allow ${contact.name} to reply? Their messages will be received and the WhatsApp assistant can answer them.`
      : `Block replies from ${contact.name}? Their messages will be ignored.`;
    if (!window.confirm(question)) return;
    setBusyId(contact.id);
    setListMessage({ kind: '', text: '' });
    try {
      await setBirthdayReplies(contact.id, allow);
      setListMessage({ kind: 'success', text: `${contact.name}: replies ${allow ? 'allowed' : 'blocked'}.` });
      await load();
    } catch (err) {
      const text = handleError(err, 'Could not change replies');
      if (text) setListMessage({ kind: 'error', text });
    } finally {
      setBusyId('');
    }
  };

  const remove = async (contact) => {
    if (!window.confirm(`Permanently remove ${contact.name} from the birthday list?`)) return;
    setBusyId(contact.id);
    setListMessage({ kind: '', text: '' });
    try {
      await deleteBirthday(contact.id);
      setListMessage({ kind: 'success', text: `Removed ${contact.name}.` });
      await load();
    } catch (err) {
      const text = handleError(err, 'Delete failed');
      if (text) setListMessage({ kind: 'error', text });
    } finally {
      setBusyId('');
    }
  };

  const toggleArchive = async (contact) => {
    const nextArchived = !contact.isArchived;
    if (
      nextArchived &&
      !window.confirm(`Archive ${contact.name}? Automated wishes will pause without deleting their record.`)
    ) {
      return;
    }
    setBusyId(contact.id);
    setListMessage({ kind: '', text: '' });
    try {
      await updateBirthday(contact.id, { isArchived: nextArchived });
      setListMessage({
        kind: 'success',
        text: `${contact.name} ${nextArchived ? 'archived' : 'restored'}.`,
      });
      await load();
    } catch (err) {
      const text = handleError(err, 'Update failed');
      if (text) setListMessage({ kind: 'error', text });
    } finally {
      setBusyId('');
    }
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (!editing) return;
    setBusyId(editing.id);
    setListMessage({ kind: '', text: '' });
    try {
      await updateBirthday(editing.id, {
        name: editing.name.trim(),
        phone: editing.phone.trim(),
        birthday: editing.birthdayInput.trim(),
        place: editing.place.trim(),
        designation: editing.designation.trim(),
        notes: editing.notes.trim(),
        language: editing.language,
      });
      setListMessage({ kind: 'success', text: `Updated ${editing.name.trim()}.` });
      setEditing(null);
      await load();
    } catch (err) {
      const text = handleError(err, 'Update failed');
      if (text) setListMessage({ kind: 'error', text });
    } finally {
      setBusyId('');
    }
  };

  const handleImportFile = async (file) => {
    setImporting(true);
    setListMessage({ kind: '', text: '' });
    try {
      const res = await importBirthdays(file);
      setListMessage({
        kind: 'success',
        text: `Imported ${res.imported} contact(s) from ${res.fileName} (${res.duplicates} duplicate(s) skipped, ${res.failed} failed).`,
      });
      await load();
    } catch (err) {
      const text = handleError(err, 'Birthday list import failed');
      if (text) setListMessage({ kind: 'error', text });
    } finally {
      setImporting(false);
    }
  };

  const todays = info.contacts.filter((contact) => !contact.isArchived && isBirthdayToday(contact.birthday, info.today));
  const filteredContacts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return info.contacts.filter((c) => {
      if (langFilter !== 'all' && c.language !== langFilter) return false;
      if (whenFilter === 'today' && !isBirthdayToday(c.birthday, info.today)) return false;
      if (whenFilter === 'with_birthday' && !c.birthday) return false;
      if (q) {
        const hay = [c.name, c.phone, c.place, c.designation, c.notes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [info.contacts, info.today, query, langFilter, whenFilter]);

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-msline bg-surface p-5 shadow-soft space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-msmuted">How birthday wishes work</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-msmuted">
          <li>
            On each contact&apos;s birthday a WhatsApp wish goes out from {info.hour}:00 India time, addressed by name and signed
            Mee Lavu Sri Krishna Devarayulu (Telugu: మీ లావు శ్రీకృష్ణ దేవరాయలు).
          </li>
          <li>
            Automatic sending is{' '}
            <span className={`font-semibold ${info.automatic ? 'text-emerald-600' : 'text-amber-600'}`}>
              {info.automatic ? 'on' : 'off'}
            </span>
            {info.automatic ? '.' : ' (WhatsApp is not configured on the API, or BIRTHDAY_WISHES_ENABLED=false).'}
          </li>
          <li>
            One-way by default: replies are ignored, not stored, and the chatbot does not answer them. Click{' '}
            <span className="font-semibold">Blocked</span> in the Replies column to let a person reply. Admin and super
            admin numbers stay on for visits, birthdays, and every other message until you ask to turn them off.
          </li>
        </ul>
      </section>

      <section className="rounded-2xl border border-msline bg-surface p-5 shadow-soft space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wide text-msmuted">Add or import birthday contacts</h2>
          <div>
            <input
              ref={importInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-msline bg-surface px-3.5 py-2 text-xs font-semibold text-app hover:border-primary/60 disabled:opacity-60"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden />
              {importing ? 'Importing…' : 'Upload Excel / CSV list'}
            </button>
          </div>
        </div>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
          <label className="block text-sm">
            <span className="text-msmuted">Name (used in the wish) *</span>
            <input className="input-field mt-1 w-full" value={form.name} onChange={setField('name')} maxLength={80} required />
          </label>
          <label className="block text-sm">
            <span className="text-msmuted">WhatsApp number *</span>
            <input
              className="input-field mt-1 w-full"
              value={form.phone}
              onChange={setField('phone')}
              maxLength={20}
              inputMode="tel"
              placeholder="10-digit mobile"
              required
            />
          </label>
          <label className="block text-sm">
            <span className="text-msmuted">Birthday *</span>
            <input
              className="input-field mt-1 w-full"
              value={form.birthday}
              onChange={setField('birthday')}
              maxLength={10}
              placeholder="DD-MM-YYYY or DD-MM"
              required
            />
          </label>
          <label className="block text-sm">
            <span className="text-msmuted">Place</span>
            <input className="input-field mt-1 w-full" value={form.place} onChange={setField('place')} maxLength={120} />
          </label>
          <label className="block text-sm">
            <span className="text-msmuted">Designation</span>
            <input className="input-field mt-1 w-full" value={form.designation} onChange={setField('designation')} maxLength={120} />
          </label>
          <label className="block text-sm">
            <span className="text-msmuted">Wish language</span>
            <select className="input-field mt-1 w-full" value={form.language} onChange={setField('language')}>
              <option value="en">English</option>
              <option value="te">Telugu</option>
            </select>
          </label>
          <label className="block text-sm md:col-span-3">
            <span className="text-msmuted">Notes</span>
            <input className="input-field mt-1 w-full" value={form.notes} onChange={setField('notes')} maxLength={500} />
          </label>
          <div className="md:col-span-3 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" aria-hidden />
              {saving ? 'Saving…' : 'Add contact'}
            </button>
            <Message message={formMessage} />
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-msline bg-surface p-5 shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-msmuted">
            Birthday contacts{filteredContacts.length ? ` (${filteredContacts.length})` : ''}
            {todays.length ? ` · ${todays.length} today` : ''}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-msmuted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, phone, place…"
                className="input-field !py-1.5 !pl-8 !text-xs w-48"
              />
            </div>
            <select
              value={whenFilter}
              onChange={(e) => setWhenFilter(e.target.value)}
              className="input-field !py-1.5 !text-xs w-auto"
            >
              <option value="all">All dates</option>
              <option value="today">Today&apos;s birthdays</option>
              <option value="with_birthday">With birthday</option>
            </select>
            <select
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              className="input-field !py-1.5 !text-xs w-auto"
            >
              <option value="all">All languages</option>
              <option value="en">English</option>
              <option value="te">Telugu</option>
            </select>
            <label className="flex items-center gap-1.5 text-xs text-msmuted px-1">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
              />
              Archived
            </label>
            <button type="button" onClick={load} className="rounded-md border border-msline bg-surface px-3 py-1.5 text-xs font-medium">
              Refresh
            </button>
          </div>
        </div>
        <Message message={listMessage} />
        {loading && info.contacts.length === 0 ? (
          <p className="text-sm text-msmuted">Loading…</p>
        ) : filteredContacts.length === 0 ? (
          <p className="text-sm text-msmuted">No matching contacts.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-msmuted border-b border-msline">
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Birthday</th>
                  <th className="py-2 pr-3">WhatsApp</th>
                  <th className="py-2 pr-3">Place / designation</th>
                  <th className="py-2 pr-3">Language</th>
                  <th className="py-2 pr-3">Last wish</th>
                  <th className="py-2 pr-3">Replies</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredContacts.map((contact) => {
                  const today = isBirthdayToday(contact.birthday, info.today);
                  return (
                    <tr key={contact.id} className={`border-b border-msline/60 align-top ${today ? 'bg-primary/5' : ''}`}>
                      <td className="py-2.5 pr-3 font-medium text-app">
                        {contact.name}
                        {contact.notes ? <span className="block text-xs font-normal text-msmuted">{contact.notes}</span> : null}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {formatBirthday(contact.birthday, contact.birthYear)}
                        {today ? (
                          <span className="ml-2 inline-flex items-center gap-1 rounded-md bg-primary/15 px-1.5 py-0.5 text-xs font-semibold text-primary">
                            <Cake className="h-3 w-3" aria-hidden /> Today
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">+{contact.phone}</td>
                      <td className="py-2.5 pr-3 text-msmuted">
                        {[contact.place, contact.designation].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="py-2.5 pr-3">{contact.language === 'te' ? 'Telugu' : 'English'}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <WishCell wish={contact.lastWish} today={info.today} />
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {contact.role === 'admin' || contact.role === 'superadmin' || contact.role === 'mp' ? (
                          <span
                            className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800"
                            title="Replies stay on for this number until you ask to turn them off"
                          >
                            Always on
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => toggleReplies(contact)}
                            disabled={busyId === contact.id}
                            title={contact.allowReplies ? 'Click to block replies' : 'Click to allow replies'}
                            className={`rounded-md px-2 py-0.5 text-xs font-semibold disabled:opacity-60 ${
                              contact.allowReplies ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {contact.allowReplies ? 'Allowed' : 'Blocked'}
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setEditing({
                                id: contact.id,
                                name: contact.name || '',
                                phone: contact.phone || '',
                                birthdayInput: contact.birthday
                                  ? `${contact.birthday.split('-').reverse().join('-')}${contact.birthYear ? `-${contact.birthYear}` : ''}`
                                  : '',
                                place: contact.place || '',
                                designation: contact.designation || '',
                                notes: contact.notes || '',
                                language: contact.language || 'en',
                              })
                            }
                            disabled={busyId === contact.id}
                            className="inline-flex items-center gap-1 text-msmuted hover:text-app font-medium disabled:opacity-60"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => send(contact)}
                            disabled={busyId === contact.id || contact.isArchived}
                            className="inline-flex items-center gap-1 text-primary font-medium hover:underline disabled:opacity-60"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden />
                            {busyId === contact.id ? 'Working…' : 'Send now'}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleArchive(contact)}
                            disabled={busyId === contact.id}
                            className="inline-flex items-center gap-1 text-msmuted hover:text-app font-medium disabled:opacity-60"
                          >
                            {contact.isArchived ? (
                              <>
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restore
                              </>
                            ) : (
                              <>
                                <Archive className="h-3.5 w-3.5" aria-hidden /> Archive
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => remove(contact)}
                            disabled={busyId === contact.id}
                            className="inline-flex items-center gap-1 text-red-500 font-medium hover:underline disabled:opacity-60"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form onSubmit={saveEdit} className="w-full max-w-lg rounded-2xl border border-msline bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-msline pb-2">
              <h3 className="text-base font-semibold text-app">Edit Birthday Contact</h3>
              <button type="button" onClick={() => setEditing(null)} className="text-msmuted hover:text-app">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs">
                <span className="text-msmuted">Name *</span>
                <input
                  className="input-field mt-1 w-full"
                  value={editing.name}
                  onChange={(e) => setEditing((c) => ({ ...c, name: e.target.value }))}
                  required
                />
              </label>
              <label className="text-xs">
                <span className="text-msmuted">WhatsApp number *</span>
                <input
                  className="input-field mt-1 w-full"
                  value={editing.phone}
                  onChange={(e) => setEditing((c) => ({ ...c, phone: e.target.value }))}
                  required
                />
              </label>
              <label className="text-xs">
                <span className="text-msmuted">Birthday (DD-MM-YYYY or DD-MM)</span>
                <input
                  className="input-field mt-1 w-full"
                  value={editing.birthdayInput}
                  onChange={(e) => setEditing((c) => ({ ...c, birthdayInput: e.target.value }))}
                />
              </label>
              <label className="text-xs">
                <span className="text-msmuted">Language</span>
                <select
                  className="input-field mt-1 w-full"
                  value={editing.language}
                  onChange={(e) => setEditing((c) => ({ ...c, language: e.target.value }))}
                >
                  <option value="en">English</option>
                  <option value="te">Telugu</option>
                </select>
              </label>
              <label className="text-xs">
                <span className="text-msmuted">Place</span>
                <input
                  className="input-field mt-1 w-full"
                  value={editing.place}
                  onChange={(e) => setEditing((c) => ({ ...c, place: e.target.value }))}
                />
              </label>
              <label className="text-xs">
                <span className="text-msmuted">Designation</span>
                <input
                  className="input-field mt-1 w-full"
                  value={editing.designation}
                  onChange={(e) => setEditing((c) => ({ ...c, designation: e.target.value }))}
                />
              </label>
              <label className="text-xs sm:col-span-2">
                <span className="text-msmuted">Notes</span>
                <input
                  className="input-field mt-1 w-full"
                  value={editing.notes}
                  onChange={(e) => setEditing((c) => ({ ...c, notes: e.target.value }))}
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-msline px-4 py-2 text-xs">
                Cancel
              </button>
              <button type="submit" disabled={busyId === editing.id} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white">
                {busyId === editing.id ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
