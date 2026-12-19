import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase-client';
import './LottoPage.css';
import { Coins, RefreshCw, Trophy, Wallet } from 'lucide-react';

type LottoPageProps = {
  player: { id: string; role?: string; points: number };
  onNotice: (message: string) => void;
};
type LottoRound = {
  id: string; status: string; closes_at: string; player_pool: number;
  winning_odds: string | null; settled_at: string | null;
};
type LottoBet = { id: string; odds: string; stake: number; created_at: string; round_id: string };
type OwnerFunding = { round_id: string; amount: number; created_at: string };
type WalletTransaction = { id: string; kind: string; amount: number; created_at: string };

const odds = ['odd', 'even', 'red', 'blue'];

export default function LottoPage({ player, onNotice }: LottoPageProps) {
  const [balance, setBalance] = useState(player.points);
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
    setBalance(Number(playerResult.data.points || 0));
    setRound(roundResult.data);
    setHistory(historyResult.data || []);
    setBets(betResult.data || []);
    setAccountHistory(accountHistoryResult.data || []);
    if (player.role === 'owner') {
      const { data, error } = await supabase.rpc('lotto_owner_funding_history');
      if (error) throw error;
      setOwnerHistory(data || []);
    }
  }, [player.id, player.role]);

  useEffect(() => {
    refresh().catch(error => onNotice(error.message || 'Could not load Lotto.'));
  }, [refresh, onNotice]);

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
      <div className="lotto-heading">
        <span className="section-kicker">LAGOS BABIES · LAGOS LIFE FUNDZ</span>
        <h1>Lotto <em>Jackpot</em></h1>
        <p>Play directly with your Lagos Life Fundz. Win and receive your stake back plus a 50% bonus.</p>
      </div>

      <div className="lotto-wallet-grid">
        <article className="lotto-wallet-card">
          <div className="lotto-card-icon"><Wallet size={20}/></div>
          <span>YOUR PERSONAL JACKPOT ACCOUNT</span>
          <strong>{money(balance)}</strong>
          <small>Linked to your Lagos Life Fundz. One shared balance; no deposit or withdrawal needed.</small>
        </article>
        <article className="lotto-wallet-card">
          <div className="lotto-card-icon"><Coins size={20}/></div>
          <span>WINNER BONUS</span>
          <strong>+50%</strong>
          <small>Winners receive 150% of their own winning stake</small>
        </article>
        <article className="lotto-wallet-card jackpot-card">
          <div className="lotto-card-icon"><Trophy size={20}/></div>
          <span>ROUND JACKPOT</span>
          <strong>{round ? money(round.player_pool) : '—'}</strong>
          <small>{round ? 'Current jackpot pool' : 'Waiting for the next round'}</small>
        </article>
      </div>

      <article className="lotto-panel lotto-round-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">LIVE DRAW</span><h2>{round ? 'Round is open' : 'No active round'}</h2></div><div className="lotto-countdown">{round ? time : '—:—'}</div></div>
        {round ? <>
          <p>Choose an outcome and stake between 500 million and 5 billion Fundz. The stake is deducted directly from your Lagos Life balance.</p>
          <div className="lotto-odds-grid">
            {odds.map(item => <button key={item} className={choice === item ? 'selected' : ''} onClick={() => setChoice(item)}>{item.toUpperCase()}</button>)}
          </div>
          <div className="lotto-transfer-row">
            <input inputMode="numeric" type="number" min="500000000" max="5000000000" step="1" value={stake} onChange={event => setStake(event.target.value)} placeholder="Stake 500M–5B Fundz"/>
            <button disabled={busy || seconds <= 0} onClick={placeBet}>Place stake</button>
          </div>
          <small className="lotto-note">Winning payout: 150% of your own winning stake (your stake plus a 50% bonus). Existing jackpot funds do not increase your personal payout. Losing stakes and unclaimed jackpot funds remain in the pool. AI opponents, if shown, are visual only and never use or win real Fundz.</small>
        </> : <>
          <p>Rounds run for 90 seconds. The next round must be opened by an authorised site administrator.</p>
          {['owner', 'admin'].includes(player.role || '') && <button className="lotto-primary" disabled={busy} onClick={startRound}>{busy ? 'Please wait…' : 'Open 90-second round'}</button>}
        </>}
      </article>

      {player.role === 'owner' && <article className="lotto-panel lotto-owner-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">DYCEALYNE · OWNER CONTROLS</span><h2>Fund the jackpot</h2></div><Trophy size={20}/></div>
        <p>Owner contributions are deducted from your Lagos Life Fundz balance and added to the rolling jackpot. Funding history remains private to the owner.</p>
        <div className="lotto-transfer-row">
          <input inputMode="numeric" type="number" min="1" step="1" value={ownerAmount} onChange={event => setOwnerAmount(event.target.value)} placeholder="Fundz to add to the jackpot"/>
          <button disabled={busy || !round} onClick={fundJackpot}>Add owner Fundz</button>
        </div>
        <div className="lotto-list">{ownerHistory.map((entry,index) => <div className="lotto-list-row" key={entry.round_id + entry.created_at + index}><b>OWNER FUNDING</b><span>{money(entry.amount)} Fundz</span><small>{new Date(entry.created_at).toLocaleString()}</small></div>)}</div>
        {!ownerHistory.length && <small className="lotto-note">No owner funding records yet.</small>}
      </article>}

      <article className="lotto-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">PERSONAL JACKPOT ACCOUNT</span><h2>Account history</h2></div></div>
        <p>Your personal account balance is linked to your Lagos Life Fundz balance. Stakes and winnings are recorded here automatically.</p>
        {accountHistory.length ? <div className="lotto-list">{accountHistory.map(entry => <div className="lotto-list-row" key={entry.id}><b>{entry.kind.replaceAll('_', ' ').toUpperCase()}</b><span>{money(entry.amount)} Fundz</span><small>{new Date(entry.created_at).toLocaleString()}</small></div>)}</div> : <p>No Jackpot Account activity yet.</p>}
      </article>

      <article className="lotto-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">YOUR ACTIVITY</span><h2>Recent stakes</h2></div><button className="lotto-refresh" onClick={() => refresh().catch(error => onNotice(error.message))}><RefreshCw size={16}/> Refresh</button></div>
        {bets.length ? <div className="lotto-list">{bets.map(bet => <div className="lotto-list-row" key={bet.id}><b>{bet.odds.toUpperCase()}</b><span>{money(bet.stake)} Fundz</span><small>{new Date(bet.created_at).toLocaleString()}</small></div>)}</div> : <p>You have not placed a Lotto stake yet.</p>}
      </article>

      <article className="lotto-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">PAST DRAWS</span><h2>Recent results</h2></div></div>
        {history.length ? <div className="lotto-list">{history.map(item => <div className="lotto-list-row" key={item.id}><b>{item.winning_odds?.toUpperCase() || 'DRAW'}</b><span>Pool {money(item.player_pool)}</span><small>{item.settled_at ? new Date(item.settled_at).toLocaleString() : ''}</small></div>)}</div> : <p>Completed rounds will appear here.</p>}
      </article>
    </section>
  );
}
