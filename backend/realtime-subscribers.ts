import { db, ws, json, error } from '@appdeploy/sdk';
type SubscriptionRecord = {
  id: string;
  entity_type: string;
  entity_id: string;
  connection_id: string;
  created_at: number;
};
async function listSubscriptions(): Promise<SubscriptionRecord[]> {
  const { items } = await db.list<SubscriptionRecord>('entity_subscriptions', {
    limit: 1000,
  });
  return items;
}
export async function removeSubscriptionsByConnection(connectionId: string) {
  const items = await listSubscriptions();
  const ids = items
    .filter(item => item.connection_id === connectionId)
    .map(item => item.id);
  if (ids.length) await db.delete('entity_subscriptions', ids);
}
async function addSubscription(
  entityType: string,
  entityId: string,
  connectionId: string
) {
  await db.add('entity_subscriptions', [
    {
      entity_type: entityType,
      entity_id: entityId,
      connection_id: connectionId,
      created_at: Date.now(),
    },
  ]);
}
async function removeSubscription(
  entityType: string,
  entityId: string,
  connectionId: string
) {
  const items = await listSubscriptions();
  const ids = items
    .filter(
      item =>
        item.entity_type === entityType &&
        item.entity_id === entityId &&
        item.connection_id === connectionId
    )
    .map(item => item.id);
  if (ids.length) await db.delete('entity_subscriptions', ids);
}
export async function notifySubscribers(
  entityType: string,
  entityId: string,
  payload: unknown,
  excludeConnectionId?: string
) {
  const items = await listSubscriptions();
  const ids = Array.from(
    new Set(
      items
        .filter(
          item => item.entity_type === entityType && item.entity_id === entityId
        )
        .map(item => item.connection_id)
        .filter(id => id !== excludeConnectionId)
    )
  );
  if (ids.length)
    await ws.send(ids, {
      v: 1,
      type: 'entity.update',
      payload: { entity_type: entityType, entity_id: entityId, data: payload },
    });
}
export const realtimeSubscriptionRoutes = {
  'POST /api/subscriptions': [
    async ({ body }) => {
      const data = body as {
        entity_type?: string;
        entity_id?: string;
        connection_id?: string;
      };
      if (!data.entity_type || !data.entity_id || !data.connection_id)
        return error('Missing subscription fields.');
      await addSubscription(
        data.entity_type,
        data.entity_id,
        data.connection_id
      );
      return json({ ok: true });
    },
  ],
  'POST /api/subscriptions/remove': [
    async ({ body }) => {
      const data = body as {
        entity_type?: string;
        entity_id?: string;
        connection_id?: string;
      };
      if (!data.entity_type || !data.entity_id || !data.connection_id)
        return error('Missing subscription fields.');
      await removeSubscription(
        data.entity_type,
        data.entity_id,
        data.connection_id
      );
      return json({ ok: true });
    },
  ],
};
export const realtime = async (event: any) => {
  let msg: any = {};
  try {
    msg = JSON.parse(event.body || '{}');
  } catch {}
  if (msg.type === 'system.disconnected' && msg.payload?.connection_id)
    await removeSubscriptionsByConnection(msg.payload.connection_id);
  return { statusCode: 200 };
};
