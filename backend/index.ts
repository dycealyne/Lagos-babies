import {
  router,
  json,
  error,
  requireAuth,
  db,
  storage,
  increment,
} from '@appdeploy/sdk';
import {
  notifySubscribers,
  realtimeSubscriptionRoutes,
} from './realtime-subscribers';

type Player = {
  id: string;
  username: string;
  gender: string;
  location: string;
  avatarPath: string;
  points: number;
  createdAt: number;
  lastClaimDate?: string;
  profileComplete?: boolean;
};
type ChatMessage = {
  id: string;
  userId: string;
  username: string;
  avatarUrl: string;
  text: string;
  createdAt: number;
};
const today = () => new Date().toISOString().slice(0, 10);

async function currentPlayer(userId: string): Promise<Player | null> {
  const [record] = await db.get<Player>('players', [userId], {
    consistent: true,
  });
  return record;
}
async function publicPlayer(record: Player): Promise<Player> {
  let avatarUrl = '';
  if (record.avatarPath) {
    const [file] = await storage.url([record.avatarPath]);
    avatarUrl = file?.url || '';
  }
  return { ...record, avatarUrl } as Player & { avatarUrl: string };
}
async function publicMessage(record: ChatMessage): Promise<ChatMessage> {
  return record;
}

export const handler = router({
  ...realtimeSubscriptionRoutes,
  'POST /api/session': [
    requireAuth(),
    async ({ user }) => {
      const userId = user!.userId;
      let player = await currentPlayer(userId);
      if (!player) {
        const seed: Player = {
          id: userId,
          username: (
            user!.name ||
            user!.email?.split('@')[0] ||
            'New Player'
          ).slice(0, 24),
          gender: 'Prefer not to say',
          location: '',
          avatarPath: '',
          points: 100,
          createdAt: Date.now(),
          profileComplete: false,
        };
        const [created] = await db.tx.add('players', [seed]);
        player = created ? seed : await currentPlayer(userId);
      } else if (player.profileComplete === undefined) {
        await db.tx.update('players', [{ id: userId, record: { profileComplete: true } }], { patch: true });
        player = { ...player, profileComplete: true };
      }
      if (!player)
        return error('Could not create player profile. Please retry.', 500);
      return json({ player: await publicPlayer(player) });
    },
  ],
  'GET /api/players': [
    async () => {
      const page = await db.list<Player>('players', { limit: 200 });
      const players = await Promise.all(page.items.map(p => publicPlayer(p)));
      return json({ players });
    },
  ],
  'PUT /api/profile': [
    requireAuth(),
    async ({ user, body }) => {
      const data = body as {
        username?: string;
        gender?: string;
        location?: string;
        avatarData?: string;
      };
      const player = await currentPlayer(user!.userId);
      if (!player) return error('Player profile not found.', 404);
      if (!data.username?.trim()) return error('Username is required.', 400);
      if (!data.gender?.trim()) return error('Gender is required.', 400);
      if (!data.location?.trim()) return error('Location is required.', 400);
      const patch: Record<string, unknown> = {
        username: data.username.trim().slice(0, 24),
        gender: (data.gender || 'Prefer not to say').slice(0, 32),
        location: (data.location || '').trim().slice(0, 80),
        profileComplete: true,
      };
      if (data.avatarData) {
        if (data.avatarData.length > 4_200_000)
          return error('Image is too large.', 413);
        const path = 'avatars/' + user!.userId + '.image';
        const ok = await storage.write([
          { path, content: data.avatarData, contentType: 'image/jpeg' },
        ]);
        if (!ok[0]) return error('Could not save profile image.', 500);
        patch.avatarPath = path;
      }
      const [updated] = await db.tx.update(
        'players',
        [{ id: user!.userId, record: patch }],
        { patch: true }
      );
      if (!updated) return error('Could not update profile.', 409);
      const fresh = await currentPlayer(user!.userId);
      return json({ player: await publicPlayer(fresh!) });
    },
  ],
  'POST /api/daily-claim': [
    requireAuth(),
    async ({ user }) => {
      const player = await currentPlayer(user!.userId);
      if (!player) return error('Player profile not found.', 404);
      const day = today();
      if (player.lastClaimDate === day)
        return json({ claimed: false, player: await publicPlayer(player) });
      const [updated] = await db.tx.update(
        'players',
        [
          {
            id: user!.userId,
            if: { lastClaimDate: player.lastClaimDate },
            record: { points: increment(10), lastClaimDate: day },
          },
        ],        { patch: true }
      );
      if (!updated) {
        const latest = await currentPlayer(user!.userId);
        return json({ claimed: false, player: await publicPlayer(latest!) });
      }
      const fresh = await currentPlayer(user!.userId);
      return json({ claimed: true, player: await publicPlayer(fresh!) });
    },
  ],
  'GET /api/chat': [
    requireAuth(),
    async () => {
      const page = await db.list<ChatMessage>('chat_messages', { limit: 100 });
      const messages = page.items
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(publicMessage);
      return json({ messages });
    },
  ],
  'POST /api/chat': [
    requireAuth(),
    async ({ user, body }) => {
      const data = body as { text?: string };
      const text = data.text?.trim();
      if (!text) return error('Message cannot be empty.', 400);
      if (text.length > 500) return error('Message is too long.', 400);
      const player = await currentPlayer(user!.userId);
      if (!player) return error('Player profile not found.', 404);
      const message: ChatMessage = {
        id: '',
        userId: user!.userId,
        username: player.username,
        avatarUrl: '',
        text,
        createdAt: Date.now(),
      };
      const [id] = await db.add('chat_messages', [message]);
      if (!id) return error('Message could not be saved.', 500);
      const saved = { ...message, id };
      await notifySubscribers('chat', 'lobby', saved);
      return json({ message: saved });
    },
  ],
});
