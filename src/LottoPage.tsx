import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase-client';
import './LottoPage.css';
import { BookOpen, Coins, History, RefreshCw, Trophy, UserRound, Wallet } from 'lucide-react';

type LottoPageProps = {
  player: { id: string; role?: string; points: number };
  onNotice: (message: string) => void;
  onBalanceChange: (points: number) => void;
};
type LottoRound = {
  id: string; status: string; closes_at: string; player_pool: number;
  winning_odds: string | null; settled_at: string | null;
};
type LottoBet = { id: string; odds: string; stake: number; created_at: string; round_id: string };
type OwnerFunding = { round_id: string; amount: number; created_at: string };
type WalletTransaction = { id: string; kind: string; amount: number; created_at: string };

const odds = ['odd', 'even', 'red', 'blue'];

export default function LottoPage({ player, onNotice, onBalanceChange }: LottoPageProps) {
  const [balance, setBalance] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<'game' | 'rules' | 'account' | 'history'>('game');
  const [round, setRound] = useState<LottoRound | null>(null);
  const [history, setHistory] = useState<LottoRound[]>([]);
  const [bets, setBets] = useState<LottoBet[]>([]);
  const [accountHistory, setAccountHistory] = useState<WalletTransaction[]>([]);
  const [stake, setStake] = useState('');
  const [ownerAmount, setOwnerAmount] = useState('');
  const [ownerHistory, setOwnerHistory] = useState<OwnerFunding[]>([]);
  const [choice, setChoice] = useState('odd');
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const settlingRound = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const [playerResult, roundResult, historyResult, betResult, accountHistoryResult] = await Promise.all([
      supabase.from('players').select('points').eq('id', player.id).single(),
      supabase.from('lotto_rounds').select('id,status,closes_at,player_pool,winning_odds,settled_at').eq('status', 'open').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('lotto_rounds').select('id,status,closes_at,player_pool,winning_odds,settled_at').eq('status', 'settled').order('settled_at', { ascending: false }).limit(8),
      supabase.from('lotto_bets').select('id,odds,stake,created_at,round_id').eq('player_id', player.id).order('created_at', { ascending: false }).limit(12),
      supabase.from('lotto_wallet_transactions').select('id,kind,amount,created_at').eq('player_id', player.id).order('created_at', { ascending: false }).limit(20),
    ]);
    if (playerResult.error) throw playerResult.error;
    if (roundResult.error) throw roundResult.error;
    if (historyResult.error) throw historyResult.error;
    if (betResult.error) throw betResult.error;
    if (accountHistoryResult.error) throw accountHistoryResult.error;
    const latestPoints = Number(playerResult.data.points || 0);
    setBalance(latestPoints);
    onBalanceChange(latestPoints);
    setRound(roundResult.data);
    setHistory(historyResult.data || []);
    setBets(betResult.data || []);
    setAccountHistory(accountHistoryResult.data || []);
    if (player.role === 'owner') {
      const { data, error } = await supabase.rpc('lotto_owner_funding_history');
      if (error) throw error;
      setOwnerHistory(data || []);
    }
  }, [player.id, player.role, onBalanceChange]);

  useEffect(() => {
    refresh().catch(error => onNotice(error.message || 'Could not load Lotto.'));
  }, [refresh, onNotice]);

  // Keep the displayed Fundz balance tied to the player's canonical players.points row.
  // Realtime is supplemented by polling/focus refresh so the value does not stay stale.
  useEffect(() => {
    const channel = supabase
      .channel('lotto-player-balance-' + player.id)
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'players',
        filter: 'id=eq.' + player.id,
      }, (payload: any) => {
        const next = Number(payload.new?.points);
        if (Number.isFinite(next)) { setBalance(next); onBalanceChange(next); }
      })
      .subscribe();

    const refreshVisible = () => {
      if (document.visibilityState === 'visible') refresh().catch(() => undefined);
    };
    const timer = window.setInterval(refreshVisible, 8000);
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
      supabase.removeChannel(channel);
    };
  }, [player.id, refresh]);

  useEffect(() => {
    if (!round) { setSeconds(0); return; }
    const update = () => setSeconds(Math.max(0, Math.ceil((new Date(round.closes_at).getTime() - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [round]);

  useEffect(() => {
    if (!round || new Date(round.closes_at).getTime() > Date.now() || settlingRound.current === round.id) return;
    settlingRound.current = round.id;
    supabase.rpc('lotto_settle_round', { p_round_id: round.id })
      .then(({ error }) => {
        if (error) { settlingRound.current = null; onNotice(error.message || 'The draw could not be settled yet.'); }
        else onNotice('Round completed. Check the result below.');
      })
      .finally(() => refresh().catch(() => undefined));
  }, [round, seconds, onNotice, refresh]);

  async function placeBet() {
    const value = Number(stake);
    if (!round) { onNotice('There is no open round at the moment.'); return; }
    if (!Number.isSafeInteger(value) || value < 500000000 || value > 5000000000) { onNotice('Stake must be between 500 million and 5 billion Fundz.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('lotto_place_bet', { p_round_id: round.id, p_odds: choice, p_stake: value });
      if (error) throw error;
      setStake('');
      await refresh();
      onNotice('Your stake has been deducted from Lagos Life Fundz. Winners receive 150% of their winning stake.');
    } catch (error: any) { onNotice(error.message || 'Your stake could not be placed.'); }
    finally { setBusy(false); }
  }

  async function fundJackpot() {
    const value = Number(ownerAmount);
    if (!round) { onNotice('Open a round before adding owner funding.'); return; }
    if (!Number.isSafeInteger(value) || value < 1) { onNotice('Enter a valid whole Fundz amount.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('lotto_owner_fund', { p_round_id: round.id, p_amount: value });
      if (error) throw error;
      setOwnerAmount('');
      await refresh();
      onNotice('Your Fundz contribution was added to the jackpot.');
    } catch (error: any) { onNotice(error.message || 'Owner funding failed.'); }
    finally { setBusy(false); }
  }

  async function startRound() {
    setBusy(true);
    try {
      const { error } = await supabase.rpc('lotto_open_round');
      if (error) throw error;
      await refresh();
      onNotice('A new 90-second Lotto round is open.');
    } catch (error: any) { onNotice(error.message || 'Could not open a Lotto round.'); }
    finally { setBusy(false); }
  }

  const money = (value: number) => Number(value || 0).toLocaleString();
  const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;


  return (
    <section className="lotto-page">
      <header className="lotto-top">
        <div className="lotto-title">
          <span className="section-kicker">LAGOS BABIES · LAGOS LIFE</span>
          <h1>Lotto <em>Jackpot</em></h1>
          <p>Choose your outcome. Back your pick.</p>
        </div>
        <div className="lotto-balance">
          <span><Wallet size={15}/> PERSONAL GAME FUNDZ</span>
          <strong>{balance === null ? 'Loading…' : money(balance)}</strong>
          <small>{balance === null ? 'Checking your account' : 'Live Lagos Life balance'}</small>
        </div>
      </header>

      <nav className="lotto-tabs" aria-label="Lotto navigation">
        <button className={activeTab === 'game' ? 'active' : ''} onClick={() => setActiveTab('game')}><Trophy size={16}/> Game</button>
        <button className={activeTab === 'rules' ? 'active' : ''} onClick={() => setActiveTab('rules')}><BookOpen size={16}/> Rules</button>
        <button className={activeTab === 'account' ? 'active' : ''} onClick={() => setActiveTab('account')}><UserRound size={16}/> My account</button>
        <button className={activeTab === 'history' ? 'active' : ''} onClick={() => setActiveTab('history')}><History size={16}/> History</button>
      </nav>

      {activeTab === 'game' && <>
        <div className="lotto-stat-grid">
          <article><span>WINNING PAYOUT</span><strong>150%</strong><small>Your stake + 50% bonus</small></article>
          <article><span>MINIMUM STAKE</span><strong>500M</strong><small>Fundz per entry</small></article>
          <article><span>MAXIMUM STAKE</span><strong>5B</strong><small>Fundz per entry</small></article>
        </div>

        <article className="lotto-panel lotto-round-panel">
          <div className="lotto-panel-heading">
            <div><span className="section-kicker">LIVE DRAW</span><h2>{round ? 'Round is open' : 'Waiting for a round'}</h2></div>
            <div className="lotto-countdown">{round ? time : '—:—'}</div>
          </div>
          {round ? <>
            <div className="lotto-pool-line"><span>Current jackpot pool</span><strong>{money(round.player_pool)} Fundz</strong></div>
            <div className="lotto-odds-grid">
              {odds.map(item => <button key={item} className={choice === item ? 'selected' : ''} onClick={() => setChoice(item)}>{item.toUpperCase()}</button>)}
            </div>
            <label className="lotto-field-label" htmlFor="lotto-stake">Your stake (500 million – 5 billion)</label>
            <div className="lotto-transfer-row">
              <input id="lotto-stake" inputMode="numeric" type="number" min="500000000" max="5000000000" step="1" value={stake} onChange={event => setStake(event.target.value)} placeholder="Enter Fundz amount"/>
              <button disabled={busy || seconds <= 0 || balance === null || Number(stake) > balance} onClick={placeBet}>{busy ? 'Please wait…' : 'Place stake'}</button>
            </div>
            {balance !== null && Number(stake) > balance && <small className="lotto-error">Your available balance is not enough for this stake.</small>}
          </> : <>
            <p className="lotto-muted">Each draw lasts 90 seconds. An authorised administrator opens the next round.</p>
            {['owner', 'admin'].includes(player.role || '') && <button className="lotto-primary" disabled={busy} onClick={startRound}>{busy ? 'Please wait…' : 'Open 90-second round'}</button>}
          </>}
        </article>
      </>}

      {activeTab === 'rules' && <article className="lotto-panel lotto-rules">
        <div className="lotto-panel-heading"><div><span className="section-kicker">HOW TO PLAY</span><h2>Official game rules</h2></div><BookOpen size={20}/></div>
        <ol>
          <li><b>Choose one outcome.</b><span>Pick ODD, EVEN, RED or BLUE before the 90-second round closes.</span></li>
          <li><b>Stake limits.</b><span>The minimum entry is 500,000,000 Fundz and the maximum is 5,000,000,000 Fundz per entry.</span></li>
          <li><b>Direct balance deduction.</b><span>Your stake is deducted from your existing Lagos Life Fundz balance. No separate deposit is required.</span></li>
          <li><b>Winning payout.</b><span>A winning player receives 150% of their own winning stake: the original stake plus a 50% bonus. A 5 billion Fundz winning stake pays 7.5 billion Fundz.</span></li>
          <li><b>Jackpot pool is separate.</b><span>Money already in the jackpot does not increase your personal winning payout.</span></li>
          <li><b>Unwon pool.</b><span>Losing stakes and unallocated jackpot funds remain in the jackpot carryover for future rounds.</span></li>
          <li><b>Owner contributions.</b><span>Only the site owner can add extra Fundz directly to the jackpot. Contributions are taken from the owner's own Lagos Life balance.</span></li>
          <li><b>One account balance.</b><span>Your Personal Jackpot Account mirrors your Lagos Life Fundz. It is not a second wallet and has no separate deposit or withdrawal.</span></li>
          <li><b>Fair play.</b><span>Only real player entries affect Fundz. Any decorative or AI opponents cannot stake, win or change the pool.</span></li>
          <li><b>Round closure.</b><span>Entries close when the 90-second timer reaches zero. Late entries are rejected.</span></li>
        </ol>
      </article>}

      {activeTab === 'account' && <>
        <div className="lotto-account-hero">
          <div><span className="section-kicker">YOUR LINKED ACCOUNT</span><h2>Personal Jackpot Account</h2><p>This balance is read directly from your Lagos Life player account.</p></div>
          <strong>{balance === null ? 'Loading…' : money(balance)} <small>Fundz</small></strong>
        </div>
        <article className="lotto-panel">
          <div className="lotto-panel-heading"><div><span className="section-kicker">ACCOUNT ACTIVITY</span><h2>Fundz transactions</h2></div><button className="lotto-refresh" onClick={() => refresh().catch(error => onNotice(error.message))}><RefreshCw size={16}/> Refresh</button></div>
          {accountHistory.length ? <div className="lotto-list">{accountHistory.map(entry => <div className="lotto-list-row" key={entry.id}><b>{entry.kind.replaceAll('_', ' ').toUpperCase()}</b><span>{money(entry.amount)} Fundz</span><small>{new Date(entry.created_at).toLocaleString()}</small></div>)}</div> : <p className="lotto-muted">Your game transactions will appear here.</p>}
        </article>
        {player.role === 'owner' && <article className="lotto-panel lotto-owner-panel">
          <div className="lotto-panel-heading"><div><span className="section-kicker">OWNER ONLY</span><h2>Fund the jackpot</h2></div><Trophy size={20}/></div>
          <p className="lotto-muted">Contributions are deducted from your own Lagos Life Fundz. The funding record is private.</p>
          <div className="lotto-transfer-row"><input inputMode="numeric" type="number" min="1" step="1" value={ownerAmount} onChange={event => setOwnerAmount(event.target.value)} placeholder="Fundz to add"/><button disabled={busy || !round} onClick={fundJackpot}>Add Fundz</button></div>
          {ownerHistory.length > 0 && <div className="lotto-list">{ownerHistory.map((entry,index) => <div className="lotto-list-row" key={entry.round_id + entry.created_at + index}><b>OWNER FUNDING</b><span>{money(entry.amount)} Fundz</span><small>{new Date(entry.created_at).toLocaleString()}</small></div>)}</div>}
        </article>}
      </>}

      {activeTab === 'history' && <>
        <article className="lotto-panel">
          <div className="lotto-panel-heading"><div><span className="section-kicker">YOUR ENTRIES</span><h2>Recent stakes</h2></div><button className="lotto-refresh" onClick={() => refresh().catch(error => onNotice(error.message))}><RefreshCw size={16}/> Refresh</button></div>
          {bets.length ? <div className="lotto-list">{bets.map(bet => <div className="lotto-list-row" key={bet.id}><b>{bet.odds.toUpperCase()}</b><span>{money(bet.stake)} Fundz</span><small>{new Date(bet.created_at).toLocaleString()}</small></div>)}</div> : <p className="lotto-muted">You have not placed a Lotto entry yet.</p>}
        </article>
        <article className="lotto-panel">
          <div className="lotto-panel-heading"><div><span className="section-kicker">DRAW ARCHIVE</span><h2>Recent results</h2></div></div>
          {history.length ? <div className="lotto-list">{history.map(item => <div className="lotto-list-row" key={item.id}><b>{item.winning_odds?.toUpperCase() || 'DRAW'}</b><span>Pool {money(item.player_pool)}</span><small>{item.settled_at ? new Date(item.settled_at).toLocaleString() : ''}</small></div>)}</div> : <p className="lotto-muted">Completed draws will appear here.</p>}
        </article>
      </>}
    </section>
  );
}
