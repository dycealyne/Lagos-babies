import { useEffect, useState } from 'react';
import { supabase } from './supabase-client';
import { ArrowUpRight, CheckCircle2, CircleAlert, LockKeyhole, RefreshCw, WalletCards } from 'lucide-react';

type Result = Record<string, any>;
async function callMoneySender(body: Result): Promise<Result> {
  const { data, error } = await supabase.functions.invoke('money-sender', { body });
  if (error) {
    let payload: Result = {};
    try {
      const context = (error as any).context;
      if (context && typeof context.json === 'function') payload = await context.json();
    } catch { /* the response may not contain JSON */ }
    throw Object.assign(new Error(payload.error || error.message || 'Money Sender service is unavailable.'), payload);
  }
  if (data?.error) throw Object.assign(new Error(data.error), data);
  return data || {};
}
const money = (value: unknown) => value == null ? '—' : '₦' + Number(value).toLocaleString('en-NG', { maximumFractionDigits: 0 });
const MAX_TRANSFER = 100_000_000_000;
function parseAmount(value: string): number {
  const match = value.trim().replace(/,/g, '').match(/^(\\d+(?:\\.\\d+)?)\\s*([BT])?$/i);
  if (!match) return NaN;
  const multiplier = match[2]?.toUpperCase() === 'T' ? 1_000_000_000_000 : match[2]?.toUpperCase() === 'B' ? 1_000_000_000 : 1;
  const parsed = Number(match[1]) * multiplier;
  return Number.isSafeInteger(parsed) ? parsed : NaN;
}

export default function MoneySender() {
  const [connected, setConnected] = useState(false);
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [code, setCode] = useState('');
  const [twoFactor, setTwoFactor] = useState(false);
  const [challengeInfo, setChallengeInfo] = useState('');
  const [balance, setBalance] = useState<Result | null>(null);
  const [recipient, setRecipient] = useState('');
  const [verifiedRecipient, setVerifiedRecipient] = useState<Result | null>(null);
  const [amount, setAmount] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeError, setNoticeError] = useState(false);
  const [stepTwoFactor, setStepTwoFactor] = useState(false);
  const [stepCode, setStepCode] = useState('');
  const [pendingTransfer, setPendingTransfer] = useState<Result | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => setCooldownSeconds(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (cooldownSeconds === 0 && notice.startsWith('Please wait ')) {
      setNotice('');
      setNoticeError(false);
    }
  }, [cooldownSeconds, notice]);

  async function refreshBalance() {
    setBusy('balance');
    try {
      const result = await callMoneySender({ action: 'balance' });
      setBalance(result);
      setConnected(true);
      setNotice('Your LagosLife balance has been refreshed.');
      setNoticeError(false);
    } catch (e: any) {
      setNotice(e.message || 'Could not load your LagosLife balance.');
      setNoticeError(true);
      if (/connect your lagoslife account/i.test(e.message || '')) setConnected(false);
    } finally { setBusy(''); }
  }

  useEffect(() => {
    let active = true;
    callMoneySender({ action: 'me' }).then(async () => {
      if (!active) return;
      setConnected(true);
      try { const b = await callMoneySender({ action: 'balance' }); if (active) setBalance(b); }
      catch { /* show connect prompt if the session expired */ }
    }).catch(() => { if (active) setConnected(false); });
    return () => { active = false; };
  }, []);

  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy('login'); setNotice('');
    try {
      const result = await callMoneySender({ action: 'login', username: loginUsername, password: loginPassword });
      setLoginPassword('');
      if (result.twoFactorRequired) {
        setTwoFactor(true);
        setChallengeInfo(result.to ? 'Code sent to ' + result.to : 'Enter your LagosLife verification code.');
        setNotice('LagosLife requires an additional verification step.');
      } else {
        setConnected(true);
        await refreshBalance();
        setNotice('LagosLife account connected successfully.');
      }
      setNoticeError(false);
    } catch (e: any) { setNotice(e.message || 'LagosLife login failed.'); setNoticeError(true); }
    finally { setBusy(''); }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault(); setBusy('verify');
    try {
      const result = await callMoneySender({ action: 'complete_login_2fa', code });
      if (!result.authenticated) throw new Error('LagosLife verification was not completed.');
      setTwoFactor(false); setCode(''); setConnected(true);
      await refreshBalance();
      setNotice('LagosLife account connected successfully.'); setNoticeError(false);
    } catch (e: any) { setNotice(e.message || 'Verification failed.'); setNoticeError(true); }
    finally { setBusy(''); }
  }

  async function findRecipient(e: React.FormEvent) {
    e.preventDefault(); setBusy('lookup'); setVerifiedRecipient(null);
    try {
      const result = await callMoneySender({ action: 'lookup', username: recipient });
      setVerifiedRecipient(result.recipient);
      setNotice('Recipient verified: @' + result.recipient.username);
      setNoticeError(false);
    } catch (e: any) { setNotice(e.message || 'Recipient lookup failed.'); setNoticeError(true); }
    finally { setBusy(''); }
  }

  async function sendMoney(e: React.FormEvent) {
    e.preventDefault();
    if (!verifiedRecipient) return;
    const parsed = parseAmount(amount);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) { setNotice('Enter a valid whole-number amount.'); setNoticeError(true); return; }
    if (!window.confirm('Send ' + money(parsed) + ' to @' + verifiedRecipient.username + ' from your real LagosLife wallet?')) return;
    setBusy('send');
    try {
      await callMoneySender({ action: 'send', recipientId: verifiedRecipient.id, recipientUsername: verifiedRecipient.username, amount: parsed, pin });
      setNotice('LagosLife confirmed the transfer to @' + verifiedRecipient.username + '.');
      setNoticeError(false); setAmount(''); setPin('');
      await refreshBalance();
    } catch (e: any) {
      if (e.retryIn) {
        setCooldownSeconds(Number(e.retryIn));
        setNotice('Please wait ' + Number(e.retryIn) + ' seconds between transfers from this LagosLife account.');
        setNoticeError(true);
      } else if (e.requiresStepTwoFactor) {
        setPendingTransfer({ recipientId:verifiedRecipient.id, recipientUsername:verifiedRecipient.username, amount:parsed, pin });
        setStepTwoFactor(true);
        setNotice('LagosLife needs an extra verification code. The transfer is waiting and has not been confirmed.');
      } else {
        setNotice(e.message || 'Transfer could not be completed.');
      }
      setNoticeError(true);
    } finally { setBusy(''); }
  }

  async function confirmStepTwoFactor(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingTransfer) return;
    setBusy('step2fa');
    try {
      await callMoneySender({ action:'elevate_2fa', code:stepCode });
      await callMoneySender({ action:'send', ...pendingTransfer });
      
      setStepTwoFactor(false); setStepCode(''); setPendingTransfer(null);
      setNotice('LagosLife confirmed the transfer to @' + pendingTransfer.recipientUsername + '.');
      setNoticeError(false); setAmount(''); setPin('');
      await refreshBalance();
    } catch (e: any) {
      setNotice(e.message || 'LagosLife verification or transfer failed.');
      setNoticeError(true);
    } finally { setBusy(''); }
  }

  async function disconnect() {
    setBusy('logout');
    try {
      await callMoneySender({ action: 'logout' });
      setConnected(false); setBalance(null); setVerifiedRecipient(null);
      setNotice('LagosLife account disconnected from this device.'); setNoticeError(false);
    } catch (e: any) { setNotice(e.message || 'Could not disconnect account.'); setNoticeError(true); }
    finally { setBusy(''); }
  }

  return (
    <section className="money-sender-page">
      <div className="directory-heading">
        <div><span className="section-kicker">LAGOS BABIES · PLAYER SERVICES</span><h1>Money <em>Sender</em></h1><p>Send directly from your LagosLife game wallet to another LagosLife player.</p></div>
      </div>
      <div className="ms-security-note"><LockKeyhole size={17}/><span>Your LagosLife session is encrypted and handled by the secure server. Lagos Babies points are not used for these transfers.</span></div>
      {!connected ? (
        <div className="ms-card">
          <div className="ms-card-heading"><WalletCards size={22}/><div><h2>Connect LagosLife</h2><p>Sign in with your own LagosLife account.</p></div></div>
          {twoFactor ? (
            <form className="ms-form" onSubmit={verifyCode}>
              <p>{challengeInfo}</p>
              <label>VERIFICATION CODE<input value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6-digit code" required/></label>
              <button className="primary-btn" disabled={busy==='verify' || code.length!==6}>{busy==='verify'?'Verifying...':'Verify LagosLife account'}</button>
            </form>
          ) : (
            <form className="ms-form" onSubmit={login}>
              <label>LAGOSLIFE USERNAME<input value={loginUsername} onChange={e=>setLoginUsername(e.target.value)} autoComplete="username" required placeholder="Your LagosLife username"/></label>
              <label>LAGOSLIFE PASSWORD<input type="password" value={loginPassword} onChange={e=>setLoginPassword(e.target.value)} autoComplete="current-password" required placeholder="Your LagosLife password"/></label>
              <button className="primary-btn" disabled={busy==='login'}>{busy==='login'?'Connecting...':'Connect account'}</button>
            </form>
          )}
        </div>
      ) : (
        <>
          <div className="ms-balance-card">
            <div><span>YOUR LAGOSLIFE WALLET BALANCE</span><strong>{money(balance?.walletBalance)}</strong><small>Bank savings: {money(balance?.bankSavings)}</small></div>
            <button className="ms-icon-btn" onClick={refreshBalance} disabled={!!busy}><RefreshCw size={17}/></button>
          </div>
          <div className="ms-card">
            <div className="ms-card-heading"><ArrowUpRight size={22}/><div><h2>Send money</h2><p>Transfers are deducted from your real LagosLife game wallet.</p></div></div>
            <form className="ms-form" onSubmit={findRecipient}>
              <label>RECIPIENT LAGOSLIFE USERNAME<input value={recipient} onChange={e=>{setRecipient(e.target.value);setVerifiedRecipient(null);}} placeholder="Enter exact username" required/></label>
              <button className="ms-secondary-btn" disabled={busy==='lookup' || !recipient.trim()}>{busy==='lookup'?'Checking...':'Verify recipient'}</button>
            </form>
            {verifiedRecipient && (
              <form className="ms-form ms-transfer-form" onSubmit={sendMoney}>
                <div className="ms-recipient"><CheckCircle2 size={18}/><div><b>@{verifiedRecipient.username}</b><small>Verified LagosLife player</small></div></div>
                <label>AMOUNT TO SEND (₦)<input type="text" inputMode="text" maxLength={16} value={amount} onChange={e=>setAmount(e.target.value.toUpperCase().replace(/[^0-9.BT]/g,''))} placeholder="e.g. 50B or 1T" required/></label>
                <div className="ms-amount-presets" aria-label="Quick amount selection">
                  {['50B','100B','500B','1T','2T'].map(value=><button type="button" key={value} className={amount===value?'active':''} onClick={()=>setAmount(value)}>{value}</button>)}
                </div>
                <small className="ms-amount-help">B = billion · T = trillion. Example: 1B = ₦1,000,000,000.</small>
                {Number.isFinite(parseAmount(amount)) && parseAmount(amount)>MAX_TRANSFER && <div className="ms-limit-note">₦{parseAmount(amount).toLocaleString('en-NG')} is above LagosLife's current ₦100 billion per-transfer limit. This amount cannot be sent yet.</div>}
                <label>TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,'').slice(0,4))} placeholder="4-digit PIN"/></label>
                <button className="primary-btn" disabled={busy==='send'}>{busy==='send'?'Processing transfer...':'Confirm & send money'}</button>
              </form>
            )}
            {stepTwoFactor && (
              <form className="ms-form ms-transfer-form" onSubmit={confirmStepTwoFactor}>
                <div className="ms-recipient"><LockKeyhole size={18}/><div><b>Additional LagosLife verification</b><small>Your transfer is pending. Enter the 6-digit code to continue.</small></div></div>
                <label>VERIFICATION CODE<input value={stepCode} onChange={e=>setStepCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6-digit code" required/></label>
                <button className="primary-btn" disabled={busy==='step2fa' || stepCode.length!==6}>{busy==='step2fa'?'Verifying & sending...':'Verify & continue transfer'}</button>
              </form>
            )}
          </div>
          <div className="ms-card ms-disconnect"><div><b>LagosLife account connected</b><small>Disconnect when you finish using Money Sender.</small></div><button className="ms-secondary-btn" onClick={disconnect} disabled={!!busy}>{busy==='logout'?'Disconnecting...':'Disconnect'}</button></div>
        </>
      )}
      {notice && <div className={'ms-notice '+(noticeError?'error':'')}><span>{noticeError?<CircleAlert size={17}/>:<CheckCircle2 size={17}/>}</span>{cooldownSeconds>0 && notice.startsWith('Please wait ') ? `Please wait ${cooldownSeconds}s before sending again from this LagosLife account.` : notice}</div>}
      <p className="money-sender-note">Transfers affect your real LagosLife game balance, not Lagos Babies points. Always verify the recipient and amount before confirming. Never share your LagosLife password, PIN or verification code with anyone.</p>
    </section>
  );
}
