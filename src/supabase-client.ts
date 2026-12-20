import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

if (!supabaseUrl || !supabaseKey) {
  console.warn('Supabase environment variables are missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in Vercel.');
}

export const supabase = createClient(
  supabaseUrl || 'https://example.supabase.co',
  supabaseKey || 'missing-publishable-key'
);

const mapPlayer = (p: any) => ({
  id: p.id,
  username: p.username || 'New Player',
  gender: p.gender || '',
  location: p.location || '',
  avatarUrl: p.avatar_url || '',
  points: Number(p.points || 0),
  createdAt: new Date(p.created_at || Date.now()).getTime(),
  lastClaimDate: p.last_claim_date || undefined,
  profileComplete: Boolean(p.profile_complete),
  role: p.role || 'player',
  isSuspended: Boolean(p.is_suspended),
});

const mapMessage = (m: any) => ({
  id: m.id,
  userId: m.user_id,
  username: m.players?.username || 'Player',
  avatarUrl: m.players?.avatar_url || '',
  text: m.text,
  createdAt: new Date(m.created_at).getTime(),
});

export const auth = {
  async getUser() {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    const u = data.user;
    return u ? { userId: u.id, email: u.email, name: u.user_metadata?.name || u.email?.split('@')[0] } : null;
  },
  async signUpWithPassword(email: string, password: string) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) throw new Error('Enter your email address.');
    const { data, error } = await supabase.auth.signUp({ email: cleanEmail, password });
    if (error) throw error;
    return data;
  },
  async verifySignupCode(email: string, token: string) {
    const cleanEmail = email.trim().toLowerCase();
    const { error } = await supabase.auth.verifyOtp({ email: cleanEmail, token, type: 'signup' });
    if (error) throw error;
  },
  async resendSignupCode(email: string) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) throw new Error('Enter your email address first.');
    const { error } = await supabase.auth.resend({ type: 'signup', email: cleanEmail });
    if (error) throw error;
  },
  async signInWithPassword(email: string, password: string) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) throw new Error('Enter your email address.');
    const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) throw error;
  },
  async sendPasswordReset(email: string) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) throw new Error('Enter your email address first.');
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: window.location.origin,
    });
    if (error) throw error;
  },
  async updatePassword(password: string) {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
  },
  async signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  },
};

export const api = {
  async get(path: string) {
    if (path === '/api/players') {
      const { data, error } = await supabase.from('players').select('*').order('points', { ascending: false });
      if (error) throw error;
      return { data: { players: (data || []).map(mapPlayer) } };
    }
    if (path === '/api/activity') {
      const { data, error } = await supabase.rpc('weekly_player_activity');
      if (error) throw error;
      return { data: { activity: data || [] } };
    }
    if (path === '/api/chat') {
      const { data, error } = await supabase.from('chat_messages')
        .select('id,user_id,text,created_at,players(username,avatar_url)')
        .order('created_at', { ascending: true }).limit(100);
      if (error) throw error;
      return { data: { messages: (data || []).map(mapMessage) } };
    }
    throw new Error('Unsupported endpoint: ' + path);
  },
  async post(path: string, body: any = {}) {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) throw new Error('Please sign in to continue.');
    const uid = authData.user.id;
    if (path === '/api/session') {
      const { error: visitError } = await supabase.rpc('record_player_visit');
      if (visitError) throw visitError;
      const { data, error } = await supabase.from('players').select('*').eq('id', uid).single();
      if (error) throw error;
      return { data: { player: mapPlayer(data) } };
    }
    if (path === '/api/daily-claim') {
      const { data: before, error: beforeError } = await supabase.from('players').select('last_claim_date').eq('id', uid).single();
      if (beforeError) throw beforeError;
      const today = new Date().toISOString().slice(0, 10);
      const alreadyClaimed = before.last_claim_date === today;
      const { data, error } = await supabase.rpc('claim_daily_points');
      if (error) throw error;
      return { data: { claimed: !alreadyClaimed, player: mapPlayer(data) } };
    }
    if (path === '/api/chat') {
      const text = String(body.text || '').trim();
      const { data, error } = await supabase.from('chat_messages').insert({ user_id: uid, text }).select('id,user_id,text,created_at,players(username,avatar_url)').single();
      if (error) throw error;
      return { data: { message: mapMessage(data) } };
    }
    if (path === '/api/subscriptions' || path === '/api/subscriptions/remove') return { data: { ok: true } };
    throw new Error('Unsupported endpoint: ' + path);
  },
  async put(path: string, body: any = {}) {
    if (path !== '/api/profile') throw new Error('Unsupported endpoint: ' + path);
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) throw new Error('Please sign in to continue.');
    const uid = authData.user.id;
    let avatarUrl: string | undefined;
    if (body.avatarData) {
      const bytes = Uint8Array.from(atob(body.avatarData), c => c.charCodeAt(0));
      const filePath = uid + '/' + Date.now() + '.jpg';
      const { error: uploadError } = await supabase.storage.from('avatars').upload(filePath, bytes, { contentType: 'image/jpeg', upsert: true });
      if (uploadError) throw uploadError;
      const { data: signed, error: signedError } = await supabase.storage.from('avatars').createSignedUrl(filePath, 60 * 60 * 24 * 365);
      if (signedError) throw signedError;
      avatarUrl = signed.signedUrl;
    }
    const updates: any = {
      username: String(body.username).trim().slice(0, 24),
      gender: String(body.gender),
      location: String(body.location).trim().slice(0, 80),
      profile_complete: true,
    };
    if (avatarUrl) updates.avatar_url = avatarUrl;
    const { data, error } = await supabase.from('players').update(updates).eq('id', uid).select('*').single();
    if (error) throw error;
    return { data: { player: mapPlayer(data) } };
  },
};

export const ws = {
  connect() {
    const channel = supabase.channel('lagos-babies-community-chat');
    const handlers: Array<(message: any) => void> = [];
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, async payload => {
      const { data } = await supabase.from('chat_messages')
        .select('id,user_id,text,created_at,players(username,avatar_url)')
        .eq('id', payload.new.id).single();
      if (data) handlers.forEach(fn => fn({
        type: 'entity.update',
        payload: { entity_type: 'chat', entity_id: 'lobby', data: mapMessage(data) },
      }));
    });
    return {
      connectionId: 'supabase-realtime',
      ready: new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('Realtime connection timed out')), 10000);
        channel.subscribe(status => {
          if (status === 'SUBSCRIBED') { window.clearTimeout(timeout); resolve(); }
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { window.clearTimeout(timeout); reject(new Error(status)); }
        });
      }),
      onMessage(callback: (message: any) => void) { handlers.push(callback); },
      disconnect() { supabase.removeChannel(channel); handlers.length = 0; },
    };
  },
};
