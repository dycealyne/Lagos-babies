// Vercel-only browser adapter.
// The full multi-user backend and realtime services continue to run on AppDeploy.
// This adapter makes the frontend build and run as a self-contained browser demo.
type User = { userId: string; name?: string; email?: string };
type Player = {
  id: string; username: string; gender: string; location: string;
  avatarUrl: string; points: number; createdAt: number;
  lastClaimDate?: string; profileComplete?: boolean;
};
type Message = {
  id: string; userId: string; username: string; avatarUrl: string;
  text: string; createdAt: number;
};
const USER_KEY = 'lagos-babies-vercel-user';
const PLAYERS_KEY = 'lagos-babies-vercel-players';
const CHAT_KEY = 'lagos-babies-vercel-chat';
const read = <T,>(key: string, fallback: T): T => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; }
  catch { return fallback; }
};
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const uid = () => (globalThis.crypto?.randomUUID?.() || ('lb-' + Date.now() + '-' + Math.random().toString(36).slice(2)));
const currentUser = (): User | null => read<User | null>(USER_KEY, null);
const players = (): Player[] => read<Player[]>(PLAYERS_KEY, []);
const savePlayers = (value: Player[]) => write(PLAYERS_KEY, value);
const chat = (): Message[] => read<Message[]>(CHAT_KEY, []);
const saveChat = (value: Message[]) => write(CHAT_KEY, value.slice(-100));
const day = () => new Date().toISOString().slice(0, 10);
const requireUser = () => {
  const user = currentUser();
  if (!user) throw new Error('Please sign in to continue.');
  return user;
};
export const auth = {
  async getUser() { return currentUser(); },
  async signInWithRedirect() {
    const email = window.prompt('Enter an email address for this local Vercel demo:');
    if (!email?.trim()) return;
    const normalized = email.trim().toLowerCase();
    const user: User = { userId: 'demo:' + normalized, email: normalized, name: normalized.split('@')[0] };
    write(USER_KEY, user);
    window.location.reload();
  },
  async signOut() { localStorage.removeItem(USER_KEY); },
};
export const api = {
  async get(path: string) {
    requireUser();
    if (path === '/api/players') return { data: { players: players() } };
    if (path === '/api/chat') return { data: { messages: chat() } };
    throw new Error('Unsupported demo endpoint: ' + path);
  },
  async post(path: string, body: any = {}) {
    const user = requireUser();
    const allPlayers = players();
    if (path === '/api/session') {
      let player = allPlayers.find(item => item.id === user.userId);
      if (!player) {
        player = {
          id: user.userId, username: (user.name || user.email?.split('@')[0] || 'New Player').slice(0,24),
          gender: '', location: '', avatarUrl: '', points: 100, createdAt: Date.now(),
          profileComplete: false,
        };
        savePlayers([...allPlayers, player]);
      }
      return { data: { player } };
    }
    if (path === '/api/daily-claim') {
      const player = allPlayers.find(item => item.id === user.userId);
      if (!player) throw new Error('Player profile not found.');
      if (player.lastClaimDate === day()) return { data: { claimed: false, player } };
      const updated = { ...player, points: player.points + 10, lastClaimDate: day() };
      savePlayers(allPlayers.map(item => item.id === user.userId ? updated : item));
      return { data: { claimed: true, player: updated } };
    }
    if (path === '/api/chat') {
      const player = allPlayers.find(item => item.id === user.userId);
      const messageText = String(body.text || '').trim();
      if (!player) throw new Error('Player profile not found.');
      if (!messageText || messageText.length > 500) throw new Error('Enter a message of 1–500 characters.');
      const message: Message = {
        id: uid(), userId: user.userId, username: player.username,
        avatarUrl: player.avatarUrl, text: messageText, createdAt: Date.now(),
      };
      saveChat([...chat(), message]);
      return { data: { message } };
    }
    if (path === '/api/subscriptions' || path === '/api/subscriptions/remove') {
      return { data: { ok: true } };
    }
    throw new Error('Unsupported demo endpoint: ' + path);
  },
  async put(path: string, body: any = {}) {
    const user = requireUser();
    if (path !== '/api/profile') throw new Error('Unsupported demo endpoint: ' + path);
    const allPlayers = players();
    const player = allPlayers.find(item => item.id === user.userId);
    if (!player) throw new Error('Player profile not found.');
    if (!String(body.username || '').trim() || !String(body.gender || '').trim() || !String(body.location || '').trim()) {
      throw new Error('Username, gender and location are required.');
    }
    const updated: Player = {
      ...player, username: String(body.username).trim().slice(0,24),
      gender: String(body.gender).slice(0,32), location: String(body.location).trim().slice(0,80),
      avatarUrl: body.avatarData ? 'data:image/jpeg;base64,' + body.avatarData : player.avatarUrl,
      profileComplete: true,
    };
    savePlayers(allPlayers.map(item => item.id === user.userId ? updated : item));
    return { data: { player: updated } };
  },
};
export const ws = {
  connect() {
    const handlers: Array<(message: any) => void> = [];
    return {
      connectionId: uid(),
      ready: Promise.resolve(),
      onMessage(callback: (message: any) => void) { handlers.push(callback); },
      disconnect() { handlers.length = 0; },
    };
  },
};
