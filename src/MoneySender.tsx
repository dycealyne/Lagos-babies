import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase-client';
import { ArrowUpRight, CheckCircle2, CircleAlert, LockKeyhole, RefreshCw, WalletCards } from 'lucide-react';

type Result = Record<string, any>;
const MONEY_SENDER_DEVICE_KEY = 'lagos-babies-money-sender-device-v1';
function moneySenderDeviceId(): string {
  let id = localStorage.getItem(MONEY_SENDER_DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(MONEY_SENDER_DEVICE_KEY, id);
  }
  return id;
}
async function callMoneySender(body: Result): Promise<Result> {
  const requestBody = { ...body, deviceId: moneySenderDeviceId() };
  const gateway = String(import.meta.env.VITE_MONEY_SENDER_GATEWAY || '').trim().replace(/\/$/, '');
  if (gateway) {
    const [{ data: sessionData, error: sessionError }] = [await supabase.auth.getSession()];
    if (sessionError || !sessionData.session?.access_token) throw new Error('Please sign in to Lagos Babies again.');
    const apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!apiKey) throw new Error('Money Sender configuration is incomplete.');
    const response = await fetch(gateway + '/money-sender', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + sessionData.session.access_token,
        'apikey': apiKey
      },
      body: JSON.stringify(requestBody)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.error) throw Object.assign(new Error(data.error || 'Money Sender service is unavailable.'), data);
    return data || {};
  }
  const { data, error } = await supabase.functions.invoke('money-sender', { body: requestBody });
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

const statusLabel = (status: unknown) => {
  const value = String(status || '').toLowerCase();
  const labels: Record<string,string> = { completed:'Confirmed', succeeded:'Confirmed', success:'Confirmed', failed:'Failed', error:'Failed', pending:'Pending', queued:'Pending', running:'Pending', processing:'Pending', paused:'Paused', cancelled:'Cancelled', canceled:'Cancelled', unknown:'Uncertain', partial:'Partially completed', draft:'Draft', active:'Active' };
  return labels[value] || (value ? value.replace(/[_-]+/g,' ').replace(/\b\w/g, c=>c.toUpperCase()) : 'Pending');
};
const statusClass = (status: unknown) => 'ms-status ms-status-'+String(status || 'pending').toLowerCase().replace(/[^a-z0-9]+/g,'-');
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
  const [restoringSession, setRestoringSession] = useState(true);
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
  const [notices, setNotices] = useState<Record<string, { message: string; error: boolean; createdAt: number }>>({});

  const [stepTwoFactor, setStepTwoFactor] = useState(false);
  const [stepCode, setStepCode] = useState('');
  const [pendingTransfer, setPendingTransfer] = useState<Result | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [transferJob, setTransferJob] = useState<Result | null>(null);
  const [legacyPending, setLegacyPending] = useState<Result | null>(null);
  const [legacyCode, setLegacyCode] = useState('');
  const [legacyPin, setLegacyPin] = useState('');
  const [transferChunks, setTransferChunks] = useState<Result[]>([]);
  const [transferRunning, setTransferRunning] = useState(false);
  const [bulkUsernames, setBulkUsernames] = useState('');
  const [bulkAmount, setBulkAmount] = useState('');
  const [bulkReceipts, setBulkReceipts] = useState<Result[]>([]);
  const [bulkReceiptRecipients, setBulkReceiptRecipients] = useState<Result[]>([]);
  const [bulkBatchOpen, setBulkBatchOpen] = useState(false);
  const [pendingBulkRun, setPendingBulkRun] = useState<{batchId:string;recipients:Result[];amount:number;pin:string;currentTransferId:string;nextIndex:number} | null>(null);
  const [activeTab, setActiveTab] = useState<'single' | 'bulk' | 'auto'>('single');
  const [autoFrequency, setAutoFrequency] = useState<'once'|'daily'|'weekly'|'monthly'>('daily');
  const [autoStartDate, setAutoStartDate] = useState('');
  const [autoEndDate, setAutoEndDate] = useState('');
  const [autoTime, setAutoTime] = useState('09:00');
  const [autoUsernames, setAutoUsernames] = useState('');
  const [autoAmount, setAutoAmount] = useState('');
  const [autoSchedules, setAutoSchedules] = useState<Result[]>([]);
  const [autoScheduleRecipients, setAutoScheduleRecipients] = useState<Result[]>([]);
  const [autoRuns, setAutoRuns] = useState<Result[]>([]);
  const [autoRunRecipients, setAutoRunRecipients] = useState<Result[]>([]);
  const [autoRunPin, setAutoRunPin] = useState('');

  const stopRunRef = useRef(false);

  function showNotice(key: string, message: string) { setNotices(previous => ({ ...previous, [key]: { message, error: false, createdAt: Date.now() } })); }
  function setNoticeError(key: string, error: boolean) { setNotices(previous => ({ ...previous, [key]: { message: previous[key]?.message || '', error, createdAt: previous[key]?.createdAt || Date.now() } })); }
  function renderNotice(key: string) { const item = notices[key]; return item?.message ? <div key={key+'-'+item.message+'-'+item.createdAt} role="status" aria-live="polite" className={'ms-notice '+(item.error?'error':'')}><span>{item.error?<CircleAlert size={17}/>:<CheckCircle2 size={17}/>}</span>{key==='progress' && cooldownSeconds>0 && item.message.startsWith('Please wait ') ? `Please wait ${cooldownSeconds}s before sending again from this LagosLife account.` : item.message}</div> : null; }

  useEffect(() => {
    const timers = Object.entries(notices).map(([key, item]) => window.setTimeout(() => {
      setNotices(previous => previous[key] === item ? Object.fromEntries(Object.entries(previous).filter(([noticeKey]) => noticeKey !== key)) : previous);
    }, 8000));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [notices]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => setCooldownSeconds(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  async function refreshBalance() {
    setBusy('balance');
    try {
      const result = await callMoneySender({ action: 'balance' });
      setBalance(result);
      setConnected(true);
      showNotice('balance', 'Your LagosLife balance has been refreshed.');
      setNoticeError('balance', false);
    } catch (e: any) {
      showNotice('balance', e.message || 'Could not load your LagosLife balance.');
      setNoticeError('balance', true);
      if (/connect your lagoslife account/i.test(e.message || '')) setConnected(false);
    } finally { setBusy(''); }
  }
  async function loadTransfer(id: string) {
    const snapshot = await callMoneySender({ action:'transfer_status', transferId:id });
    setTransferJob(snapshot.job || null);
    setTransferChunks(snapshot.chunks || []);
    return snapshot;
  }
  function restoreStepTwoFactor(job: Result | null, chunks: Result[]) {
    const needsVerification = Boolean(job && chunks.some(chunk =>
      chunk.status === 'pending' &&
      chunk.provider_response?.message === 'Additional LagosLife verification required.'
    ));
    if (needsVerification && job) {
      setPendingTransfer({ transferId: job.id });
      setStepTwoFactor(true);
      showNotice('progress', 'LagosLife verification is still required for the next unpaid chunk. Enter the code below to continue this existing transfer.');
      setNoticeError('progress', true);
    }
  }

  async function restoreTransferState() {
    try {
      const active = await callMoneySender({action:'active_transfer'});
      setTransferJob(active.job || null);
      setTransferChunks(active.chunks || []);
      restoreStepTwoFactor(active.job || null, active.chunks || []);
    } catch { /* transfer state can be restored after refresh */ }
    try {
      const legacy = await callMoneySender({action:'legacy_pending_transfer'});
      setLegacyPending(legacy.transfer || null);
    } catch { /* legacy recovery can be loaded separately */ }
    await loadBulkReceipts();
  }

  async function runTransfer(id: string, pinValue: string, confirmMoneyGuard = false): Promise<'completed'|'needs_2fa'|'stopped'> {
    let outcome: 'completed'|'needs_2fa'|'stopped' = 'stopped';
    stopRunRef.current = false;
    let confirmGuardOnNextRequest = confirmMoneyGuard;
    setTransferRunning(true);
    try {
      while (!stopRunRef.current) {
        try {
          const result = await callMoneySender({ action:'process_transfer_chunk', transferId:id, pin:pinValue, ...(confirmGuardOnNextRequest ? {confirmMoneyGuard:true} : {}) });
          confirmGuardOnNextRequest = false;
          const snapshot = await loadTransfer(id);
          if (result.requiresMoneyGuardConfirmation) {
            showNotice('progress', result.message || 'LagosLife requires a second confirmation. Review the amount and recipient, then click the confirmation button below.');
            setNoticeError('progress', true);
            break;
          }
          if (result.done || ['completed','cancelled','failed','unknown','paused'].includes(snapshot.job?.status)) {
            if (snapshot.job?.status === 'completed') {
              outcome = 'completed';
              showNotice('progress', 'All chunks were confirmed by LagosLife. Transfer completed.');
              setNoticeError('progress', false);
              setPin('');
              await refreshBalance();
            } else if (snapshot.job?.status === 'cancelled') {
              showNotice('progress', 'Remaining chunks cancelled. Confirmed chunks remain sent.');
              setNoticeError('progress', false);
            } else if (snapshot.job?.status === 'paused') {
              showNotice('progress', 'Transfer paused. Confirmed chunks remain sent; resume when ready.');
              setNoticeError('progress', false);
            } else if (snapshot.job?.status === 'failed') {
              showNotice('progress', 'LagosLife did not confirm this payment chunk. Check your wallet and transaction history before attempting another transfer.');
              setNoticeError('progress', true);
            } else {
              showNotice('progress', 'Transfer paused for a safety check. Do not resend an uncertain chunk.');
              setNoticeError('progress', true);
            }
            break;
          }
          showNotice('progress', 'Chunk confirmed. Preparing the next chunk safely...');
          setNoticeError('progress', false);
        } catch (e: any) {
          if (e.requiresStepTwoFactor) {
            outcome = 'needs_2fa';
            setPendingTransfer({ transferId:id, pin:pinValue });
            setStepTwoFactor(true);
            showNotice('progress', 'LagosLife needs an extra verification code before the next chunk can continue.');
            setNoticeError('progress', true);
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
          showNotice('progress', e.message || 'Transfer paused. Check its status before continuing.');
          setNoticeError('progress', true);
          break;
        }
      }
    } finally {
      setTransferRunning(false);
      setCooldownSeconds(0);
    }
    return outcome;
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
      showNotice('progress', result.message || 'Pending transactions cancellation processed.');
      setNoticeError('progress', false);
    } catch (e:any) {
      showNotice('progress', e.message || 'Could not cancel all pending transactions.');
      setNoticeError('progress', true);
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
      showNotice('progress', result.message || 'Cancellation requested.');
      setNoticeError('progress', false);
    } catch (e: any) {
      showNotice('progress', e.message || 'Could not cancel the remaining chunks.');
      setNoticeError('progress', true);
    } finally { setBusy(''); }
  }

  async function pauseTransfer() {
    if (!transferJob?.id) return;
    stopRunRef.current = true;
    setBusy('pause-transfer');
    try {
      const result = await callMoneySender({action:'pause_transfer',transferId:transferJob.id});
      await loadTransfer(transferJob.id);
      showNotice('progress', result.message || 'Transfer paused.');
      setNoticeError('progress', false);
    } catch (e:any) {
      showNotice('progress', e.message || 'Could not pause this transfer.');
      setNoticeError('progress', true);
    } finally { setBusy(''); }
  }

  async function resumeTransfer() {
    if (!transferJob?.id) return;
    setBusy('resume-transfer');
    try {
      const result = await callMoneySender({action:'resume_transfer',transferId:transferJob.id});
      await loadTransfer(transferJob.id);
      showNotice('progress', result.message || 'Transfer resumed.');
      setNoticeError('progress', false);
      setBusy('');
      await runTransfer(transferJob.id,pin);
      await loadBulkReceipts();
    } catch (e:any) {
      showNotice('progress', e.message || 'Could not resume this transfer.');
      setNoticeError('progress', true);
    } finally { setBusy(''); }
  }

  async function resumeLegacyTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!legacyPending || legacyCode.length!==6) return;
    setBusy('legacy-recovery');
    try {
      await callMoneySender({action:'elevate_2fa',code:legacyCode});
      const result = await callMoneySender({action:'send',recipientId:legacyPending.recipient_player_id,recipientUsername:legacyPending.recipient_username,amount:Number(legacyPending.amount),pin:legacyPin});
      setLegacyPending(null); setLegacyCode(''); setLegacyPin('');
      showNotice('progress', result.sent ? 'LagosLife confirmed the original pending transfer.' : 'LagosLife did not confirm the original transfer. Check its status before doing anything else.');
      setNoticeError('progress', !result.sent);
      const fresh = await callMoneySender({action:'legacy_pending_transfer'});
      setLegacyPending(fresh.transfer || null);
      if (result.sent) await refreshBalance();
    } catch (err:any) {
      showNotice('progress', err.message || 'Could not verify and resume the original transfer.'); setNoticeError('progress', true);
      try { const fresh = await callMoneySender({action:'legacy_pending_transfer'}); setLegacyPending(fresh.transfer || null); } catch { /* preserve current record */ }
    } finally { setBusy(''); }
  }


  useEffect(() => {
    let active = true;
    callMoneySender({ action: 'me' }).then(async () => {
      if (!active) return;
      setConnected(true);
      try { const b = await callMoneySender({ action: 'balance' }); if (active) setBalance(b); }
      catch { /* show connect prompt if the session expired */ }
      try { const legacy = await callMoneySender({ action:'legacy_pending_transfer' }); if (active) setLegacyPending(legacy.transfer || null); } catch { /* legacy status can be loaded separately */ }
      try {
        const activeJob = await callMoneySender({ action: 'active_transfer' });
        if (active && activeJob.job) {
          setTransferJob(activeJob.job);
          setTransferChunks(activeJob.chunks || []);
          restoreStepTwoFactor(activeJob.job, activeJob.chunks || []);
        }
      } catch { /* existing account connection remains usable */ }
    }).catch(() => { if (active) setConnected(false); }).finally(() => {
      if (active) setRestoringSession(false);
    });
    return () => { active = false; stopRunRef.current = true; };
  }, []);

  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy('login');
    try {
      const result = await callMoneySender({ action: 'login', username: loginUsername, password: loginPassword });
      setLoginPassword('');
      if (result.twoFactorRequired) {
        setTwoFactor(true);
        setChallengeInfo(result.to ? 'Code sent to ' + result.to : 'Enter your LagosLife verification code.');
        showNotice('account', 'LagosLife requires an additional verification step.');
      } else {
        setConnected(true);
        await refreshBalance();
        await restoreTransferState();
        showNotice('account', 'LagosLife account connected successfully.');
      }
      setNoticeError('account', false);
    } catch (e: any) { showNotice('account', e.message || 'LagosLife login failed.'); setNoticeError('account', true); }
    finally { setBusy(''); }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault(); setBusy('verify');
    try {
      const result = await callMoneySender({ action: 'complete_login_2fa', code });
      if (!result.authenticated) throw new Error('LagosLife verification was not completed.');
      setTwoFactor(false); setCode(''); setConnected(true);
      await refreshBalance();
      await restoreTransferState();
      showNotice('account', 'LagosLife account connected successfully.'); setNoticeError('account', false);
    } catch (e: any) { showNotice('account', e.message || 'Verification failed.'); setNoticeError('account', true); }
    finally { setBusy(''); }
  }

  async function loadBulkReceipts() {
    try { const result = await callMoneySender({action:'bulk_receipts'}); setBulkReceipts(result.batches || []); setBulkReceiptRecipients(result.recipients || []); } catch { /* receipt history becomes available after its migration */ }
  }

  async function loadAutoSchedules() {
    try {
      const result = await callMoneySender({action:'list_schedules'});
      setAutoSchedules(result.schedules || []);
      setAutoScheduleRecipients(result.recipients || []);
      setAutoRuns(result.runs || []);
      setAutoRunRecipients(result.runRecipients || []);
    } catch (e:any) {
      showNotice('auto',e.message || 'Could not load Auto-Sprayer schedules.');
      setNoticeError('auto',true);
    }
  }

  async function createAutoSchedule(e: React.FormEvent) {
    e.preventDefault();
    const usernames = autoUsernames.split(/[\\n,]+/).map(name=>name.trim().replace(/^@/,'')).filter(Boolean);
    const amountEach = parseAmount(autoAmount);
    if (!autoStartDate) { showNotice('auto','Choose the first scheduled date.'); setNoticeError('auto',true); return; }
    if (!usernames.length || usernames.length>100) { showNotice('auto','Enter between 1 and 100 usernames.'); setNoticeError('auto',true); return; }
    if (!Number.isSafeInteger(amountEach) || amountEach<=0) { showNotice('auto','Enter a valid whole-number amount per recipient.'); setNoticeError('auto',true); return; }
    const localStart = new Date(`${autoStartDate}T${autoTime}:00+01:00`);
    if (!Number.isFinite(localStart.getTime()) || localStart.getTime()<=Date.now()) { showNotice('auto','Choose a future date and time in Nigeria time (WAT).'); setNoticeError('auto',true); return; }
    const localEnd = autoEndDate ? new Date(`${autoEndDate}T23:59:59+01:00`) : null;
    if (localEnd && localEnd.getTime()<localStart.getTime()) { showNotice('auto','The end date cannot be earlier than the first run.'); setNoticeError('auto',true); return; }
    const day = new Date(`${autoStartDate}T12:00:00+01:00`);
    setBusy('auto-create');
    try {
      const result = await callMoneySender({
        action:'create_schedule',frequency:autoFrequency,amountEach,usernames,
        startAt:localStart.toISOString(),endAt:localEnd?.toISOString() || null,
        scheduleTime:autoTime,
        dayOfWeek:autoFrequency==='weekly'?day.getUTCDay():null,
        dayOfMonth:autoFrequency==='monthly'?Number(autoStartDate.slice(8,10)):null
      });
      showNotice('auto',result.message || 'Auto-Sprayer schedule saved as a draft.');
      setNoticeError('auto',false);
      setAutoUsernames('');
      setAutoAmount('');
      await loadAutoSchedules();
    } catch (err:any) {
      showNotice('auto',err.message || 'Could not save this Auto-Sprayer schedule.');
      setNoticeError('auto',true);
    } finally { setBusy(''); }
  }

  async function cancelAutoSchedule(scheduleId:string) {
    if (!window.confirm('Cancel this saved Auto-Sprayer schedule? No payments have been sent by a draft schedule.')) return;
    setBusy('auto-cancel');
    try {
      const result = await callMoneySender({action:'cancel_schedule',scheduleId});
      showNotice('auto',result.message || 'Schedule cancelled.');
      setNoticeError('auto',false);
      await loadAutoSchedules();
    } catch (err:any) {
      showNotice('auto',err.message || 'Could not cancel this schedule.');
      setNoticeError('auto',true);
    } finally { setBusy(''); }
  }

  async function updateAutoSchedule(scheduleId:string,action:'activate_schedule'|'pause_schedule'|'resume_schedule'|'cancel_schedule') {
    const messages:Record<string,string> = {
      activate_schedule:'Activate this schedule? When a run becomes due, it will wait for your review. No money is sent automatically.',
      pause_schedule:'Pause this Auto-Sprayer schedule? Future due runs will stop being queued.',
      resume_schedule:'Resume this Auto-Sprayer schedule? Due runs will still require your manual confirmation.',
      cancel_schedule:'Cancel this Auto-Sprayer schedule? Any unconfirmed run will be cancelled; completed payments remain in history.'
    };
    if(!window.confirm(messages[action])) return;
    setBusy('auto-control');
    try {
      const result=await callMoneySender({action,scheduleId});
      showNotice('auto',result.message||'Schedule updated.');
      setNoticeError('auto',false);
      await loadAutoSchedules();
    } catch(err:any) {
      showNotice('auto',err.message||'Could not update this schedule.');
      setNoticeError('auto',true);
    } finally { setBusy(''); }
  }

  async function startScheduledRun(run:Result) {
    const schedule=autoSchedules.find(item=>item.id===run.schedule_id);
    const recipients=autoRunRecipients.filter(item=>item.run_id===run.id && item.status==='pending');
    if(!schedule || !recipients.length || run.status!=='queued') {
      showNotice('auto','This scheduled run is not ready. Refresh the schedule list.');
      setNoticeError('auto',true);
      return;
    }
    const amount=Number(schedule.amount_each);
    const total=amount*recipients.length;
    if(!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(total)) {
      showNotice('auto','The scheduled amount is outside the safe calculation range.');
      setNoticeError('auto',true);
      return;
    }
    if(!window.confirm('Confirm this scheduled payment run? '+recipients.length+' recipients will each receive '+money(amount)+'. Total: '+money(total)+'. Payments will be sent one at a time and may require LagosLife verification or PIN.')) return;
    setBusy('auto-run');
    try {
      const created=await callMoneySender({
        action:'start_bulk_transfer',
        scheduleRunId:run.id,
        usernames:recipients.map(row=>row.recipient_username),
        amountEach:amount
      });
      setBulkBatchOpen(true);
      const completed=await continueBulkRecipients(created.batch.id,created.recipients,0,amount,autoRunPin);
      setAutoRunPin('');
      await loadAutoSchedules();
      if(completed) {
        showNotice('auto','Scheduled run completed. Check the receipt for confirmed payments.');
        setNoticeError('auto',false);
      }
    } catch(err:any) {
      setAutoRunPin('');
      showNotice('auto',err.message||'Could not start this scheduled payment run. Check receipts before retrying.');
      setNoticeError('auto',true);
      await loadAutoSchedules();
    } finally { setBusy(''); }
  }

  async function shareReceipt(batch: Result, recipientRows: Result[]) {
    const lines = ['Lagos Babies · LagosLife bulk transfer receipt','Batch: '+batch.id,'Date: '+new Date(batch.created_at).toLocaleString(),'Recipients: '+batch.recipient_count,'Amount per recipient: '+money(batch.amount_each),'Total planned: '+money(batch.total_amount),'Batch status: '+statusLabel(batch.status),'',...recipientRows.map(row=>'@'+row.recipient_username+' — '+money(row.confirmed_amount)+' paid — '+statusLabel(row.status))];
    const receiptText = lines.join('\n');
    try { if (navigator.share) await navigator.share({title:'Bulk transfer receipt',text:receiptText}); else await navigator.clipboard.writeText(receiptText); showNotice('receipts', navigator.share?'Receipt share sheet opened.':'Receipt copied. You can paste and share it.'); setNoticeError('receipts', false); }
    catch (e:any) { if (e?.name!=='AbortError') { try { await navigator.clipboard.writeText(receiptText); showNotice('receipts', 'Receipt copied. You can paste and share it.'); setNoticeError('receipts', false); } catch { showNotice('receipts', 'Could not share this receipt on this device.'); setNoticeError('receipts', true); } } }
  }

  async function continueBulkRecipients(batchId: string, recipients: Result[], startIndex: number, perPlayer: number, pinValue: string) {
    for (let i=startIndex;i<recipients.length;i++) {
      const row=recipients[i];
      showNotice('bulk', 'Sending to @'+row.recipient_username+' ('+(i+1)+' of '+recipients.length+').');
      setNoticeError('bulk', false);
      const started=await callMoneySender({action:'start_transfer',recipientId:row.recipient_player_id,recipientUsername:row.recipient_username,amount:perPlayer,bulkBatchId:batchId,bulkRecipientId:row.id});
      setTransferJob(started.job); setTransferChunks([]);
      const outcome=await runTransfer(started.job.id,pinValue);
      const status=await callMoneySender({action:'transfer_status',transferId:started.job.id});
      if (outcome==='needs_2fa') {
        setPendingBulkRun({batchId,recipients,amount:perPlayer,pin:pinValue,currentTransferId:started.job.id,nextIndex:i+1});
        return false;
      }
      if (status.job?.status!=='completed') {
        setPendingBulkRun(null);
        showNotice('bulk', 'Bulk transfer stopped at @'+row.recipient_username+'. Check the grouped receipt and resolve this transfer before continuing.');
        setNoticeError('bulk', true);
        await loadBulkReceipts();
        return false;
      }
    }
    setPendingBulkRun(null);
    setBulkUsernames(''); setBulkAmount(''); setPin('');
    await loadBulkReceipts();
    showNotice('bulk', 'Bulk distribution completed. All '+recipients.length+' recipients have confirmed receipts.');
    setNoticeError('bulk', false);
    return true;
  }

  async function resumeQueuedBulk(batch: Result, rows: Result[]) {
    if (!connected) {
      showNotice('bulk', 'Reconnect your LagosLife account before continuing the batch.');
      setNoticeError('bulk', true);
      return;
    }
    if (transferJob && ['running','paused','unknown'].includes(transferJob.status)) {
      showNotice('bulk', 'Resolve the current transfer first. No queued recipient has been sent.');
      setNoticeError('bulk', true);
      return;
    }
    const blocked = rows.some(row => !['completed','queued'].includes(String(row.status)));
    const queued = rows.filter(row => row.status === 'queued');
    const perPlayer = Number(batch.amount_each);
    if (blocked || !queued.length || !Number.isSafeInteger(perPlayer) || perPlayer <= 0) {
      showNotice('bulk', 'This batch has a recipient requiring review or has no queued recipients left. Check the receipt before continuing.');
      setNoticeError('bulk', true);
      return;
    }
    const total = perPlayer * queued.length;
    if (!Number.isSafeInteger(total)) {
      showNotice('bulk', 'The remaining batch total is too large to process safely.');
      setNoticeError('bulk', true);
      return;
    }
    if (!window.confirm('Continue this saved batch? Only the '+queued.length+' recipients still marked QUEUED will be sent '+money(perPlayer)+' each. Already completed recipients will not be sent again. Remaining planned total: '+money(total)+'.')) return;
    setBusy('bulk-resume');
    try {
      await continueBulkRecipients(batch.id, queued, 0, perPlayer, pin);
      await loadBulkReceipts();
    } catch (e:any) {
      showNotice('bulk', e.message || 'Could not continue the saved batch. Check its receipt before retrying.');
      setNoticeError('bulk', true);
      await loadBulkReceipts();
    } finally {
      setBusy('');
    }
  }

  async function sendBulkMoney(e: React.FormEvent) {
    e.preventDefault();
    const names = bulkUsernames.split(/[\\n,;]+/).map(x=>x.trim()).filter(Boolean);
    const perPlayer = parseAmount(bulkAmount);
    if (!names.length || names.length>100) { showNotice('bulk', 'Enter between 1 and 100 usernames.'); setNoticeError('bulk', true); return; }
    if (new Set(names.map(x=>x.toLowerCase())).size!==names.length) { showNotice('bulk', 'Remove duplicate usernames before continuing.'); setNoticeError('bulk', true); return; }
    if (!Number.isSafeInteger(perPlayer) || perPlayer<=0) { showNotice('bulk', 'Enter a valid amount per player, such as 2B or 1T.'); setNoticeError('bulk', true); return; }
    const total = perPlayer*names.length;
    if (!Number.isSafeInteger(total)) { showNotice('bulk', 'The combined bulk total is too large to process safely.'); setNoticeError('bulk', true); return; }
    if (!window.confirm('Send '+money(perPlayer)+' to EACH of '+names.length+' players? Total planned disbursement: '+money(total)+'. Transfers will be processed one player at a time.')) return;
    setBusy('bulk-start'); showNotice('bulk', 'Checking all recipient usernames. No money is sent during this check.'); setNoticeError('bulk', false);
    try {
      const created = await callMoneySender({action:'start_bulk_transfer',usernames:names,amountEach:perPlayer});
      setBulkBatchOpen(true);
      await continueBulkRecipients(created.batch.id,created.recipients,0,perPlayer,pin);
    } catch (e:any) {
      showNotice('bulk', e.message || 'Bulk transfer could not be started. Check the batch receipt before retrying.');
      setNoticeError('bulk', true);
      await loadBulkReceipts();
    } finally { setBusy(''); }
  }
  async function findRecipient(e: React.FormEvent) {
    e.preventDefault(); setBusy('lookup'); setVerifiedRecipient(null);
    try {
      const result = await callMoneySender({ action: 'lookup', username: recipient });
      setVerifiedRecipient(result.recipient);
      showNotice('recipient', 'Recipient verified: @' + result.recipient.username);
      setNoticeError('recipient', false);
    } catch (e: any) { showNotice('recipient', e.message || 'Recipient lookup failed.'); setNoticeError('recipient', true); }
    finally { setBusy(''); }
  }

  async function sendMoney(e: React.FormEvent) {
    e.preventDefault();
    if (!verifiedRecipient) return;
    const parsed = parseAmount(amount);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) { showNotice('single', 'Enter a valid whole-number amount. Use values such as 1B, 50B or 1T.'); setNoticeError('single', true); return; }

    setBusy('send');
    try {
      const started = await callMoneySender({ action:'start_transfer', recipientId:verifiedRecipient.id, recipientUsername:verifiedRecipient.username, amount:parsed });
      setTransferJob(started.job);
      setTransferChunks([]);
      setAmount('');
      showNotice('single', 'Transfer created. Sending the first chunk...');
      setNoticeError('single', false);
      setBusy('');
      await runTransfer(started.job.id,pin);
    } catch (e: any) {
      showNotice('single', e.message || 'Could not start the transfer.');
      setNoticeError('single', true);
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
      const savedPin = pendingTransfer.pin || pin || '';
      setPendingTransfer(null);
      await runTransfer(transferId,savedPin);
      if (pendingBulkRun?.currentTransferId===transferId) {
        const status=await callMoneySender({action:'transfer_status',transferId});
        if (status.job?.status==='completed') {
          await continueBulkRecipients(pendingBulkRun.batchId,pendingBulkRun.recipients,pendingBulkRun.nextIndex,pendingBulkRun.amount,pendingBulkRun.pin);
        } else {
          showNotice('bulk', 'The current recipient is not confirmed as completed. Remaining recipients were not sent.');
          setNoticeError('bulk', true);
          await loadBulkReceipts();
        }
      }
    } catch (e: any) {
      showNotice('progress', e.message || 'LagosLife verification or transfer failed.');
      setNoticeError('progress', true);
    } finally { setBusy(''); }
  }
  async function disconnect() {
    setBusy('logout');
    try {
      await callMoneySender({ action: 'logout' });
      setConnected(false); setBalance(null); setVerifiedRecipient(null);
      showNotice('account', 'LagosLife account disconnected from this device.'); setNoticeError('account', false);
    } catch (e: any) { showNotice('account', e.message || 'Could not disconnect account.'); setNoticeError('account', true); }
    finally { setBusy(''); }
  }

  return (
    <section className="money-sender-page">
      <div className="directory-heading">
        <div><span className="section-kicker">LAGOS BABIES · PLAYER SERVICES</span><h1>Money <em>Sender</em></h1><p>Send directly from your LagosLife game wallet to another LagosLife player.</p></div>
      </div>
      <div className="ms-security-note"><LockKeyhole size={17}/><span>Your LagosLife session is encrypted and handled by the secure server. Lagos Babies points are not used for these transfers.</span></div>
      {restoringSession ? (
        <div className="ms-card"><div className="ms-card-heading"><RefreshCw size={22}/><div><h2>Restoring your session</h2><p>Checking your saved LagosLife connection. You will stay signed in after refreshing while your secure session remains valid.</p></div></div></div>
      ) : !connected ? (
        <div className="ms-card">
          <div className="ms-card-heading"><WalletCards size={22}/><div><h2>Connect LagosLife</h2><p>Sign in with your own LagosLife account.</p></div></div>
          {renderNotice('account')}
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
              {renderNotice('progress')}
              <form className="ms-form" onSubmit={resumeLegacyTransfer}>
                <label>6-DIGIT LAGOSLIFE VERIFICATION CODE<input value={legacyCode} onChange={e=>setLegacyCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="Enter LagosLife code" required/></label>
                <label>TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={6} value={legacyPin} onChange={e=>setLegacyPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="Enter your 4–6 digit LagosLife PIN"/></label>
                <button className="primary-btn" disabled={busy==='legacy-recovery' || legacyCode.length!==6}>{busy==='legacy-recovery'?'Verifying original transfer...':'Verify & resume original transfer'}</button>
              </form>
              <small className="ms-amount-help">Only continue if you requested this exact transfer. Never share the code with anyone.</small>
            </div>
          )}
          <div className="ms-balance-card">
            <div><span>YOUR LAGOSLIFE WALLET BALANCE</span><strong>{money(balance?.walletBalance)}</strong><small>Bank savings: {money(balance?.bankSavings)}</small></div>
            <button className="ms-icon-btn" onClick={refreshBalance} disabled={!!busy}><RefreshCw size={17}/></button>
          </div>
          {renderNotice('balance')}
          <nav className="ms-tabs" aria-label="Money Sender options">
            <button type="button" className={activeTab==='single'?'active':''} aria-pressed={activeTab==='single'} onClick={()=>setActiveTab('single')}>Single transfer</button>
            <button type="button" className={activeTab==='bulk'?'active':''} aria-pressed={activeTab==='bulk'} onClick={()=>{setActiveTab('bulk');void loadBulkReceipts();}}>Bulk distribution</button>
            <button type="button" className={activeTab==='auto'?'active':''} aria-pressed={activeTab==='auto'} onClick={()=>{setActiveTab('auto');void loadAutoSchedules();}}>Auto-Sprayer</button>
          </nav>
          {activeTab==='single' && <div className="ms-card">
            <div className="ms-card-heading"><ArrowUpRight size={22}/><div><h2>Send money</h2><p>Transfers are deducted from your real LagosLife game wallet.</p></div></div>
            {renderNotice('recipient')}
            {renderNotice('single')}
            <form className="ms-form" onSubmit={findRecipient}>
              <label>RECIPIENT LAGOSLIFE USERNAME<input value={recipient} onChange={e=>{setRecipient(e.target.value);setVerifiedRecipient(null);}} placeholder="Enter exact username" required/></label>
              <button className="ms-secondary-btn" disabled={busy==='lookup' || !recipient.trim()}>{busy==='lookup'?'Checking...':'Verify recipient'}</button>
            </form>
            {verifiedRecipient && (
              <form className="ms-form ms-transfer-form" onSubmit={sendMoney}>
                <div className="ms-recipient"><CheckCircle2 size={18}/><div><b>@{verifiedRecipient.username}</b><small>Verified LagosLife player</small></div></div>
                <label>AMOUNT TO SEND (₦)<input type="text" inputMode="text" value={amount} onChange={e=>setAmount(e.target.value.toUpperCase().replace(/[^0-9.BT,]/g,''))} placeholder="e.g. 1B, 50B or 1T" required/></label>
                <div className="ms-amount-presets" aria-label="Suggested amounts">
                  {['1B','50B','100B','500B','1T','2T'].map(value=><button type="button" key={value} className={amount===value?'active':''} onClick={()=>setAmount(value)}>{value}</button>)}
                </div>
                <small className="ms-amount-help">Suggestions only. Enter any positive whole-number amount. B = billion · T = trillion. Transfers are limited to 1,000 chunks of up to ₦100B each.</small>
                <label>TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="4–6 digit PIN"/></label>
                <button className="primary-btn" disabled={busy==='send' || transferRunning}>{busy==='send'?'Starting transfer...':'Confirm & send money'}</button>
              </form>
            )}

          </div>}
          {stepTwoFactor && (
            <form className="ms-form ms-transfer-form" onSubmit={confirmStepTwoFactor}>
              <div className="ms-recipient"><LockKeyhole size={18}/><div><b>Additional LagosLife verification</b><small>Enter the 6-digit LagosLife code. Once accepted, the updated secure session is shared by Single Transfer, Bulk Distribution and Auto-Sprayer while LagosLife keeps it valid.</small></div></div>
              <label>VERIFICATION CODE<input value={stepCode} onChange={e=>setStepCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6-digit code" required/></label>
              <label>TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="Enter PIN if required"/></label>
              <button className="primary-btn" disabled={busy==='step2fa' || stepCode.length!==6}>{busy==='step2fa'?'Verifying & sending...':'Verify & continue transfer'}</button>
            </form>
          )}
          {transferJob && (
            <div className="ms-card ms-transfer-progress">
              {renderNotice('progress')}
              <div className="ms-card-heading"><RefreshCw size={20}/><div><h2>Transfer progress</h2><p>@{transferJob.recipient_username} · {money(transferJob.confirmed_amount)} of {money(transferJob.total_amount)} confirmed</p></div></div>
              <div className="ms-progress-track"><div className="ms-progress-fill" style={{width:Math.min(100,Number(transferJob.confirmed_amount)/Number(transferJob.total_amount)*100)+'%'}}/></div>
              <div className="ms-progress-meta"><b>{Math.min(100,Math.round(Number(transferJob.confirmed_amount)/Number(transferJob.total_amount)*100))}%</b><span>{transferChunks.filter(chunk=>chunk.status==='succeeded').length} / {transferJob.chunk_count} chunks paid</span></div>
              <small className="ms-amount-help">{Number(transferJob.total_amount)>100000000000 ? 'Transfers above ₦100B are split into chunks of up to ₦100B, with the LagosLife cooldown between chunks.' : 'Transfers up to ₦100B are sent as one request.'}</small>
              {['running','failed'].includes(transferJob.status) && !transferRunning && (
                <label className="ms-resume-pin">TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="Enter PIN if required"/></label>
              )}
              {['running','failed'].includes(transferJob.status) && !transferRunning && transferChunks.some(chunk=>(chunk.status==='pending' || chunk.status==='failed') && chunk.provider_response?.code==='money_guard_confirm') && (
                <div className="ms-progress-actions">
                  <p className="ms-amount-help">LagosLife displayed: “Nobody can double your money. Gifts can't be undone.” No payment is recorded as confirmed yet. Check the recipient and amount above before continuing.</p>
                  <button type="button" className="primary-btn" onClick={()=>void runTransfer(transferJob.id,pin,true)} disabled={!!busy || transferRunning}>
                    Click again to confirm &amp; send
                  </button>
                </div>
              )}
              {['running','paused','unknown'].includes(transferJob.status) && (
                <div className="ms-progress-actions">
                  <button type="button" className="ms-secondary-btn" onClick={cancelAllPendingTransfers} disabled={!!busy || transferJob.cancel_requested}>{busy==='cancel-all'?'Cancelling all...':'Cancel all pending transactions'}</button>
                  {transferJob.status==='running' && (
                    <>
                      <button type="button" className="ms-secondary-btn" onClick={pauseTransfer} disabled={!!busy}>{busy==='pause-transfer'?'Pausing...':'Pause transfer'}</button>
                      {!transferRunning && <button type="button" className="primary-btn" onClick={resumeTransfer} disabled={!!busy}>{transferJob.cancel_requested?'Finish cancellation':'Resume transfer'}</button>}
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
              {transferJob.status==='failed' && <small className="ms-amount-help">LagosLife did not confirm the payment. Check your wallet and transaction history before attempting another transfer.</small>}
              {transferJob.status==='unknown' && <small className="ms-amount-help">A chunk has an uncertain outcome. Check your LagosLife wallet/ledger before taking further action. Do not resend it.</small>}
            </div>
          )}
          {activeTab==='bulk' && <><div className="ms-card ms-bulk-card">
            <div className="ms-card-heading"><WalletCards size={22}/><div><h2>Bulk transfer</h2><p>Enter one amount and every listed player receives that same amount. Maximum 100 usernames per batch.</p></div></div>
            {renderNotice('bulk')}
            <form className="ms-form" onSubmit={sendBulkMoney}>
              <label>RECIPIENT USERNAMES (ONE PER LINE OR COMMA-SEPARATED)<textarea rows={5} value={bulkUsernames} onChange={e=>setBulkUsernames(e.target.value)} placeholder={"PlayerOne\nPlayerTwo\nPlayerThree"} required/></label>
              <label>AMOUNT EACH PLAYER RECEIVES<input type="text" value={bulkAmount} onChange={e=>setBulkAmount(e.target.value.toUpperCase().replace(/[^0-9.BT,]/g,""))} placeholder="e.g. 2B" required/></label>
              <small className="ms-amount-help">The amount is per recipient, not shared between recipients. Each recipient receives the full amount in one request up to ₦100B; larger amounts are split into 100B chunks. A bulk batch is limited to 1,000 payment chunks across all recipients.</small>
              <label>TRANSACTION PIN (IF REQUIRED)<input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="4–6 digit PIN"/></label>
              <button className="primary-btn" disabled={!!busy || transferRunning}>{busy==="bulk-start"?"Checking recipients...":"Review & send bulk transfer"}</button>
            </form>
          </div>
          <div className="ms-card ms-bulk-receipts">
            <details open={bulkBatchOpen} onToggle={e=>setBulkBatchOpen((e.currentTarget as HTMLDetailsElement).open)}>
              <summary><span><b>Bulk transfer receipts</b><small>{bulkReceipts.length} saved batches · grouped by transfer</small></span><span className="ms-receipt-chevron">⌄</span></summary>
              <div className="ms-receipt-list">
                {renderNotice('receipts')}
                {bulkReceipts.length===0 ? <p className="ms-amount-help">Only successful, LagosLife-confirmed bulk payments appear here.</p> : bulkReceipts.map(batch=>{
                  const rows=bulkReceiptRecipients.filter(row=>row.batch_id===batch.id);
                  return <div className="ms-receipt-batch" key={batch.id}>
                    <div className="ms-receipt-batch-head"><div><b>{rows.length} successful recipients · {money(batch.amount_each)} each</b><small>{new Date(batch.created_at).toLocaleString()} · {batch.status}</small></div><button type="button" className="ms-secondary-btn" onClick={()=>shareReceipt(batch,rows)}>Share receipt</button></div>
                    <div className="ms-receipt-rows">{rows.map(row=><div className="ms-receipt-row" key={row.id}><span>@{row.recipient_username}</span><b>{money(row.confirmed_amount)}</b><small className={statusClass(row.status)}>{statusLabel(row.status)}</small></div>)}</div>
                    <div className="ms-receipt-total">Batch total: {money(rows.reduce((sum,row)=>sum+Number(row.confirmed_amount||0),0))} paid of {money(batch.total_amount)}</div>
                    {rows.some(row=>row.status==='queued') && <button type="button" className="primary-btn" onClick={()=>void resumeQueuedBulk(batch,rows)} disabled={!!busy || transferRunning || Boolean(transferJob && ['running','paused','unknown'].includes(transferJob.status))}>{busy==='bulk-resume'?'Continuing saved batch...':'Continue queued recipients'}</button>}
                  </div>;
                })}
              </div>
            </details>
          </div></>}
          {activeTab==='auto' && <>
            <div className="ms-card ms-auto-card">
              <div className="ms-card-heading"><RefreshCw size={22}/><div><h2>Auto-Sprayer</h2><p>Plan equal-amount distributions to one player or a list of players.</p></div></div>
              <div className="ms-schedule-status"><LockKeyhole size={20}/><div><b>Automatic execution is safely locked</b><p>You can save and review schedules now. They remain drafts until the server scheduler, duplicate-payment protection and provider verification are fully tested. Saving a schedule does not send money.</p></div></div>
              {renderNotice('auto')}
              <form className="ms-form ms-auto-form" onSubmit={createAutoSchedule}>
                <label>TRANSFER FREQUENCY
                  <select value={autoFrequency} onChange={e=>setAutoFrequency(e.target.value as any)}>
                    <option value="once">One-time</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
                  </select>
                </label>
                <div className="ms-auto-date-grid">
                  <label>{autoFrequency==='once'?'TRANSFER DATE':'FIRST RUN DATE'}<input type="date" value={autoStartDate} onChange={e=>setAutoStartDate(e.target.value)} required/></label>
                  <label>{autoFrequency==='once'?'TRANSFER TIME':'RUN TIME (WAT)'}<input type="time" value={autoTime} onChange={e=>setAutoTime(e.target.value)} required/></label>
                </div>
                {autoFrequency!=='once' && <p className="ms-amount-help">{autoFrequency==='daily'?'Repeats every day.':autoFrequency==='weekly' && autoStartDate?'Repeats every '+new Intl.DateTimeFormat('en-NG',{weekday:'long',timeZone:'Africa/Lagos'}).format(new Date(autoStartDate+'T12:00:00+01:00'))+'.':autoFrequency==='monthly' && autoStartDate?'Repeats on day '+Number(autoStartDate.slice(8,10))+' of each month.':'Choose the first run date to set the repeat day.'}</p>}
                {autoFrequency!=='once' && <label>OPTIONAL END DATE<input type="date" min={autoStartDate || undefined} value={autoEndDate} onChange={e=>setAutoEndDate(e.target.value)}/></label>}
                <label>RECIPIENT USERNAMES (ONE PER LINE OR COMMA-SEPARATED)<textarea rows={5} value={autoUsernames} onChange={e=>setAutoUsernames(e.target.value)} placeholder={"PlayerOne\nPlayerTwo\nPlayerThree"} required/></label>
                <label>AMOUNT EACH RECIPIENT RECEIVES<input type="text" value={autoAmount} onChange={e=>setAutoAmount(e.target.value.toUpperCase().replace(/[^0-9.BT,]/g,''))} placeholder="e.g. 2B" required/></label>
                <div className="ms-auto-total"><span>{autoUsernames.split(/[\\n,]+/).map(x=>x.trim()).filter(Boolean).length} recipient(s) · {money(parseAmount(autoAmount))} each</span><b>Per-run total: {money(parseAmount(autoAmount)*autoUsernames.split(/[\\n,]+/).map(x=>x.trim()).filter(Boolean).length)}</b></div>
                <small className="ms-amount-help">Maximum 100 usernames per schedule. Every recipient receives the full amount on each scheduled run. LagosLife usernames are checked before the draft is saved.</small>
                <button className="primary-btn" disabled={!!busy}>{busy==='auto-create'?'Verifying recipients & saving...':'Review & save schedule'}</button>
              </form>
            </div>
            <div className="ms-card ms-auto-list">
              <div className="ms-card-heading"><RefreshCw size={20}/><div><h2>Saved schedules</h2><p>{autoSchedules.length} saved schedule(s)</p></div></div>
              <p className="ms-amount-help">Schedules create due runs automatically. For safety, each payment run waits for your review and confirmation; LagosLife PIN or security checks are never bypassed or stored.</p>
              {autoSchedules.length===0 ? <p className="ms-amount-help">Your saved Auto-Sprayer schedules will appear here.</p> : autoSchedules.map(schedule=>{
                const rows=autoScheduleRecipients.filter(row=>row.schedule_id===schedule.id);
                const runs=autoRuns.filter(run=>run.schedule_id===schedule.id);
                const frequencyLabel=({once:'One-time',daily:'Daily',weekly:'Weekly',monthly:'Monthly'} as Record<string,string>)[schedule.frequency] || schedule.frequency;
                return <div className="ms-auto-schedule" key={schedule.id}>
                  <div className="ms-auto-schedule-head"><div><b>{frequencyLabel} · {money(schedule.amount_each)} each</b><small>{new Date(schedule.start_at).toLocaleString('en-NG',{timeZone:'Africa/Lagos'})} WAT · {schedule.status}</small></div><b>{money(schedule.total_per_run)} / run</b></div>
                  <div className="ms-auto-schedule-users">{rows.map(row=>'@'+row.recipient_username).join(' · ')}</div>
                  <div className="ms-auto-schedule-foot"><span>{rows.length} recipient(s) · Next: {schedule.next_run_at?new Date(schedule.next_run_at).toLocaleString('en-NG',{timeZone:'Africa/Lagos'})+' WAT':'not scheduled'}</span>
                    {schedule.status==='draft' && <button type="button" className="ms-secondary-btn" onClick={()=>void updateAutoSchedule(schedule.id,'activate_schedule')} disabled={!!busy}>Activate</button>}
                    {schedule.status==='active' && <button type="button" className="ms-secondary-btn" onClick={()=>void updateAutoSchedule(schedule.id,'pause_schedule')} disabled={!!busy}>Pause</button>}
                    {['paused','needs_attention'].includes(schedule.status) && <button type="button" className="ms-secondary-btn" onClick={()=>void updateAutoSchedule(schedule.id,'resume_schedule')} disabled={!!busy}>Resume</button>}
                    {!['completed','cancelled'].includes(schedule.status) && <button type="button" className="ms-secondary-btn" onClick={()=>void updateAutoSchedule(schedule.id,'cancel_schedule')} disabled={!!busy}>Cancel</button>}
                  </div>
                  {runs.map(run=>{
                    const runRows=autoRunRecipients.filter(row=>row.run_id===run.id);
                    const pending=runRows.filter(row=>row.status==='pending').length;
                    return <div className="ms-auto-run" key={run.id}>
                      <div><b>Run #{run.run_number} · {statusLabel(run.status)}</b><small>{new Date(run.scheduled_for).toLocaleString('en-NG',{timeZone:'Africa/Lagos'})} WAT · {pending} recipient(s) awaiting confirmation</small></div>
                      {run.status==='queued' && schedule.status==='active' && <div className="ms-auto-run-confirm">
                        <label>TRANSACTION PIN (ONLY IF LAGOSLIFE REQUIRES IT)<input type="password" inputMode="numeric" maxLength={6} autoComplete="off" value={autoRunPin} onChange={e=>setAutoRunPin(e.target.value.replace(/\D/g,'').slice(0,6))} placeholder="Leave blank if not required"/></label>
                        <button type="button" className="primary-btn" onClick={()=>void startScheduledRun(run)} disabled={!!busy}>{busy==='auto-run'?'Starting confirmed run...':'Review & confirm payments'}</button>
                      </div>}
                      {run.status==='completed' && <small>All recipients in this run have confirmed receipts.</small>}
                      {run.status==='unknown' && <small>Payment outcome needs manual review. Do not retry until LagosLife history is checked.</small>}
                    </div>;
                  })}
                </div>;
              })}
            </div>
          </>}
          <div className="ms-card ms-disconnect"><div><b>LagosLife account connected</b><small>Disconnect when you finish using Money Sender.</small></div><button className="ms-secondary-btn" onClick={disconnect} disabled={!!busy}>{busy==='logout'?'Disconnecting...':'Disconnect'}</button></div>
        </>
      )}
      <p className="money-sender-note">Transfers affect your real LagosLife game balance, not Lagos Babies points. Always verify the recipient and amount before confirming. Never share your LagosLife password, PIN or verification code with anyone.</p>
    </section>
  );
}
