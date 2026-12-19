import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase-client';
import './LottoPage.css';
import { Coins, LockKeyhole, RefreshCw, Trophy, Wallet } from 'lucide-react';

type LottoPageProps = {
  player: { id: string; role?: string; points: number };
  onNotice: (message: string) => void;
};
type LottoWallet = { balance: number; locked_balance: number };
type LottoRound = {
  id: string; status: string; closes_at: string; player_pool: number;
  winning_odds: string | null; settled_at: string | null;
};
type LottoBet = { id: string; odds: string; stake: number; created_at: string; round_id: string };
type OwnerFunding = { round_id: string; amount: number; created_at: string };

const odds = ['odd', 'even', 'red', 'blue'];

export default function LottoPage({ player, onNotice }: LottoPageProps) {
  const [wallet, setWallet] = useState<LottoWallet | null>(null);
  const [round, setRound] = useState<LottoRound | null>(null);
  const [history, setHistory] = useState<LottoRound[]>([]);
  const [bets, setBets] = useState<LottoBet[]>([]);
  const [amount, setAmount] = useState('');
  const [stake, setStake] = useState('');
  const [ownerAmount, setOwnerAmount] = useState('');
  const [ownerHistory, setOwnerHistory] = useState<OwnerFunding[]>([]);
  const [direction, setDirection] = useState<'deposit' | 'withdraw'>('deposit');
  const [choice, setChoice] = useState('odd');
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const settlingRound = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const [walletResult, roundResult, historyResult, betResult] = await Promise.all([
      supabase.from('lotto_wallets').select('balance,locked_balance').eq('player_id', player.id).single(),
      supabase.from('lotto_rounds').select('id,status,closes_at,player_pool,winning_odds,settled_at').eq('status', 'open').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('lotto_rounds').select('id,status,closes_at,player_pool,winning_odds,settled_at').eq('status', 'settled').order('settled_at', { ascending: false }).limit(8),
      supabase.from('lotto_bets').select('id,odds,stake,created_at,round_id').eq('player_id', player.id).order('created_at', { ascending: false }).limit(12),
    ]);
    if (walletResult.error) throw walletResult.error;
    if (roundResult.error) throw roundResult.error;
    if (historyResult.error) throw historyResult.error;
    if (betResult.error) throw betResult.error;
    setWallet(walletResult.data);
    setRound(roundResult.data);
    setHistory(historyResult.data || []);
    setBets(betResult.data || []);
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

  async function transfer() {
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value < 1) { onNotice('Enter a valid whole Fundz amount.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('lotto_transfer_funds', { p_direction: direction, p_amount: value });
      if (error) throw error;
      setAmount('');
      await refresh();
      onNotice(direction === 'deposit' ? 'Fundz moved into your Lotto wallet.' : 'Available Fundz returned to your Lagos Life wallet.');
    } catch (error: any) { onNotice(error.message || 'Wallet transfer failed.'); }
    finally { setBusy(false); }
  }

  async function placeBet() {
    const value = Number(stake);
    if (!round) { onNotice('There is no open round at the moment.'); return; }
    if (!Number.isSafeInteger(value) || value < 1) { onNotice('Enter a valid whole-number stake.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('lotto_place_bet', { p_round_id: round.id, p_odds: choice, p_stake: value });
      if (error) throw error;
      setStake('');
      await refresh();
      onNotice('Your stake has been locked into this round.');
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
        <span className="section-kicker">LAGOS LIFE FUNDZ · IN-GAME PLAY</span>
        <h1>Lotto <em>Jackpot</em></h1>
        <p>Move Fundz into your personal Lotto wallet, choose an outcome and stake before the 90-second round closes.</p>
      </div>

      <div className="lotto-wallet-grid">
        <article className="lotto-wallet-card">
          <div className="lotto-card-icon"><Wallet size={20}/></div>
          <span>AVAILABLE LOTTO FUNDZ</span>
          <strong>{wallet ? money(wallet.balance) : '—'}</strong>
          <small>Ready to stake or withdraw</small>
        </article>
        <article className="lotto-wallet-card">
          <div className="lotto-card-icon"><LockKeyhole size={20}/></div>
          <span>LOCKED IN ACTIVE BETS</span>
          <strong>{wallet ? money(wallet.locked_balance) : '—'}</strong>
          <small>Released when the round settles</small>
        </article>
        <article className="lotto-wallet-card jackpot-card">
          <div className="lotto-card-icon"><Trophy size={20}/></div>
          <span>ROUND JACKPOT</span>
          <strong>{round ? money(round.player_pool) : '—'}</strong>
          <small>{round ? 'Current jackpot pool' : 'Waiting for the next round'}</small>
        </article>
      </div>

      <article className="lotto-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">PERSONAL FUNDZ WALLET</span><h2>Move your Fundz</h2></div><Coins size={22}/></div>
        <p>Deposits move Fundz from your Lagos Life balance into Lotto. Withdrawals can only use your available, unstaked Lotto balance.</p>
        <div className="lotto-toggle">
          <button className={direction === 'deposit' ? 'active' : ''} onClick={() => setDirection('deposit')}>Deposit</button>
          <button className={direction === 'withdraw' ? 'active' : ''} onClick={() => setDirection('withdraw')}>Withdraw</button>
        </div>
        <div className="lotto-transfer-row">
          <input inputMode="numeric" type="number" min="1" step="1" value={amount} onChange={event => setAmount(event.target.value)} placeholder="Enter Fundz amount"/>
          <button disabled={busy} onClick={transfer}>{busy ? 'Please wait…' : direction === 'deposit' ? 'Deposit Fundz' : 'Withdraw Fundz'}</button>
        </div>
      </article>

      <article className="lotto-panel lotto-round-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">LIVE DRAW</span><h2>{round ? 'Round is open' : 'No active round'}</h2></div><div className="lotto-countdown">{round ? time : '—:—'}</div></div>
        {round ? <>
          <p>Choose one of the four outcomes and stake any amount from your available Lotto balance. Your stake is locked until the draw settles.</p>
          <div className="lotto-odds-grid">
            {odds.map(item => <button key={item} className={choice === item ? 'selected' : ''} onClick={() => setChoice(item)}>{item.toUpperCase()}</button>)}
          </div>
          <div className="lotto-transfer-row">
            <input inputMode="numeric" type="number" min="1" step="1" value={stake} onChange={event => setStake(event.target.value)} placeholder="Your stake in Fundz"/>
            <button disabled={busy || seconds <= 0} onClick={placeBet}>Place stake</button>
          </div>
          <small className="lotto-note">The jackpot is shared between real players who select the winning outcome, proportional to their total winning stakes. No AI stake is added to the prize pool.</small>
        </> : <>
          <p>Rounds run for 90 seconds. The next round must be opened by an authorised site administrator.</p>
          {['owner', 'admin'].includes(player.role || '') && <button className="lotto-primary" disabled={busy} onClick={startRound}>{busy ? 'Please wait…' : 'Open 90-second round'}</button>}
        </>}
      </article>

      {player.role === 'owner' && <article className="lotto-panel lotto-owner-panel">
        <div className="lotto-panel-heading"><div><span className="section-kicker">DYCEALYNE · OWNER CONTROLS</span><h2>Fund the jackpot</h2></div><Trophy size={20}/></div>
        <p>Owner contributions are deducted from your own Lagos Life Fundz balance. The funding history is private and is only available to the owner.</p>
        <div className="lotto-transfer-row">
          <input inputMode="numeric" type="number" min="1" step="1" value={ownerAmount} onChange={event => setOwnerAmount(event.target.value)} placeholder="Fundz to add to this round"/>
          <button disabled={busy || !round} onClick={fundJackpot}>Add owner Fundz</button>
        </div>
        <div className="lotto-list">{ownerHistory.map((entry,index) => <div className="lotto-list-row" key={entry.round_id + entry.created_at + index}><b>OWNER FUNDING</b><span>{money(entry.amount)} Fundz</span><small>{new Date(entry.created_at).toLocaleString()}</small></div>)}</div>
        {!ownerHistory.length && <small className="lotto-note">No owner funding records yet.</small>}
      </article>}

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
