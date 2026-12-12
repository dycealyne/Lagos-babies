import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Camera, ExternalLink, ImagePlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { supabase } from './supabase-client';

type EventLink = { label: string; url: string };
type EventRecord = {
  id: string;
  title: string;
  description: string;
  venue: string;
  starts_at: string | null;
  status: 'draft' | 'published' | 'cancelled';
  cover_image_url: string;
  image_urls: string[];
  links: EventLink[];
};

const emptyForm = {
  title: '',
  description: '',
  venue: '',
  startsAt: '',
  linksText: '',
  status: 'draft' as 'draft' | 'published',
};

function formatDate(value: string | null) {
  if (!value) return 'Date to be announced';
  return new Date(value).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export default function EventsPage({ role }: { role: string }) {
  const isAdmin = role === 'admin' || role === 'owner';
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [cover, setCover] = useState<File | null>(null);
  const [gallery, setGallery] = useState<File[]>([]);
  const [notice, setNotice] = useState('');
  const coverRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  async function loadEvents() {
    setLoading(true);
    const { data, error } = await supabase
      .from('events')
      .select('id,title,description,venue,starts_at,status,cover_image_url,image_urls,links')
      .order('starts_at', { ascending: true, nullsFirst: false });
    if (error) setNotice(error.message);
    else setEvents((data || []) as EventRecord[]);
    setLoading(false);
  }

  useEffect(() => { void loadEvents(); }, []);

  function startEdit(event: EventRecord) {
    setEditingId(event.id);
    setForm({
      title: event.title,
      description: event.description || '',
      venue: event.venue || '',
      startsAt: event.starts_at ? new Date(event.starts_at).toISOString().slice(0, 16) : '',
      linksText: (event.links || []).map(link => `${link.label} | ${link.url}`).join('\n'),
      status: event.status === 'published' ? 'published' : 'draft',
    });
    setCover(null);
    setGallery([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(emptyForm);
    setCover(null);
    setGallery([]);
  }

  async function uploadImage(file: File) {
    if (!file.type.startsWith('image/')) throw new Error('Please choose image files only.');
    if (file.size > 5 * 1024 * 1024) throw new Error('Each event image must be 5 MB or smaller.');
    const extension = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `${crypto.randomUUID()}.${extension}`;
    const { error } = await supabase.storage.from('event-media').upload(path, file, {
      contentType: file.type,
      upsert: false,
    });
    if (error) throw error;
    return supabase.storage.from('event-media').getPublicUrl(path).data.publicUrl;
  }

  async function saveEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    if (!form.title.trim()) {
      setNotice('Please enter an event title.');
      return;
    }
    setSaving(true);
    setNotice('');
    try {
      const links: EventLink[] = form.linksText
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => {
          const separator = line.indexOf('|');
          if (separator < 1) throw new Error('Enter each link as: Label | https://example.com');
          const label = line.slice(0, separator).trim();
          const url = line.slice(separator + 1).trim();
          const parsed = new URL(url);
          if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Event links must start with https:// or http://');
          return { label, url };
        });

      let coverUrl = '';
      if (editingId) coverUrl = events.find(event => event.id === editingId)?.cover_image_url || '';
      if (cover) coverUrl = await uploadImage(cover);
      const uploadedGallery = gallery.length ? await Promise.all(gallery.map(uploadImage)) : [];
      const existingGallery = editingId
        ? events.find(event => event.id === editingId)?.image_urls || []
        : [];

      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        venue: form.venue.trim(),
        starts_at: form.startsAt ? new Date(form.startsAt).toISOString() : null,
        status: form.status,
        cover_image_url: coverUrl,
        image_urls: [...existingGallery, ...uploadedGallery],
        links,
      };

      const result = editingId
        ? await supabase.from('events').update(payload).eq('id', editingId)
        : await supabase.from('events').insert({ ...payload, created_by: (await supabase.auth.getUser()).data.user?.id });
      if (result.error) throw result.error;
      setNotice(editingId ? 'Event updated successfully.' : 'Event created successfully.');
      cancelEdit();
      await loadEvents();
    } catch (error: any) {
      setNotice(error?.message || 'Could not save this event.');
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(event: EventRecord) {
    const status = event.status === 'published' ? 'draft' : 'published';
    const { error } = await supabase.from('events').update({ status }).eq('id', event.id);
    if (error) setNotice(error.message);
    else {
      setNotice(status === 'published' ? 'Event published.' : 'Event moved back to drafts.');
      await loadEvents();
    }
  }

  async function deleteEvent(event: EventRecord) {
    if (!window.confirm(`Delete "${event.title}"? This cannot be undone.`)) return;
    const { error } = await supabase.from('events').delete().eq('id', event.id);
    if (error) setNotice(error.message);
    else {
      setNotice('Event deleted.');
      await loadEvents();
    }
  }

  const visibleEvents = isAdmin ? events : events.filter(event => event.status === 'published');

  return (
    <section className="events-page">
      <div className="directory-heading">
        <div>
          <span className="section-kicker">WHAT'S HAPPENING IN THE CITY</span>
          <h1>Community <em>events</em></h1>
          <p>Discover meetups, races, celebrations and special Lagos Babies moments.</p>
        </div>
        <div className="directory-count"><CalendarDays size={18}/><b>{visibleEvents.length}</b><span>EVENTS</span></div>
      </div>

      {isAdmin && (
        <form className="event-editor" onSubmit={saveEvent}>
          <div className="event-editor-heading">
            <div><span className="section-kicker">ADMIN EVENT TOOLS</span><h2>{editingId ? 'Edit event' : 'Create an event'}</h2></div>
            {editingId && <button type="button" className="event-icon-button" onClick={cancelEdit}><X size={17}/> Cancel edit</button>}
          </div>
          <label>EVENT TITLE<input required maxLength={100} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Lagos Life Car Race"/></label>
          <label>DESCRIPTION<textarea rows={4} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="Tell players what the event is about..."/></label>
          <div className="event-form-grid">
            <label>VENUE / LOCATION<input value={form.venue} onChange={e => setForm({ ...form, venue: e.target.value })} placeholder="e.g. Lagos Life Arena"/></label>
            <label>DATE & TIME<input type="datetime-local" value={form.startsAt} onChange={e => setForm({ ...form, startsAt: e.target.value })}/></label>
          </div>
          <label>EVENT LINKS <span className="event-help">One per line, using: Button label | https://your-link.com</span><textarea rows={3} value={form.linksText} onChange={e => setForm({ ...form, linksText: e.target.value })} placeholder={'Register | https://example.com\nJoin WhatsApp | https://chat.whatsapp.com/...'}/></label>
          <div className="event-upload-row">
            <button type="button" className="event-upload-button" onClick={() => coverRef.current?.click()}><Camera size={16}/>{cover ? cover.name : 'Choose cover poster'}</button>
            <input ref={coverRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={e => setCover(e.target.files?.[0] || null)}/>
            <button type="button" className="event-upload-button" onClick={() => galleryRef.current?.click()}><ImagePlus size={16}/>{gallery.length ? `${gallery.length} gallery image(s) selected` : 'Add gallery images'}</button>
            <input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={e => setGallery(Array.from(e.target.files || []))}/>
          </div>
          <label>VISIBILITY<select value={form.status} onChange={e => setForm({ ...form, status: e.target.value as 'draft' | 'published' })}><option value="draft">Save as draft</option><option value="published">Publish for players</option></select></label>
          <button className="primary-btn event-save-button" disabled={saving}>{saving ? 'Saving event...' : editingId ? 'Save changes' : 'Create event'} <Plus size={16}/></button>
        </form>
      )}

      {loading ? <div className="empty-state">Loading events...</div> : visibleEvents.length === 0 ? (
        <div className="event-empty"><CalendarDays size={30}/><b>No events yet</b><span>{isAdmin ? 'Create the first event using the form above.' : 'Published events will appear here. Check back soon!'}</span></div>
      ) : (
        <div className="event-grid">
          {visibleEvents.map(event => (
            <article className="event-card" key={event.id}>
              {event.cover_image_url ? <img className="event-cover" src={event.cover_image_url} alt={event.title}/> : <div className="event-cover-placeholder"><CalendarDays size={34}/><span>LAGOS BABIES EVENT</span></div>}
              <div className="event-card-body">
                <div className="event-meta"><span>{formatDate(event.starts_at)}</span><span className={event.status === 'published' ? 'event-published' : 'event-draft'}>{event.status.toUpperCase()}</span></div>
                <h2>{event.title}</h2>
                {event.venue && <p className="event-venue">{event.venue}</p>}
                {event.description && <p className="event-description">{event.description}</p>}
                {!!event.image_urls?.length && <div className="event-gallery">{event.image_urls.map((url, index) => <a key={url + index} href={url} target="_blank" rel="noreferrer"><img src={url} alt={`${event.title} gallery ${index + 1}`}/></a>)}</div>}
                {!!event.links?.length && <div className="event-links">{event.links.map((link, index) => <a key={link.url + index} href={link.url} target="_blank" rel="noreferrer">{link.label || 'Open link'} <ExternalLink size={14}/></a>)}</div>}
                {isAdmin && <div className="event-admin-actions"><button onClick={() => startEdit(event)}><Pencil size={14}/> Edit</button><button onClick={() => changeStatus(event)}>{event.status === 'published' ? 'Unpublish' : 'Publish'}</button><button className="event-delete" onClick={() => deleteEvent(event)}><Trash2 size={14}/> Delete</button></div>}
              </div>
            </article>
          ))}
        </div>
      )}
      {notice && <div className="event-notice" role="status">{notice}<button onClick={() => setNotice('')}><X size={14}/></button></div>}
    </section>
  );
}
