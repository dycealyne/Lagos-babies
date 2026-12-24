const BASE = 'https://lagoslife.app';

function getCookie(session) {
  if (typeof session === 'string') return session;
  if (!session || typeof session !== 'object') return '';
  return String(
    session.cookie ||
    session.cookies ||
    session.sessionCookie ||
    session.lagosLifeCookie ||
    session.gameCookie ||
    ''
  );
}

async function getWallet(session) {
  const cookie = getCookie(session);
  if (!cookie) {
    throw new Error('LagosLife session cookie is missing. Please connect your account.');
  }

  const response = await fetch(`${BASE}/api/save`, {
    method: 'GET',
    headers: {
      accept: '*/*',
      origin: BASE,
      referer: `${BASE}/`,
      cookie,
      'user-agent': 'Mozilla/5.0'
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(30000)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error || data.success === false) {
    const message = data.error || (response.status === 401
      ? 'LagosLife session expired. Please reconnect.'
      : 'Could not load the LagosLife wallet.');
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  const game = data?.game ?? data?.data?.game ?? data?.save?.game ?? {};
  const money = game.money ?? null;
  const bankSavings = game.bank?.saved ?? null;

  if (money === null && bankSavings === null) {
    throw new Error('LagosLife returned wallet data in an unexpected format.');
  }

  // Provide both the recovered module's names and the Express route's expected names.
  return {
    money,
    bank: bankSavings,
    ledger: game.ledger ?? game.transactions ?? [],
    walletBalance: money,
    bankSavings,
    game
  };
}

module.exports = { getWallet };
