import http from 'node:http';

const PORT = Number(process.env.PORT || 10000);
const TARGET = process.env.SUPABASE_FUNCTION_URL || 'https://uqljpfnodppupbbixqnf.supabase.co/functions/v1/money-sender';
const ALLOWED_ORIGINS = new Set([
  'https://lagos-babies.com.ng',
  'https://www.lagos-babies.com.ng',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
]);

const server = http.createServer(async (req, res) => {
  let pathname = new URL(req.url || '/', 'http://localhost').pathname;
  while (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  const origin = req.headers.origin || '';
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ error: 'Origin not allowed.' }));
  }

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method === 'GET' && (pathname === '/health' || pathname === '/')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, service: 'lagos-babies-money-sender-gateway' }));
  }
  if (req.method !== 'POST' || pathname !== '/money-sender') {
    res.writeHead(404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not found.' }));
  }

  const authorization = req.headers.authorization;
  const apikey = req.headers.apikey;
  if (!authorization || !/^Bearer\s+\S+/i.test(authorization) || !apikey) {
    res.writeHead(401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Sign in to Lagos Babies before using Money Sender.' }));
  }

  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 100 * 1024) {
        res.writeHead(413, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Request is too large.' }));
      }
      chunks.push(chunk);
    }
    const upstream = await fetch(TARGET, {
      method: 'POST',
      headers: {
        authorization,
        apikey,
        'content-type': req.headers['content-type'] || 'application/json',
        'x-client-info': req.headers['x-client-info'] || 'lagos-babies-render-gateway'
      },
      body: Buffer.concat(chunks),
      signal: AbortSignal.timeout(100000)
    });
    const payload = await upstream.arrayBuffer();
    res.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store'
    });
    res.end(Buffer.from(payload));
  } catch (error) {
    // Do not retry upstream transfers here: a timeout can occur after a provider accepted a payment.
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Money Sender gateway could not confirm the service response. Check transfer history before retrying.' }));
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Money Sender gateway listening on port ' + PORT);
});
