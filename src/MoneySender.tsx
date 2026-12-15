import { useEffect, useRef, useState } from 'react';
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
function parseAmount(value: string): number {
  const normalized = value.trim().replace(/,/g, '');
  const match = normalized.match(/^(\d+(?:\.\d+)?)\s*([BT])?$/i);
  if (!match) return NaN;
  const suffix = match[2]?.toUpperCase();
  const multiplier = suffix === 'T' ? 1_000_000_000_000 : suffix === 'B' ? 1_000_000_000 : 1;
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
  const [transferJob, setTransferJob] = useState<Result | null>(null);
  const [legacyPending, setLegacyPending] = useState<Result | null>(null);
  const [legacyCode, setLegacyCode] = useState('');
  const [transferChunks, setTransferChunks] = useState<Result[]>([]);
  const [transferRunning, setTransferRunning] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [emailCode, setEmailCode] = useState('');
  const [emailCodeSent, setEmailCodeSent] = useState(false);
  const [bulkUsernames, setBulkUsernames] = useState('');
  const [bulkAmount, setBulkAmount] = useState('');
  const [bulkReceipts, setBulkReceipts] = useState<Result[]>([]);
  const [bulkReceiptRecipients, setBulkReceiptRecipients] = useState<Result[]>([]);
  const [bulkBatchOpen, setBulkBatchOpen] = useState(false);
  const stopRunRef = useRef(false);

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
  async function loadTransfer(id: string) {
    const snapshot = await callMoneySender({ action:'transfer_status', transferId:id });
    setTransferJob(snapshot.job || null);
    setTransferChunks(snapshot.chunks || []);
    return snapshot;
  }

  async function runTransfer(id: string, pinValue: string) {
    stopRunRef.current = false;
    setTransferRunning(true);
    try {
      while (!stopRunRef.current) {
        try {
          const result = await callMoneySender({ action:'process_transfer_chunk', transferId:id, pin:pinValue });
          const snapshot = await loadTransfer(id);
          if (result.done || ['completed','cancelled','failed','unknown','paused'].includes(snapshot.job?.status)) {
            if (snapshot.job?.status === 'completed') {
              setNotice('All chunks were confirmed by LagosLife. Transfer completed.');
              setNoticeError(false);
              setPin('');
              await refreshBalance();
            } else if (snapshot.job?.status === 'cancelled') {
              setNotice('Remaining chunks cancelled. Confirmed chunks remain sent.');
              setNoticeError(false);
            } else if (snapshot.job?.status === 'paused') {
              setNotice('Transfer paused. Confirmed chunks remain sent; resume when ready.');
              setNoticeError(false);
            } else {
              setNotice('Transfer paused for a safety check. Do not resend an uncertain chunk.');
              setNoticeError(true);
            }
            break;
          }
          setNotice('Chunk confirmed. Preparing the next chunk safely...');
          setNoticeError(false);
        } catch (e: any) {
          if (e.requiresStepTwoFactor) {
            setPendingTransfer({ transferId:id, pin:pinValue });
            setStepTwoFactor(true);
            setNotice('LagosLife needs an extra verification code before the next chunk can continue.');
            setNoticeError(true);
            break;
          }
          if (e.retryIn || e.status === 'busy') {
            const waitFor = Number(e.retryIn || 3);
            setCooldownSeconds(waitFor);
            for (let second=0; second<waitFor && !stopRunRef.current; second++) {
              await new Promise(resolve=>window.setTimeout(resolve,1000));
            }
            if (stopRunRef.current) break;
            continue;
          }
          try { await loadTransfer(id); } catch { /* preserve last known progress */ }
          setNotice(e.message || 'Transfer paused. Check its status before continuing.');
          setNoticeError(true);
          break;
        }
      }
    } finally {
      setTransferRunning(false);
      setCooldownSeconds(0);
    }
  }

  async function cancelAllPendingTransfers() {
    if (!window.confirm('Cancel every pending Money Sender transaction? Completed chunks cannot be reversed. Any chunk already being processed or marked uncertain will remain visible for safety.')) return;
    stopRunRef.current = true;
    setBusy('cancel-all');
    try {
      const result = await callMoneySender({action:'cancel_all_transfers'});
      if (transferJob?.id) await loadTransfer(transferJob.id);
      else {
        const active = await callMoneySender({action:'active_transfer'});
        setTransferJob(active.job || null);
        setTransferChunks(active.chunks || []);
      }
      setNotice(result.message || 'Pending transactions cancellation processed.');
      setNoticeError(false);
    } catch (e:any) {
      setNotice(e.message || 'Could not cancel all pending transactions.');
      setNoticeError(true);
    } finally {
      setBusy('');
    }
  }

  async function cancelTransfer() {
    if (!transferJob?.id) return;
    stopRunRef.current = true;
    setBusy('cancel-transfer');
    try {
      const result = await callMoneySender({ action:'cancel_transfer', transferId:transferJob.id });
      await loadTransfer(transferJob.id);
      setNotice(result.message || 'Cancellation requested.');
      setNoticeError(false);
    } catch (e: any) {
      setNotice(e.message || 'Could not cancel the remaining chunks.');
      setNoticeError(true);
    } finally { setBusy(''); }
  }

  async function pauseTransfer() {
    if (!transferJob?.id) return;
    stopRunRef.current = true;
    setBusy('pause-transfer');
    try {
      const result = await callMoneySender({action:'pause_transfer',transferId:transferJob.id});
      await loadTransfer(transferJob.id);
      setNotice(result.message || 'Transfer paused.');
      setNoticeError(false);
    } catch (e:any) {
      setNotice(e.message || 'Could not pause this transfer.');
      setNoticeError(true);
    } finally { setBusy(''); }
  }

  async function resumeTransfer() {
    if (!transferJob?.id) return;
    setBusy('resume-transfer');
    try {
      const result = await callMoneySender({action:'resume_transfer',transferId:transferJob.id});
      await loadTransfer(transferJob.id);
      setNotice(result.message || 'Transfer resumed.');
      setNoticeError(false);
      setBusy('');
      await runTransfer(transferJob.id,pin);
    } catch (e:any) {
      setNotice(e.message || 'Could not resume this transfer.');
      setNoticeError(true);
    } finally { setBusy(''); }
  }

  async function resumeLegacyTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!legacyPending || legacyCode.length!==6) return;
    setBusy('legacy-recovery');
    try {
      await callMoneySender({action:'elevate_2fa',code:legacyCode});
      const result = await callMoneySender({action:'send',recipientId:legacyPending.recipient_player_id,recipientUsername:legacyPending.recipient_username,amount:Number(legacyPending.amount)});
      setLegacyPending(null); setLegacyCode('');
      setNotice(result.sent ? 'LagosLife confirmed the original pending transfer.' : 'LagosLife did not confirm the original transfer. Check its status before doing anything else.');
      setNoticeError(!result.sent);
      const fresh = await callMoneySender({action:'legacy_pending_transfer'});
      setLegacyPending(fresh.transfer || null);
      if (result.sent) await refreshBalance();
    } catch (err:any) {
      setNotice(err.message || 'Could not verify and resume the original transfer.'); setNoticeError(true);
      try { const fresh = await callMoneySender({action:'legacy_pending_transfer'}); setLegacyPending(fresh.transfer || null); } catch { /* preserve current record */ }
    } finally { setBusy(''); }
  }


  useEffect(() => {
    let active = true;
    callMoneySender({ action: 'me' }).then(async () => {
      if (!active) return;
      setConnected(true);
      try { const verification = await callMoneySender({ action:'email_verification_status' }); if (active) setEmailVerified(Boolean(verification.verified)); } catch { /* verification status can be loaded after migration */ }
      try { const b = await callMoneySender({ action: 'balance' }); if (active) setBalance(b); }
      catch { /* show connect prompt if the session expired */ }
      try { const legacy = await callMoneySender({ action:'legacy_pending_transfer' }); if (active) setLegacyPending(legacy.transfer || null); } catch { /* legacy status can be loaded separately */ }
      try {
        const activeJob = await callMoneySender({ action: 'active_transfer' });
        if (active && activeJob.job) {
          setTransferJob(activeJob.job);
          setTransferChunks(activeJob.chunks || []);
        }
      } catch { /* existing account connection remains usable */ }
    }).catch(() => { if (active) setConnected(false); });
    return () => { active = false; stopRunRef.current = true; };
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
        try { const verification = await callMoneySender({ action:'email_verification_status' }); setEmailVerified(Boolean(verification.verified)); } catch { /* loaded on next refresh */ }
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

  async function requestFirstTransferEmailCode() {
    setBusy('email-send');
    try {
      const result = await callMoneySender({ action:'send_first_transfer_email_code' });
      setEmailCodeSent(Boolean(result.sent));
      setNotice(result.message || 'A verification code has been sent to your confirmed account email.');
      setNoticeError(false);
    } catch (e:any) { setNotice(e.message || 'Could not send the email code.'); setNoticeError(true); }
    finally { setBusy(''); }
  }

  async function verifyFirstTransferEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy('email-verify');
    try {
      const result = await callMoneySender({ action:'verify_first_transfer_email_code', code:emailCode });
      if (!result.verified) throw new Error('Email verification was not completed.');
      setEmailVerified(true); setEmailCode('');
      setNotice('Email verified. You can now make Money Sender transfers.'); setNoticeError(false);
    } catch (e:any) { setNotice(e.message || 'Email verification failed.'); setNoticeError(true); }
    finally { setBusy(''); }
  }
  async function loadBulkReceipts() {
    try { const result = await callMoneySender({action:'bulk_receipts'}); setBulkReceipts(result.batches || []); setBulkReceiptRecipients(result.recipients || []); } catch { /* receipt history becomes available after its migration */ }
  }

  async function shareReceipt(batch: Result, recipientRows: Result[]) {
    const lines = ['Lagos Babies · LagosLife bulk transfer receipt','Batch: '+batch.id,'Date: '+new Date(batch.created_at).toLocaleString(),'Recipients: '+batch.recipient_count,'Amount per recipient: '+money(batch.amount_each),'Total planned: '+money(batch.total_amount),'Batch status: '+batch.status,'',...recipientRows.map(row=>'@'+row.recipient_username+' — '+money(row.confirmed_amount)+' confirmed — '+row.status)];
    const receiptText = lines.join('\n');
    try { if (navigator.share) await navigator.share({title:'Bulk transfer receipt',text:receiptText}); else await navigator.clipboard.writeText(receiptText); setNotice(navigator.share?'Receipt share sheet opened.':'Receipt copied. You can paste and share it.'); setNoticeError(false); }
    catch (e:any) { if (e?.name!=='AbortError') { try { await navigator.clipboard.writeText(receiptText); setNotice('Receipt copied. You can paste and share it.'); setNoticeError(false); } catch { setNotice('Could not share this receipt on this device.'); setNoticeError(true); } } }
  }

  async function sendBulkMoney(e: React.FormEvent) {
    e.preventDefault();
    const names = bulkUsernames.split(/[\n,;]+/).map(x=>x.trim()).filter(Boolean);
    const perPlayer = parseAmount(bulkAmount);
    if (!emailVerified) { setNotice('Verify your Lagos Babies email before starting a transfer.'); setNoticeError(true); return; }
    if (!names.length || names.length>100) { setNotice('Enter between 1 and 100 usernames.'); setNoticeError(true); return; }
    if (!Number.isSafeInteger(perPlayer) || perPlayer<=0) { setNotice('Enter a valid amount per player, such as 2B or 1T.'); setNoticeError(true); return; }
    const total = perPlayer*names.length;
    if (!Number.isSafeInteger(total)) { setNotice('The combined bulk total is too large to process safely.'); setNoticeError(true); return; }
    if (!window.confirm('Send '+money(perPlayer)+' to EACH of '+names.length+' players? Total planned disbursement: '+money(total)+'. Transfers will be processed one player at a time.')) return;
    setBusy('bulk-start'); setNotice('Checking all recipient usernames. No money is sent during this check.'); setNoticeError(false);
    try {
      const created = await callMoneySender({action:'start_bulk_transfer',usernames:names,amountEach:perPlayer});
      setBulkBatchOpen(true);
      for (let i=0;i<created.recipients.length;i++) {
        const row = created.recipients[i];
        setNotice('Sending to @'+row.recipient_username+' ('+(i+1)+' of '+created.recipients.length+').');
        const started = await callMoneySender({action:'start_transfer',recipientId:row.recipient_player_id,recipientUsername:row.recipient_username,amount:perPlayer,bulkBatchId:created.batch.id,bulkRecipientId:row.id});
        setTransferJob(started.job); setTransferChunks([]);
        await runTransfer(started.job.id,pin);
        const status = await callMoneySender({action:'transfer_status',transferId:started.job.id});
        if (status.job?.status!=='completed') { setNotice('Bulk transfer paused at @'+row.recipient_username+'. Check the grouped receipt before continuing.'); setNoticeError(true); break; }
      }
      setBulkUsernames(''); setBulkAmount(''); setPin('');
      await loadBulkReceipts();
    } catch (e:any) { setNotice(e.message || 'Bulk transfer could not be started. Check the batch receipt before retrying.'); setNoticeError(true); await loadBulkReceipts(); }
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
    if (!Number.isSafeInteger(parsed) || parsed <= 0) { setNotice('Enter a valid whole-number amount. Use values such as 1B, 50B or 1T.'); setNoticeError(true); return; }

    setBusy('send');
    try {
      const started = await callMoneySender({ action:'start_transfer', recipientId:verifiedRecipient.id, recipientUsername:verifiedRecipient.username, amount:parsed });
      setTransferJob(started.job);
      setTransferChunks([]);
      setAmount('');
      setNotice('Transfer created. Sending the first chunk...');
      setNoticeError(false);
      setBusy('');
      await runTransfer(started.job.id,pin);
    } catch (e: any) {
      setNotice(e.message || 'Could not start the transfer.');
      setNoticeError(true);
    } finally { setBusy(''); }
  }

  async function confirmStepTwoFactor(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingTransfer) return;
    setBusy('step2fa');
    try {
      await callMoneySender({ action:'elevate_2fa', code:stepCode });
      setStepTwoFactor(false); setStepCode('');
      const transferId = pendingTransfer.transferId;
      const savedPin = pendingTransfer.pin || '';
      setPendingTransfer(null);
      await runTransfer(transferId,savedPin);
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
      {connected && !emailVerified && (
        <div className="ms-card ms-email-verification">
          <div className="ms-card-heading"><LockKeyhole size={22}/><div><h2>Verify your email once</h2><p>Before your first Money Sender transfer, we will send a 6-digit code to your confirmed Lagos Babies account email. This authorization stays with your account, even if you disconnect LagosLife.</p></div></div>
          {!emailCodeSent ? (
            <button type="button" className="primary-btn" onClick={requestFirstTransferEmailCode} disabled={!!busy}>{busy==="email-send"?"Sending code...":"Send verification code"}</button>
          ) : (
            <form className="ms-form" onSubmit={verifyFirstTransferEmail}>
              <label>6-DIGIT EMAIL CODE<input value={emailCode} onChange={e=>setEmailCode(e.target.value.replace(/\D/g,"").slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="Enter code from your email" required/></label>
              <button className="primary-btn" disabled={busy==="email-verify" || emailCode.length!==6}>{busy==="email-verify"?"Verifying...":"Verify email"}</button>
              <button type="button" className="ms-secondary-btn" onClick={requestFirstTransferEmailCode} disabled={!!busy}>Resend code</button>
            </form>
          )}
        </div>
      )}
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
          {legacyPending && (
            <div className="ms-card ms-transfer-progress">
              <div className="ms-card-heading"><LockKeyhole size={20}/><div><h2>Resume pending LagosLife transfer</h2><p>Original transfer to @{legacyPending.recipient_username} · {money(legacyPending.amount)}. This uses the original transaction reference, not a new payment.</p></div></div>
              <form className="ms-form" onSubmit={resumeLegacyTransfer}>
                <label>6-DIGIT LAGOSLIFE VERIFICATION CODE<input value={legacyCode} onChange={e=>setLegacyCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="Enter LagosLife code" required/></label>
                <button className="primary-btn" disabled={busy==='legacy-recovery' || legacyCode.length!==6}>{busy==='legacy-recovery'?'Verifying original transfer...':'Verify & resume original transfer'}</button>
              </form>
              <small className="ms-amount-help">Only continue if you requested this exact transfer. Never share the code with anyone.</small>
            </div>
          )}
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
            {verifiedRecipient && emailVerified && (
              <form className="ms-form ms-transfer-form" onSubmit={sendMoney}>
                <div className="ms-recipient"><CheckCircle2 size={18}/><div><b>@{verifiedRecipient.username}</b><small>Verified LagosLife player</small></div></div>
                <label>AMOUNT TO SEND (₦)<input type="text" inputMode="text" value={amount} onChange={e=>setAmount(e.target.value.toUpperCase().replace(/[^0-9.BT,]/g,''))} placeholder="e.g. 1B, 50B or 1T" required/></label>
                <div className="ms-amount-presets" aria-label="Suggested amounts">
                  {['1B','50B','100B','500B','1T','2T'].map(value=><button type="button" key={value} className={amount===value?'active':''} onClick={()=>setAmount(value)}>{value}</button>)}
                </div>
                <small className="ms-amount-help">Suggestions only. Enter any positive whole-number amount. B = billion · T = trillion.</small>
                <label>TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,'').slice(0,4))} placeholder="4-digit PIN"/></label>
                <button className="primary-btn" disabled={busy==='send' || transferRunning}>{busy==='send'?'Starting transfer...':'Confirm & send money'}</button>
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
          {transferJob && (
            <div className="ms-card ms-transfer-progress">
              <div className="ms-card-heading"><RefreshCw size={20}/><div><h2>Transfer progress</h2><p>@{transferJob.recipient_username} · {money(transferJob.confirmed_amount)} of {money(transferJob.total_amount)} confirmed</p></div></div>
              <div className="ms-progress-track"><div className="ms-progress-fill" style={{width:Math.min(100,Number(transferJob.confirmed_amount)/Number(transferJob.total_amount)*100)+'%'}}/></div>
              <div className="ms-progress-meta"><b>{Math.min(100,Math.round(Number(transferJob.confirmed_amount)/Number(transferJob.total_amount)*100))}%</b><span>{transferChunks.filter(chunk=>chunk.status==='succeeded').length} / {transferJob.chunk_count} chunks confirmed</span></div>
              <small className="ms-amount-help">{Number(transferJob.total_amount)>=1000000000000 ? 'Transfers of ₦1T and above are split into chunks of up to ₦100B, with the LagosLife cooldown between chunks.' : 'Transfers below ₦1T are sent as one request.'}</small>
              {transferJob.status==='running' && !transferRunning && (
                <label className="ms-resume-pin">TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e=>setPin(e.target.value)} placeholder="Enter PIN if required"/></label>
              )}
              {['running','paused','unknown'].includes(transferJob.status) && (
                <div className="ms-progress-actions">
                  <button type="button" className="ms-secondary-btn" onClick={cancelAllPendingTransfers} disabled={!!busy || transferJob.cancel_requested}>{busy==='cancel-all'?'Cancelling all...':'Cancel all pending transactions'}</button>
                  {transferJob.status==='running' && (
                    <>
                      <button type="button" className="ms-secondary-btn" onClick={pauseTransfer} disabled={!!busy}>{busy==='pause-transfer'?'Pausing...':'Pause transfer'}</button>
                      {!transferRunning && <button type="button" className="primary-btn" onClick={resumeTransfer} disabled={!!busy}>Resume transfer</button>}
                      <button type="button" className="ms-secondary-btn" onClick={cancelTransfer} disabled={!!busy || transferJob.cancel_requested}>{busy==='cancel-transfer'?'Cancelling...':'Cancel remaining chunks'}</button>
                    </>
                  )}
                  {transferJob.status==='paused' && (
                    <>
                      <button type="button" className="primary-btn" onClick={resumeTransfer} disabled={!!busy}>{busy==='resume-transfer'?'Resuming...':'Resume transfer'}</button>
                      <button type="button" className="ms-secondary-btn" onClick={cancelTransfer} disabled={!!busy}>{busy==='cancel-transfer'?'Cancelling...':'Cancel remaining chunks'}</button>
                    </>
                  )}
                </div>
              )}
              {transferJob.status==='paused' && <small className="ms-amount-help">Paused safely. Completed chunks remain sent; resuming continues with the next uncompleted chunk.</small>}
              {transferJob.status==='completed' && <small className="ms-amount-help">All chunks were confirmed successfully.</small>}
              {transferJob.status==='cancelled' && <small className="ms-amount-help">Remaining chunks were cancelled. Completed chunks were not reversed.</small>}
              {transferJob.status==='unknown' && <small className="ms-amount-help">A chunk has an uncertain outcome. Check your LagosLife wallet/ledger before taking further action. Do not resend it.</small>}
            </div>
          )}
          <div className="ms-card ms-bulk-card">
            <div className="ms-card-heading"><WalletCards size={22}/><div><h2>Bulk transfer</h2><p>Enter one amount and every listed player receives that same amount. Maximum 100 usernames per batch.</p></div></div>
            <form className="ms-form" onSubmit={sendBulkMoney}>
              <label>RECIPIENT USERNAMES (ONE PER LINE OR COMMA-SEPARATED)<textarea rows={5} value={bulkUsernames} onChange={e=>setBulkUsernames(e.target.value)} placeholder={"PlayerOne\nPlayerTwo\nPlayerThree"} required/></label>
              <label>AMOUNT EACH PLAYER RECEIVES<input type="text" value={bulkAmount} onChange={e=>setBulkAmount(e.target.value.toUpperCase().replace(/[^0-9.BT,]/g,""))} placeholder="e.g. 2B" required/></label>
              <small className="ms-amount-help">The amount is per recipient, not shared between recipients. Each recipient receives the full amount in one request below ₦1T; amounts of ₦1T and above are split into 100B chunks.</small>
              <label>TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,'').slice(0,4))} placeholder="4-digit PIN"/></label>
              <button className="primary-btn" disabled={!!busy || transferRunning}>{busy==="bulk-start"?"Checking recipients...":"Review & send bulk transfer"}</button>
            </form>
          </div>
          <div className="ms-card ms-bulk-receipts">
            <details open={bulkBatchOpen} onToggle={e=>setBulkBatchOpen((e.currentTarget as HTMLDetailsElement).open)}>
              <summary><span><b>Bulk transfer receipts</b><small>{bulkReceipts.length} saved batches · grouped by transfer</small></span><span className="ms-receipt-chevron">⌄</span></summary>
              <div className="ms-receipt-list">
                {bulkReceipts.length===0 ? <p className="ms-amount-help">Your completed and partial bulk transfer receipts will appear here.</p> : bulkReceipts.map(batch=>{
                  const rows=bulkReceiptRecipients.filter(row=>row.batch_id===batch.id);
                  return <div className="ms-receipt-batch" key={batch.id}>
                    <div className="ms-receipt-batch-head"><div><b>{rows.length} recipients · {money(batch.amount_each)} each</b><small>{new Date(batch.created_at).toLocaleString()} · {batch.status}</small></div><button type="button" className="ms-secondary-btn" onClick={()=>shareReceipt(batch,rows)}>Share receipt</button></div>
                    <div className="ms-receipt-rows">{rows.map(row=><div className="ms-receipt-row" key={row.id}><span>@{row.recipient_username}</span><b>{money(row.confirmed_amount)}</b><small>{row.status}</small></div>)}</div>
                    <div className="ms-receipt-total">Batch total: {money(rows.reduce((sum,row)=>sum+Number(row.confirmed_amount||0),0))} confirmed of {money(batch.total_amount)}</div>
                  </div>;
                })}
              </div>
            </details>
          </div>
          <div className="ms-card ms-disconnect"><div><b>LagosLife account connected</b><small>Disconnect when you finish using Money Sender.</small></div><button className="ms-secondary-btn" onClick={disconnect} disabled={!!busy}>{busy==='logout'?'Disconnecting...':'Disconnect'}</button></div>
        </>
      )}
      {notice && <div className={'ms-notice '+(noticeError?'error':'')}><span>{noticeError?<CircleAlert size={17}/>:<CheckCircle2 size={17}/>}</span>{cooldownSeconds>0 && notice.startsWith('Please wait ') ? `Please wait ${cooldownSeconds}s before sending again from this LagosLife account.` : notice}</div>}
      <p className="money-sender-note">Transfers affect your real LagosLife game balance, not Lagos Babies points. Always verify the recipient and amount before confirming. Never share your LagosLife password, PIN or verification code with anyone.</p>
    </section>
  );
}
