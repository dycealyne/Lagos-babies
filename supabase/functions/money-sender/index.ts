/// <reference lib="deno.ns" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const BASE = "https://lagoslife.app";
const MAX_CHUNK = 100_000_000_000;
const MAX_CHUNKS_PER_TRANSFER = 1_000;
const MAX_CHUNKS_PER_BULK_BATCH = 1_000;
const COOLDOWN_MS = 30_500;
const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("APP_ORIGIN") || "https://www.lagos-babies.com.ng",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
async function checkDbWrite(query: PromiseLike<{ error: any }>) {
  const { error } = await query;
  if (error) throw error;
}
function cleanCookieParts(headers: Headers): string[] {
  // Deno supports getSetCookie(); fallback handles a single Set-Cookie header.
  const h = headers as Headers & { getSetCookie?: () => string[] };
  return h.getSetCookie ? h.getSetCookie() : (headers.get("set-cookie") ? [headers.get("set-cookie")!] : []);
}
function mergeCookies(current: string, setCookies: string[]) {
  const map = new Map<string, string>();
  for (const part of current.split(";").map(x => x.trim()).filter(Boolean)) {
    const i = part.indexOf("="); if (i > 0) map.set(part.slice(0, i), part.slice(i + 1));
  }
  for (const raw of setCookies) {
    const pair = raw.split(";")[0]; const i = pair.indexOf("=");
    if (i > 0) map.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return [...map.entries()].map(([k,v]) => `${k}=${v}`).join("; ");
}
let cryptoKey: CryptoKey | null = null;
async function key() {
  if (cryptoKey) return cryptoKey;
  const raw = Deno.env.get("MONEY_SENDER_ENCRYPTION_KEY");
  if (!raw) throw new Error("Server encryption key is not configured.");
  const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
  if (bytes.length !== 32) throw new Error("MONEY_SENDER_ENCRYPTION_KEY must be base64-encoded 32 bytes.");
  cryptoKey = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt","decrypt"]);
  return cryptoKey;
}
async function seal(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name:"AES-GCM", iv }, await key(), new TextEncoder().encode(value));
  const all = new Uint8Array(iv.length + encrypted.byteLength); all.set(iv); all.set(new Uint8Array(encrypted), iv.length);
  return btoa(String.fromCharCode(...all));
}
async function unseal(value: string) {
  const all = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name:"AES-GCM", iv:all.slice(0,12) }, await key(), all.slice(12));
  return new TextDecoder().decode(plain);
}
async function userId(req: Request) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Please sign in to use Money Sender.");
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) throw new Error("Your Lagos Babies session has expired. Please sign in again.");
  return data.user.id;
}
async function provider(path: string, cookie: string, method = "GET", body?: unknown, extra: Record<string,string> = {}) {
  const headers: Record<string,string> = {
    accept:"*/*", "content-type":"application/json", origin:BASE, referer:BASE + "/", cookie,
    "user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36",
    ...extra,
  };
  // Bound provider requests so the account-wide send-lock lease cannot expire
  // while an unbounded request is still in flight.
  return fetch(BASE + path, { method, headers, ...(body === undefined ? {} : { body:JSON.stringify(body) }), redirect:"manual", signal:AbortSignal.timeout(90_000) });
}
async function readJson(res: Response) {
  return await res.json().catch(() => ({}));
}
function requireDeviceId(value: unknown): string {
  const id = String(value || "").trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
    throw new Error("This browser device could not be identified. Refresh the page and try again.");
  return id;
}
function uncertainProviderStatus(status: number): boolean {
  // Timeouts, conflicts, and server errors can occur after a payment was accepted.
  // Treat them as unresolved rather than allowing a potentially duplicate retry.
  return (status >= 300 && status < 400) || status >= 500 || [408,409,425].includes(status);
}
async function getSession(uid: string, deviceId: string) {
  const { data, error } = await supabase.from("money_sender_device_sessions").select("*").eq("user_id", uid).eq("device_id", deviceId).maybeSingle();
  if (error) throw error;
  return data;
}
async function saveSession(uid: string, deviceId: string, cookie: string, challenge?: { value:string; method?:string; to?:string }) {
  const row: Record<string,unknown> = {
    user_id:uid, device_id:deviceId, encrypted_cookie:cookie ? await seal(cookie) : null,
    encrypted_challenge:challenge?.value ? await seal(challenge.value) : null,
    challenge_method:challenge?.method || null, challenge_to:challenge?.to || null,
    updated_at:new Date().toISOString(),
    expires_at:cookie ? new Date(Date.now() + 12*60*60*1000).toISOString() : null,
  };
  const { error } = await supabase.from("money_sender_device_sessions").upsert(row, { onConflict:"user_id,device_id" });
  if (error) throw error;
}
async function cookieFor(uid:string, deviceId:string) {
  const s = await getSession(uid, deviceId);
  if (!s?.encrypted_cookie || (s.expires_at && new Date(s.expires_at).getTime() < Date.now())) return "";
  return await unseal(s.encrypted_cookie);
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers:cors });
  if (req.method !== "POST") return json({error:"Method not allowed"},405);
  try {
    const uid = await userId(req);
    const input = await req.json();
    const action = String(input.action || "");
    const deviceId = requireDeviceId(input.deviceId);

    if (action === "login") {
      const username = String(input.username || "").trim();
      const password = String(input.password || "");
      if (!username || !password || password.length > 512) return json({error:"Enter your LagosLife username and password."},400);
      const res = await fetch(BASE + "/api/auth/login", {
        method:"POST", headers:{accept:"*/*","content-type":"application/json",origin:BASE,referer:BASE+"/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36"},
        body:JSON.stringify({username,password}), redirect:"manual", signal:AbortSignal.timeout(90_000),
      });
      const data = await readJson(res);
      const cookie = mergeCookies("", cleanCookieParts(res.headers));
      if (!res.ok || data.error || data.success === false) return json({error:data.error || "LagosLife login failed."},res.ok ? 400 : res.status);
      const needs2fa = data.code === "two_factor" || data.code === "challenge" || Boolean(data.challenge);
      if (needs2fa) {
        const challenge = String(data.challenge || data.data?.challenge || "");
        if (!challenge) return json({error:"LagosLife returned a 2FA challenge without a challenge token."},502);
        await saveSession(uid,deviceId,cookie,{value:challenge,method:data.method,to:data.to});
        return json({twoFactorRequired:true,method:data.method || "unknown",to:data.to || null});
      }
      if (!cookie) return json({error:"LagosLife login succeeded but did not return a session cookie."},502);
      const verify = await provider("/api/auth/me",cookie);
      const me = await readJson(verify);
      if (!verify.ok || !me.user) return json({error:"Could not verify the LagosLife login session."},502);
      await saveSession(uid,deviceId,cookie);
      return json({authenticated:true});
    }

    if (action === "complete_login_2fa") {
      const s = await getSession(uid,deviceId);
      if (!s?.encrypted_challenge) return json({error:"No pending LagosLife verification."},400);
      const code = String(input.code || "").trim();
      if (!/^\d{6}$/.test(code)) return json({error:"Enter the 6-digit LagosLife verification code."},400);
      let cookie = s.encrypted_cookie ? await unseal(s.encrypted_cookie) : "";
      const challenge = await unseal(s.encrypted_challenge);
      const res = await provider("/api/auth/2fa",cookie,"POST",{action:"login",challenge,code});
      const data = await readJson(res);
      cookie = mergeCookies(cookie,cleanCookieParts(res.headers));
      if (!res.ok || data.error || data.success === false) return json({error:data.error || "LagosLife verification failed."},res.ok ? 400 : res.status);
      const verify = await provider("/api/auth/me",cookie);
      const me = await readJson(verify);
      if (!verify.ok || !me.user) return json({error:"LagosLife session verification failed after 2FA."},502);
      await saveSession(uid,deviceId,cookie);
      return json({authenticated:true});
    }

    if (action === "elevate_2fa") {
      const code = String(input.code || "").trim();
      if (!/^\d{6}$/.test(code)) return json({error:"Enter the 6-digit LagosLife verification code."},400);
      let cookie = await cookieFor(uid,deviceId);
      if (!cookie) return json({error:"Connect your LagosLife account first."},401);
      const res = await provider("/api/auth/2fa",cookie,"POST",{action:"step",code});
      const data = await readJson(res);
      cookie = mergeCookies(cookie,cleanCookieParts(res.headers));
      if (!res.ok || data.error || data.success === false) return json({error:data.error || "LagosLife two-step verification failed."},res.ok ? 400 : res.status);
      const verify = await provider("/api/auth/me",cookie);
      const me = await readJson(verify);
      if (!verify.ok || !me.user) return json({error:"LagosLife did not confirm the updated session after two-step verification."},502);
      await saveSession(uid,deviceId,cookie);
      return json({elevated:true});
    }

    if (action === "logout") {
      const { error } = await supabase.from("money_sender_device_sessions").delete().eq("user_id",uid).eq("device_id",deviceId);
      if (error) throw error;
      return json({loggedOut:true});
    }

    const cookie = await cookieFor(uid,deviceId);
    if (!cookie && !["active_transfer","transfer_status","pause_transfer","resume_transfer","cancel_transfer","cancel_all_transfers"].includes(action))
      return json({error:"Connect your LagosLife account first."},401);

    if (action === "me" || action === "balance") {
      const path = action === "me" ? "/api/auth/me" : "/api/save";
      const res = await provider(path,cookie);
      const data = await readJson(res);
      if (!res.ok) return json({error:data.error || "Could not load LagosLife account."},res.status);
      if (action === "me") return json({authenticated:true});
      const game = data?.game ?? data?.data?.game ?? data?.save?.game ?? {};
      return json({walletBalance:game.money ?? null,bankSavings:game.bank?.saved ?? null});
    }

    if (action === "lookup") {
      const username = String(input.username || "").replace(/^@/,"").trim();
      if (!username || username.length > 40) return json({error:"Enter a valid recipient username."},400);
      const res = await provider("/api/players?q="+encodeURIComponent(username),cookie);
      const data = await readJson(res);
      if (!res.ok) return json({error:data.error || "Recipient lookup failed."},res.status);
      const match = (data.players || []).find((p: any) => String(p.username || "").toLowerCase() === username.toLowerCase());
      if (!match?.id) return json({error:"LagosLife player not found. Check the exact username."},404);
      return json({recipient:{username:match.username,id:match.id,name:match.name || null}});
    }

    if (action === "start_bulk_transfer") {
      const usernames = Array.isArray(input.usernames) ? input.usernames.map((x:any)=>String(x).trim().replace(/^@/,"")).filter(Boolean) : [];
      const amount = Number(input.amountEach);
      const scheduleRunId = input.scheduleRunId ? String(input.scheduleRunId) : null;
      let scheduledRun: any = null;
      let scheduledRecipients: any[] = [];
      if (scheduleRunId) {
        const {data:run,error:runError}=await supabase.from("money_sender_schedule_runs").select("*").eq("id",scheduleRunId).eq("user_id",uid).maybeSingle();
        if(runError) throw runError;
        if(!run || run.status!=="queued" || run.bulk_batch_id) return json({error:"This scheduled run is no longer waiting for confirmation."},409);
        const {data:schedule,error:scheduleError}=await supabase.from("money_sender_schedules").select("id,status,enabled").eq("id",run.schedule_id).eq("user_id",uid).maybeSingle();
        if(scheduleError) throw scheduleError;
        if(!schedule?.enabled || schedule.status!=="active") return json({error:"Resume this Auto-Sprayer schedule before confirming its due run."},409);
        const {data:runRows,error:runRowsError}=await supabase.from("money_sender_schedule_run_recipients").select("*").eq("run_id",run.id).eq("user_id",uid).order("sort_order");
        if(runRowsError) throw runRowsError;
        scheduledRecipients=runRows||[];
        if(scheduledRecipients.length!==usernames.length || scheduledRecipients.some((row:any,i:number)=>row.recipient_username.toLowerCase()!==usernames[i].toLowerCase() || Number(row.amount)!==amount || row.status!=="pending"))
          return json({error:"The scheduled recipients or amount changed. Refresh the schedule and review it again."},409);
        scheduledRun=run;
      }
      if (!usernames.length || usernames.length>100) return json({error:"Enter between 1 and 100 recipient usernames."},400);
      if (usernames.some((name:string)=>name.length>40)) return json({error:"Each recipient username must be 40 characters or fewer."},400);
      if (new Set(usernames.map((x:string)=>x.toLowerCase())).size!==usernames.length) return json({error:"Remove duplicate usernames before continuing."},400);
      if (!Number.isSafeInteger(amount) || amount<=0) return json({error:"Enter a valid positive whole-number amount per recipient."},400);
      if (!Number.isSafeInteger(amount * usernames.length)) return json({error:"The combined bulk total is too large to calculate safely. Reduce the amount or recipient count."},400);
      const chunksPerRecipient = Math.ceil(amount / MAX_CHUNK);
      if (chunksPerRecipient > MAX_CHUNKS_PER_TRANSFER || chunksPerRecipient * usernames.length > MAX_CHUNKS_PER_BULK_BATCH)
        return json({error:"This bulk batch would require too many payment requests. Reduce the amount per recipient or the number of recipients; a batch can contain at most 1,000 payment chunks."},400);
      const cookie = await cookieFor(uid,deviceId);
      if (!cookie) return json({error:"Connect your LagosLife account before creating a bulk transfer."},401);
      const resolved: {username:string;playerId:string}[] = [];
      for (const username of usernames) {
        const lookup = await provider("/api/players?q="+encodeURIComponent(username),cookie);
        const payload = await readJson(lookup);
        if (!lookup.ok) return json({error:payload.error || "Could not verify @"+username+"."},lookup.status);
        const match = (payload.players || []).find((p:any)=>String(p.username||"").toLowerCase()===username.toLowerCase());
        if (!match?.id) return json({error:"LagosLife player @"+username+" was not found. No transfers were started."},404);
        resolved.push({username:match.username,playerId:String(match.id)});
      }
      if(scheduledRun && scheduledRecipients.some((row:any,i:number)=>String(row.recipient_player_id).toLowerCase()!==String(resolved[i]?.playerId||"").toLowerCase()))
        return json({error:"A saved recipient now resolves to a different LagosLife player. Refresh the schedule before confirming."},409);
      if(scheduledRun) {
        const {data:claimed,error:claimError}=await supabase.from("money_sender_schedule_runs")
          .update({status:"running",started_at:new Date().toISOString(),last_error:"Preparing the confirmed payment batch.",updated_at:new Date().toISOString()})
          .eq("id",scheduledRun.id).eq("user_id",uid).eq("status","queued").is("bulk_batch_id",null).select("id").maybeSingle();
        if(claimError) throw claimError;
        if(!claimed) return json({error:"Another request has already claimed this scheduled run. Refresh before continuing."},409);
      }
      const { data: batch, error: batchError } = await supabase.from("money_sender_bulk_batches").insert({user_id:uid,amount_each:String(amount),recipient_count:resolved.length,total_amount:String(amount*resolved.length),status:"queued"}).select("*").single();
      if (batchError) {
        if(scheduledRun) await checkDbWrite(supabase.from("money_sender_schedule_runs").update({status:"queued",started_at:null,last_error:null,updated_at:new Date().toISOString()}).eq("id",scheduledRun.id).eq("user_id",uid).eq("status","running").is("bulk_batch_id",null));
        throw batchError;
      }
      const rows = resolved.map((p:any)=>({batch_id:batch.id,user_id:uid,recipient_username:p.username,recipient_player_id:p.playerId,amount:String(amount),status:"queued"}));
      const { data: recipients, error: recipientsError } = await supabase.from("money_sender_bulk_recipients").insert(rows).select("*");
      if (recipientsError) {
        await checkDbWrite(supabase.from("money_sender_bulk_batches").delete().eq("id",batch.id).eq("user_id",uid));
        if(scheduledRun) await checkDbWrite(supabase.from("money_sender_schedule_runs").update({status:"queued",started_at:null,last_error:null,updated_at:new Date().toISOString()}).eq("id",scheduledRun.id).eq("user_id",uid).eq("status","running").is("bulk_batch_id",null));
        throw recipientsError;
      }
      if (scheduledRun) {
        for (const scheduled of scheduledRecipients) {
          const bulkRecipient=(recipients||[]).find((row:any)=>String(row.recipient_player_id).toLowerCase()===String(scheduled.recipient_player_id).toLowerCase());
          if (!bulkRecipient) throw new Error("Could not link every scheduled recipient to its payment receipt.");
          await checkDbWrite(supabase.from("money_sender_schedule_run_recipients").update({status:"queued",bulk_recipient_id:bulkRecipient.id,updated_at:new Date().toISOString()}).eq("id",scheduled.id).eq("user_id",uid));
        }
        const {data:linked,error:linkError}=await supabase.from("money_sender_schedule_runs")
          .update({bulk_batch_id:batch.id,last_error:null,updated_at:new Date().toISOString()})
          .eq("id",scheduledRun.id).eq("user_id",uid).eq("status","running").is("bulk_batch_id",null).select("id").maybeSingle();
        if(linkError) throw linkError;
        if(!linked) throw new Error("The scheduled run could not be linked to its payment receipt. No payment was started.");
      }
      return json({batch,recipients:recipients || [],scheduleRunId:scheduledRun?.id || null});
    }

    if (action === "bulk_receipts") {
      const { data: batches, error: batchesError } = await supabase.from("money_sender_bulk_batches").select("*").eq("user_id",uid).order("created_at",{ascending:false}).limit(25);
      if (batchesError) throw batchesError;
      const ids = (batches || []).map((b:any)=>b.id);
      if (!ids.length) return json({batches:[],recipients:[]});
      // Each batch is capped at 100 recipients. Fetch batches separately so the
      // platform's default 1,000-row API limit cannot silently truncate 25 receipts.
      const recipientPages = await Promise.all(ids.map(batchId =>
        supabase.from("money_sender_bulk_recipients").select("*")
          .eq("user_id",uid).eq("batch_id",batchId).order("created_at")
      ));
      const recipients:any[] = [];
      for (const page of recipientPages) {
        if (page.error) throw page.error;
        recipients.push(...(page.data || []));
      }

      // Reconcile from durable jobs in bounded ID groups; never retry a payment or
      // mutate its job while displaying receipt history.
      const jobsById = new Map<string,any>();
      const jobIds = recipients.map((row:any)=>row.transfer_job_id).filter(Boolean);
      const jobIdGroups = Array.from({length:Math.ceil(jobIds.length/100)},(_,i)=>jobIds.slice(i*100,(i+1)*100));
      const jobPages = await Promise.all(jobIdGroups.map(group =>
        supabase.from("money_sender_transfer_jobs")
          .select("id,status,confirmed_amount,bulk_batch_id,bulk_recipient_id")
          .eq("user_id",uid).in("id",group)
      ));
      for (const page of jobPages) {
        if (page.error) throw page.error;
        for (const job of page.data || []) jobsById.set(job.id,job);
      }
      // Transaction history is a success-only ledger: hide failed, queued,
      // pending, partial and uncertain recipients. Keep a row only when its
      // durable transfer job completed and the provider-confirmed amount is > 0.
      const successfulRecipients = (recipients || []).map((recipient:any)=>{
        const job = recipient.transfer_job_id ? jobsById.get(recipient.transfer_job_id) : null;
        const status = job?.status || recipient.status;
        const confirmedAmount = Number(job?.confirmed_amount ?? recipient.confirmed_amount ?? 0);
        return {...recipient,status,confirmed_amount:String(confirmedAmount)};
      }).filter((recipient:any)=>recipient.status==="completed" && Number(recipient.confirmed_amount)>0);
      const successfulBatchIds = new Set(successfulRecipients.map((recipient:any)=>recipient.batch_id));
      const successfulBatches = (batches || []).filter((batch:any)=>successfulBatchIds.has(batch.id))
        .map((batch:any)=>({...batch,status:"completed"}));
      return json({batches:successfulBatches,recipients:successfulRecipients});
    }
    if (action === "start_transfer") {
      const recipientId = String(input.recipientId || "");
      let recipientUsername = String(input.recipientUsername || "").trim().replace(/^@/,"");
      const amount = Number(input.amount);
      if (!/^[a-f0-9]{20}$/i.test(recipientId) || !recipientUsername || recipientUsername.length>40) return json({error:"Verify a valid LagosLife recipient before sending."},400);
      if (!Number.isSafeInteger(amount) || amount <= 0) return json({error:"Enter a valid positive whole-number amount."},400);
      // The browser is not trusted: re-resolve the recipient on the provider before
      // creating a durable job, so a forged player ID cannot redirect a payment.
      const recipientLookup = await provider("/api/players?q="+encodeURIComponent(recipientUsername),cookie);
      const recipientPayload = await readJson(recipientLookup);
      if (!recipientLookup.ok) return json({error:recipientPayload.error || "Could not re-verify the recipient with LagosLife."},recipientLookup.status);
      const verifiedMatch = (recipientPayload.players || []).find((p:any)=>String(p.username||"").toLowerCase()===recipientUsername.toLowerCase());
      if (!verifiedMatch?.id || String(verifiedMatch.id).toLowerCase()!==recipientId.toLowerCase())
        return json({error:"The recipient details no longer match LagosLife. Verify the username again before sending."},409);
      recipientUsername = String(verifiedMatch.username);

      const hasBulkLink = Boolean(input.bulkBatchId || input.bulkRecipientId);
      if (hasBulkLink && (!input.bulkBatchId || !input.bulkRecipientId)) return json({error:"Both bulk batch and recipient references are required."},400);
      if (hasBulkLink) {
        const { data: bulkRow, error: bulkRowError } = await supabase.from("money_sender_bulk_recipients")
          .select("id,batch_id,recipient_username,recipient_player_id,amount,status,transfer_job_id")
          .eq("id",input.bulkRecipientId).eq("batch_id",input.bulkBatchId).eq("user_id",uid).maybeSingle();
        if (bulkRowError) throw bulkRowError;
        if (!bulkRow) return json({error:"The selected bulk recipient does not belong to this account or batch."},404);
        if (bulkRow.status !== "queued" || bulkRow.transfer_job_id) return json({error:"This bulk recipient has already been started or requires receipt review."},409);
        if (String(bulkRow.recipient_player_id) !== recipientId
          || String(bulkRow.recipient_username).toLowerCase() !== recipientUsername.toLowerCase()
          || String(bulkRow.amount) !== String(amount)) {
          return json({error:"The transfer details do not match the saved bulk recipient. Refresh the receipt and try again."},409);
        }
      }

      const { data: activeJobs, error: jobsError } = await supabase.from("money_sender_transfer_jobs")
        .select("id,status").eq("user_id",uid).in("status",["running","paused","unknown"]).order("created_at",{ascending:false}).limit(1);
      if (jobsError) throw jobsError;
      if (activeJobs?.length) return json({error:"You already have a transfer in progress or awaiting a safety check. Open that transfer before starting another.",transferId:activeJobs[0].id,status:activeJobs[0].status},409);

      const { data: legacy, error: legacyError } = await supabase.from("money_sender_transfers")
        .select("id,status").eq("user_id",uid).in("status",["pending","processing","unknown"]).limit(1);
      if (legacyError) throw legacyError;
      if (legacy?.length) return json({error:"A previous transfer needs to be resolved before starting another.",transferId:legacy[0].id,status:legacy[0].status},409);

      const useChunks = amount > MAX_CHUNK;
      const chunkCount = useChunks ? Math.ceil(amount / MAX_CHUNK) : 1;
      if (chunkCount > MAX_CHUNKS_PER_TRANSFER)
        return json({error:"This transfer would require too many payment requests. The maximum is 1,000 chunks of up to ₦100B each."},400);
      const { data: job, error: createJobError } = await supabase.from("money_sender_transfer_jobs").insert({
        user_id:uid,recipient_username:recipientUsername,recipient_player_id:recipientId,
        total_amount:String(amount),chunk_count:chunkCount,status:"running",bulk_batch_id:input.bulkBatchId || null,bulk_recipient_id:input.bulkRecipientId || null
      }).select("id,user_id,recipient_username,recipient_player_id,total_amount,chunk_count,confirmed_amount,status,cancel_requested,bulk_batch_id,bulk_recipient_id,created_at,updated_at").single();
      if (createJobError) {
        if (createJobError.code === "23505") return json({error:"Another transfer has just started for this LagosLife account. Refresh the transfer status before trying again."},409);
        throw createJobError;
      }
      if (input.bulkRecipientId && input.bulkBatchId) {
        const { data: linkedRecipient, error: bulkLinkError } = await supabase.from("money_sender_bulk_recipients")
          .update({status:"running",transfer_job_id:job.id,updated_at:new Date().toISOString()})
          .eq("id",input.bulkRecipientId).eq("batch_id",input.bulkBatchId).eq("user_id",uid).select("id").maybeSingle();
        if (bulkLinkError || !linkedRecipient) {
          await checkDbWrite(supabase.from("money_sender_transfer_jobs").update({status:"failed",updated_at:new Date().toISOString()}).eq("id",job.id).eq("user_id",uid));
          if (bulkLinkError) throw bulkLinkError;
          return json({error:"This bulk recipient could not be linked safely. No payment was sent; refresh the receipts and try again."},409);
        }
        try {
          await checkDbWrite(supabase.from("money_sender_bulk_batches").update({status:"running",updated_at:new Date().toISOString()}).eq("id",input.bulkBatchId).eq("user_id",uid));
        } catch (batchUpdateError) {
          await checkDbWrite(supabase.from("money_sender_bulk_recipients").update({status:"failed",updated_at:new Date().toISOString()}).eq("id",input.bulkRecipientId).eq("user_id",uid));
          await checkDbWrite(supabase.from("money_sender_transfer_jobs").update({status:"failed",updated_at:new Date().toISOString()}).eq("id",job.id).eq("user_id",uid));
          throw batchUpdateError;
        }
      }
      const chunks = Array.from({length:chunkCount},(_,i)=>({
        job_id:job.id,user_id:uid,chunk_index:i+1,
        amount:String(useChunks ? Math.min(MAX_CHUNK,amount-i*MAX_CHUNK) : amount),
        idempotency_key:crypto.randomUUID(),status:"pending"
      }));
      const { error: chunksError } = await supabase.from("money_sender_transfer_chunks").insert(chunks);
      if (chunksError) {
        await checkDbWrite(supabase.from("money_sender_transfer_jobs").update({status:"failed",updated_at:new Date().toISOString()}).eq("id",job.id));
        if (job.bulk_recipient_id && job.bulk_batch_id) {
          await checkDbWrite(supabase.from("money_sender_bulk_recipients")
            .update({status:"failed",updated_at:new Date().toISOString()}).eq("id",job.bulk_recipient_id).eq("user_id",uid));
          await checkDbWrite(supabase.from("money_sender_bulk_batches")
            .update({status:"partial",updated_at:new Date().toISOString()}).eq("id",job.bulk_batch_id).eq("user_id",uid));
        }
        throw chunksError;
      }
      return json({job,chunkCount,chunkAmountLimit:MAX_CHUNK});
    }

    if (action === "legacy_pending_transfer") {
      const { data, error } = await supabase.from("money_sender_transfers")
        .select("id,status,amount,recipient_username,recipient_player_id,created_at,provider_response")
        .eq("user_id",uid).eq("status","pending").order("created_at",{ascending:false}).limit(1).maybeSingle();
      if (error) throw error;
      const resumable = data?.provider_response?.message === "Additional LagosLife verification required.";
      return json({transfer:resumable ? data : null});
    }

    if (action === "active_transfer") {
      const { data, error } = await supabase.from("money_sender_transfer_jobs")
        .select("id,user_id,recipient_username,recipient_player_id,total_amount,chunk_count,confirmed_amount,status,cancel_requested,created_at,updated_at")
        .eq("user_id",uid).in("status",["running","paused","unknown","failed"]).order("created_at",{ascending:false}).limit(1).maybeSingle();
      if (error) throw error;
      if (!data) return json({job:null,chunks:[]});
      const { data: chunks, error: chunksError } = await supabase.from("money_sender_transfer_chunks")
        .select("id,chunk_index,amount,status,attempted_at,completed_at,provider_response").eq("job_id",data.id).order("chunk_index");
      if (chunksError) throw chunksError;
      if (data.status === "failed" && !(chunks || []).some((chunk:any)=>chunk.provider_response?.code === "money_guard_confirm"))
        return json({job:null,chunks:[]});
      return json({job:data,chunks:chunks || []});
    }

    if (action === "transfer_status") {
      const jobId = String(input.transferId || "");
      const { data: job, error } = await supabase.from("money_sender_transfer_jobs")
        .select("id,user_id,recipient_username,recipient_player_id,total_amount,chunk_count,confirmed_amount,status,cancel_requested,created_at,updated_at")
        .eq("id",jobId).eq("user_id",uid).maybeSingle();
      if (error) throw error;
      if (!job) return json({error:"Transfer record not found."},404);
      const { data: chunks, error: chunksError } = await supabase.from("money_sender_transfer_chunks")
        .select("id,chunk_index,amount,status,attempted_at,completed_at,provider_response").eq("job_id",job.id).order("chunk_index");
      if (chunksError) throw chunksError;
      return json({job,chunks:chunks || []});
    }

    if (action === "cancel_all_transfers") {
      const { data: jobs, error: jobsError } = await supabase.from("money_sender_transfer_jobs")
        .select("id,status,cancel_requested,chunk_count,bulk_batch_id,bulk_recipient_id")
        .eq("user_id",uid).in("status",["running","paused","unknown"]);
      if (jobsError) throw jobsError;
      let cancelledChunks = 0;
      let waitingForInFlight = 0;
      let unresolvedJobs = 0;
      const now = new Date().toISOString();
      for (const job of jobs || []) {
        const { data: pendingChunks, error: pendingError } = await supabase.from("money_sender_transfer_chunks")
          .select("id").eq("job_id",job.id).eq("status","pending");
        if (pendingError) throw pendingError;
        if (pendingChunks?.length) {
          const { error: cancelChunksError } = await supabase.from("money_sender_transfer_chunks")
            .update({status:"cancelled",updated_at:now}).eq("job_id",job.id).eq("status","pending");
          if (cancelChunksError) throw cancelChunksError;
          cancelledChunks += pendingChunks.length;
        }
        const { data: inFlight, error: inFlightError } = await supabase.from("money_sender_transfer_chunks")
          .select("id").eq("job_id",job.id).eq("status","processing").limit(1);
        if (inFlightError) throw inFlightError;
        const { data: durableChunks, error: durableError } = await supabase.from("money_sender_transfer_chunks")
          .select("status,amount").eq("job_id",job.id);
        if (durableError) throw durableError;
        const succeededChunks = (durableChunks || []).filter((chunk:any)=>chunk.status==="succeeded");
        const confirmed = succeededChunks.reduce((sum:number,chunk:any)=>sum+Number(chunk.amount || 0),0);
        const allSucceeded = (durableChunks || []).length === Number(job.chunk_count)
          && succeededChunks.length === Number(job.chunk_count);
        const hasUnknownChunk = (durableChunks || []).some((chunk:any)=>chunk.status==="unknown");
        const hasFailedChunk = (durableChunks || []).some((chunk:any)=>chunk.status==="failed");
        const isUnknown = !allSucceeded && (job.status === "unknown" || hasUnknownChunk);
        const nextStatus = allSucceeded ? "completed" : isUnknown ? "unknown" : inFlight?.length ? "running" : hasFailedChunk ? "failed" : "cancelled";
        if (isUnknown) unresolvedJobs++;
        if (inFlight?.length) waitingForInFlight++;
        // cancel-all may race with the final provider response. Only update the
        // exact state we inspected; never replace a newer terminal state.
        const { data: updatedJob, error: updateJobError } = await supabase.from("money_sender_transfer_jobs")
          .update({cancel_requested:true,status:nextStatus,confirmed_amount:String(confirmed),updated_at:now})
          .eq("id",job.id).eq("user_id",uid).eq("status",job.status).select("id").maybeSingle();
        if (updateJobError) throw updateJobError;
        if (!updatedJob) continue;
        if (job.bulk_recipient_id && job.bulk_batch_id && nextStatus !== "running") {
          const recipientStatus = nextStatus === "unknown" ? "unknown" : nextStatus === "completed" ? "completed" : nextStatus === "failed" ? "failed" : "cancelled";
          await checkDbWrite(supabase.from("money_sender_bulk_recipients")
            .update({status:recipientStatus,confirmed_amount:String(confirmed),updated_at:now}).eq("id",job.bulk_recipient_id).eq("user_id",uid));
          if (nextStatus === "completed") {
            const { data: remaining, error: remainingError } = await supabase.from("money_sender_bulk_recipients")
              .select("id").eq("batch_id",job.bulk_batch_id).neq("status","completed");
            if (remainingError) throw remainingError;
            await checkDbWrite(supabase.from("money_sender_bulk_batches")
              .update({status:remaining?.length ? "partial" : "completed",updated_at:now}).eq("id",job.bulk_batch_id).eq("user_id",uid));
          } else {
            await checkDbWrite(supabase.from("money_sender_bulk_batches")
              .update({status:nextStatus==="unknown"?"unknown":"partial",updated_at:now}).eq("id",job.bulk_batch_id).eq("user_id",uid));
          }
        }
      }
      const queuedRecipients:any[] = [];
      for (let offset=0;;offset+=1000) {
        const { data: queuedPage, error: queuedError } = await supabase.from("money_sender_bulk_recipients")
          .select("id,batch_id").eq("user_id",uid).eq("status","queued")
          .order("created_at").range(offset,offset+999);
        if (queuedError) throw queuedError;
        queuedRecipients.push(...(queuedPage || []));
        if (!queuedPage || queuedPage.length < 1000) break;
      }
      if (queuedRecipients.length) {
        const { error: cancelQueuedError } = await supabase.from("money_sender_bulk_recipients")
          .update({status:"cancelled",updated_at:now}).eq("user_id",uid).eq("status","queued");
        if (cancelQueuedError) throw cancelQueuedError;
      }
      const batchIds = [...new Set((queuedRecipients || []).map((row:any)=>row.batch_id))];
      for (const batchId of batchIds) {
        const { data: batch, error: batchReadError } = await supabase.from("money_sender_bulk_batches")
          .select("status").eq("id",batchId).eq("user_id",uid).maybeSingle();
        if (batchReadError) throw batchReadError;
        if (batch && !["completed","unknown","cancelled"].includes(batch.status)) {
          const batchStatus = batch.status === "queued" ? "cancelled" : "partial";
          const { error: batchUpdateError } = await supabase.from("money_sender_bulk_batches")
            .update({status:batchStatus,updated_at:now}).eq("id",batchId).eq("user_id",uid);
          if (batchUpdateError) throw batchUpdateError;
        }
      }
      return json({
        cancelledChunks,queuedRecipients:queuedRecipients.length,waitingForInFlight,unresolvedJobs,
        message: waitingForInFlight || unresolvedJobs
          ? "All unsent pending chunks and queued bulk recipients were cancelled. Any provider request already in flight may finish, and uncertain results still need checking; completed chunks remain sent."
          : "Cancellation was requested for all pending chunks and queued bulk recipients. Any provider request already in flight may finish; completed chunks remain sent."
      });
    }

    if (action === "pause_transfer") {
      const jobId = String(input.transferId || "");
      const { data: job, error } = await supabase.from("money_sender_transfer_jobs").select("id,status").eq("id",jobId).eq("user_id",uid).maybeSingle();
      if (error) throw error;
      if (!job) return json({error:"Transfer record not found."},404);
      if (["completed","cancelled","failed","unknown"].includes(job.status)) return json({error:"This transfer cannot be paused in its current state.",status:job.status},409);
      if (job.status === "paused") return json({status:"paused",message:"Transfer is already paused."});
      // Only pause a job that is still running. A chunk may finish between the
      // read above and this write; never overwrite a completed/failed state.
      const { data: updated, error: updateError } = await supabase.from("money_sender_transfer_jobs")
        .update({status:"paused",updated_at:new Date().toISOString()})
        .eq("id",jobId).eq("user_id",uid).eq("status","running")
        .select("status").maybeSingle();
      if (updateError) throw updateError;
      if (!updated) return json({error:"The transfer state changed before it could be paused. Refresh its status.",status:"changed"},409);
      return json({status:updated.status,message:"Transfer paused. Any request already being processed will finish; no later chunks will be sent until you resume."});
    }

    if (action === "resume_transfer") {
      const jobId = String(input.transferId || "");
      const { data: job, error } = await supabase.from("money_sender_transfer_jobs").select("id,status,cancel_requested").eq("id",jobId).eq("user_id",uid).maybeSingle();
      if (error) throw error;
      if (!job) return json({error:"Transfer record not found."},404);
      if (job.status === "running") return json({status:"running",message:job.cancel_requested
        ? "Finishing the saved cancellation request. No new chunks will be sent."
        : "Saved transfer found. Checking its durable chunk status before continuing."});
      if (job.cancel_requested) return json({error:"This transfer has a cancellation request and cannot be resumed.",status:job.status},409);
      if (job.status !== "paused") return json({error:"Only a paused or interrupted running transfer can be resumed.",status:job.status},409);
      const { data: updated, error: updateError } = await supabase.from("money_sender_transfer_jobs").update({status:"running",updated_at:new Date().toISOString()}).eq("id",jobId).eq("user_id",uid).eq("status","paused").select("status").single();
      if (updateError) throw updateError;
      if (!updated) return json({error:"The transfer state changed. Refresh its status before continuing."},409);
      return json({status:updated.status,message:"Transfer resumed from its next uncompleted chunk."});
    }

    if (action === "cancel_transfer") {
      const jobId = String(input.transferId || "");
      const { data: job, error } = await supabase.from("money_sender_transfer_jobs")
        .select("id,status,cancel_requested,chunk_count,bulk_batch_id,bulk_recipient_id").eq("id",jobId).eq("user_id",uid).maybeSingle();
      if (error) throw error;
      if (!job) return json({error:"Transfer record not found."},404);
      if (job.status === "completed" || job.status === "cancelled" || job.status === "failed")
        return json({error:"This transfer is already finished.",status:job.status},409);
      const now = new Date().toISOString();
      const { error: cancelChunksError } = await supabase.from("money_sender_transfer_chunks")
        .update({status:"cancelled",updated_at:now}).eq("job_id",jobId).eq("status","pending");
      if (cancelChunksError) throw cancelChunksError;
      const { data: inFlight, error: inFlightError } = await supabase.from("money_sender_transfer_chunks")
        .select("id").eq("job_id",jobId).eq("status","processing").limit(1);
      if (inFlightError) throw inFlightError;
      const { data: durableChunks, error: durableError } = await supabase.from("money_sender_transfer_chunks")
        .select("status,amount").eq("job_id",jobId);
      if (durableError) throw durableError;
      const succeededChunks = (durableChunks || []).filter((chunk:any)=>chunk.status==="succeeded");
      const confirmed = succeededChunks.reduce((sum:number,chunk:any)=>sum+Number(chunk.amount || 0),0);
      const allSucceeded = (durableChunks || []).length === Number(job.chunk_count)
        && succeededChunks.length === Number(job.chunk_count);
      const hasUnknownChunk = (durableChunks || []).some((chunk:any)=>chunk.status==="unknown");
      const hasFailedChunk = (durableChunks || []).some((chunk:any)=>chunk.status==="failed");
      const nextStatus = allSucceeded ? "completed" : job.status === "unknown" || hasUnknownChunk ? "unknown" : inFlight?.length ? "running" : hasFailedChunk ? "failed" : "cancelled";
      // Cancellation can race with the provider response. Compare-and-set the
      // state read above so a stale cancellation cannot overwrite "completed".
      const { data: updatedJob, error: updateJobError } = await supabase.from("money_sender_transfer_jobs")
        .update({cancel_requested:true,status:nextStatus,confirmed_amount:String(confirmed),updated_at:now})
        .eq("id",jobId).eq("user_id",uid).eq("status",job.status).select("id,status").maybeSingle();
      if (updateJobError) throw updateJobError;
      if (!updatedJob) return json({error:"The transfer changed while cancellation was being processed. Refresh its receipt before taking another action.",status:"changed"},409);
      if (job.bulk_recipient_id && job.bulk_batch_id && nextStatus !== "running") {
        const recipientStatus = nextStatus === "unknown" ? "unknown" : nextStatus === "completed" ? "completed" : nextStatus === "failed" ? "failed" : "cancelled";
        await checkDbWrite(supabase.from("money_sender_bulk_recipients")
          .update({status:recipientStatus,confirmed_amount:String(confirmed),updated_at:now}).eq("id",job.bulk_recipient_id).eq("user_id",uid));
        if (nextStatus === "completed") {
          const { data: remaining, error: remainingError } = await supabase.from("money_sender_bulk_recipients")
            .select("id").eq("batch_id",job.bulk_batch_id).neq("status","completed");
          if (remainingError) throw remainingError;
          if (!remaining?.length) {
            await checkDbWrite(supabase.from("money_sender_bulk_batches")
              .update({status:"completed",updated_at:now}).eq("id",job.bulk_batch_id).eq("user_id",uid));
          } else {
            await checkDbWrite(supabase.from("money_sender_bulk_batches")
              .update({status:"partial",updated_at:now}).eq("id",job.bulk_batch_id).eq("user_id",uid));
          }
        } else {
          await checkDbWrite(supabase.from("money_sender_bulk_batches")
            .update({status:nextStatus==="unknown"?"unknown":"partial",updated_at:now}).eq("id",job.bulk_batch_id).eq("user_id",uid));
        }
      }
      return json({cancelRequested:true,status:nextStatus,confirmedAmount:String(confirmed),message:"Cancellation requested. Any provider request already in flight will be allowed to finish; no later chunks will be sent. Completed chunks remain sent."});
    }

    if (action === "process_transfer_chunk") {
      if (!cookie) return json({error:"Your LagosLife session on this device has expired. Reconnect before continuing this transfer."},401);
      const jobId = String(input.transferId || "");
      const pin = String(input.pin || "");
      if (pin && !/^\d{4,6}$/.test(pin)) return json({error:"Transaction PIN must contain 4 to 6 digits."},400);
      const lockToken = crypto.randomUUID();
      const { data: lockAcquired, error: lockError } = await supabase.rpc("acquire_money_sender_send_lock", { p_user_id: uid, p_token: lockToken });
      if (lockError) throw lockError;
      if (!lockAcquired) return json({error:"Another transfer from this LagosLife account is being processed. Please wait.",status:"busy"},409);
      try {
        const { data: job, error: jobError } = await supabase.from("money_sender_transfer_jobs")
          .select("*").eq("id",jobId).eq("user_id",uid).maybeSingle();
        if (jobError) throw jobError;
        if (!job) return json({error:"Transfer record not found."},404);
        if (job.status === "completed" || job.status === "cancelled" || job.status === "unknown" || job.status === "paused")
          return json({job,status:job.status,done:true});
        if (job.cancel_requested) {
          const { data: uncertainChunks, error: uncertainError } = await supabase.from("money_sender_transfer_chunks")
            .select("id,status").eq("job_id",jobId).in("status",["processing","unknown"]).limit(1);
          if (uncertainError) throw uncertainError;
          if (uncertainChunks?.length) {
            if (uncertainChunks[0].status === "processing") {
              await checkDbWrite(supabase.from("money_sender_transfer_chunks")
                .update({status:"unknown",provider_response:{message:"Cancellation was requested while this provider request was in flight. Its outcome must be checked before any further transfer."},updated_at:new Date().toISOString()})
                .eq("id",uncertainChunks[0].id).eq("status","processing"));
            }
            await checkDbWrite(supabase.from("money_sender_transfer_chunks")
              .update({status:"cancelled",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","pending"));
            const { data: cancelConfirmedChunks, error: cancelConfirmedError } = await supabase.from("money_sender_transfer_chunks")
              .select("amount").eq("job_id",jobId).eq("status","succeeded");
            if (cancelConfirmedError) throw cancelConfirmedError;
            const confirmed = (cancelConfirmedChunks || []).reduce((sum:number,c:any)=>sum+Number(c.amount || 0),0);
            const { data: unresolvedJob, error: unresolvedJobError } = await supabase.from("money_sender_transfer_jobs")
              .update({status:"unknown",confirmed_amount:String(confirmed),updated_at:new Date().toISOString()}).eq("id",jobId).eq("user_id",uid).select("*").single();
            if (unresolvedJobError) throw unresolvedJobError;
            if (job.bulk_recipient_id && job.bulk_batch_id) {
              await checkDbWrite(supabase.from("money_sender_bulk_recipients")
                .update({status:"unknown",confirmed_amount:String(confirmed),updated_at:new Date().toISOString()}).eq("id",job.bulk_recipient_id).eq("user_id",uid));
              await checkDbWrite(supabase.from("money_sender_bulk_batches")
                .update({status:"unknown",updated_at:new Date().toISOString()}).eq("id",job.bulk_batch_id).eq("user_id",uid));
            }
            return json({job:unresolvedJob,status:"unknown",done:true,error:"Cancellation was requested, but a provider request has an uncertain outcome. Check the LagosLife wallet/ledger before any further transfer."},409);
          }
          const { data: finalChunks, error: finalChunksError } = await supabase.from("money_sender_transfer_chunks")
            .select("status,amount").eq("job_id",jobId);
          if (finalChunksError) throw finalChunksError;
          const succeededChunks = (finalChunks || []).filter((c:any)=>c.status==="succeeded");
          const confirmed = succeededChunks.reduce((sum:number,c:any)=>sum+Number(c.amount || 0),0);
          const allSucceeded = (finalChunks || []).length === Number(job.chunk_count)
            && succeededChunks.length === Number(job.chunk_count);
          const hasFailedChunk = (finalChunks || []).some((chunk:any)=>chunk.status==="failed");
          await checkDbWrite(supabase.from("money_sender_transfer_chunks")
            .update({status:"cancelled",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","pending"));
          const finalStatus = allSucceeded ? "completed" : hasFailedChunk ? "failed" : "cancelled";
          const { data: refreshed, error: refreshError } = await supabase.from("money_sender_transfer_jobs")
            .update({status:finalStatus,confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
            .eq("id",jobId).eq("user_id",uid).select("*").single();
          if (refreshError) throw refreshError;
          if (refreshed.bulk_recipient_id && refreshed.bulk_batch_id) {
            await checkDbWrite(supabase.from("money_sender_bulk_recipients")
              .update({status:finalStatus,confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
              .eq("id",refreshed.bulk_recipient_id).eq("user_id",uid));
            if (finalStatus === "completed") {
              const { data: remaining, error: remainingError } = await supabase.from("money_sender_bulk_recipients")
                .select("id").eq("batch_id",refreshed.bulk_batch_id).neq("status","completed");
              if (remainingError) throw remainingError;
              await checkDbWrite(supabase.from("money_sender_bulk_batches")
                .update({status:remaining?.length ? "partial" : "completed",updated_at:new Date().toISOString()})
                .eq("id",refreshed.bulk_batch_id).eq("user_id",uid));
            } else {
              await checkDbWrite(supabase.from("money_sender_bulk_batches")
                .update({status:"partial",updated_at:new Date().toISOString()})
                .eq("id",refreshed.bulk_batch_id).eq("user_id",uid));
            }
          }
          return json({job:refreshed,status:finalStatus,done:true});
        }

        const { data: blockedLegacy, error: blockedError } = await supabase.from("money_sender_transfers")
          .select("id,status").eq("user_id",uid).in("status",["pending","processing","unknown"]).limit(1);
        if (blockedError) throw blockedError;
        if (blockedLegacy?.length) return json({error:"A previous single transfer needs to be resolved first.",status:blockedLegacy[0].status},409);

        let { data: chunks, error: chunksError } = await supabase.from("money_sender_transfer_chunks")
          .select("*").eq("job_id",jobId).order("chunk_index");
        if (chunksError) throw chunksError;
        // Recover legacy Money Guard responses that older code incorrectly marked failed.
        const legacyGuardChunk = (chunks || []).find((c:any)=>c.status==="failed" && c.provider_response?.code==="money_guard_confirm");
        if (job.status === "failed" && legacyGuardChunk) {
          if (input.confirmMoneyGuard !== true) {
            return json({requiresMoneyGuardConfirmation:true,status:"awaiting_confirmation",job,chunks:chunks || [],message:"LagosLife's safety warning is awaiting your confirmation. Review the recipient and amount before continuing."});
          }
          await checkDbWrite(supabase.from("money_sender_transfer_chunks")
            .update({status:"pending",updated_at:new Date().toISOString()}).eq("id",legacyGuardChunk.id).eq("status","failed"));
          await checkDbWrite(supabase.from("money_sender_transfer_chunks")
            .update({status:"pending",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","cancelled").gt("chunk_index",legacyGuardChunk.chunk_index));
          await checkDbWrite(supabase.from("money_sender_transfer_jobs")
            .update({status:"running",updated_at:new Date().toISOString()}).eq("id",jobId).eq("user_id",uid).eq("status","failed"));
          const refreshed = await supabase.from("money_sender_transfer_chunks").select("*").eq("job_id",jobId).order("chunk_index");
          if (refreshed.error) throw refreshed.error;
          chunks = refreshed.data || [];
        } else if (job.status === "failed") {
          return json({job,status:"failed",done:true});
        }
        const confirmedFromDurableChunks = (chunks || []).filter((c:any)=>c.status==="succeeded")
          .reduce((sum:number,c:any)=>sum+Number(c.amount || 0),0);
        const unresolved = (chunks || []).find((c:any)=>c.status==="processing" || c.status==="unknown");
        if (unresolved) {
          if (unresolved.status === "processing") {
            await checkDbWrite(supabase.from("money_sender_transfer_chunks").update({status:"unknown",updated_at:new Date().toISOString(),provider_response:{message:"A prior request did not reach a confirmed response. Do not resend this chunk."}}).eq("id",unresolved.id).eq("status","processing"));
          }
          await checkDbWrite(supabase.from("money_sender_transfer_chunks")
            .update({status:"cancelled",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","pending"));
          await checkDbWrite(supabase.from("money_sender_transfer_jobs")
            .update({status:"unknown",confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()}).eq("id",jobId));
          if (job.bulk_recipient_id && job.bulk_batch_id) {
            await checkDbWrite(supabase.from("money_sender_bulk_recipients")
              .update({status:"unknown",confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()})
              .eq("id",job.bulk_recipient_id).eq("user_id",uid));
            await checkDbWrite(supabase.from("money_sender_bulk_batches")
              .update({status:"unknown",updated_at:new Date().toISOString()}).eq("id",job.bulk_batch_id).eq("user_id",uid));
          }
          return json({error:"A chunk has an uncertain result. Do not retry it or start another transfer until its LagosLife wallet/ledger result is checked.",status:"unknown",done:true},409);
        }
        const stoppedChunk = (chunks || []).find((c:any)=>c.status==="failed" || c.status==="cancelled");
        if (stoppedChunk) {
          const stopStatus = (chunks || []).some((c:any)=>c.status==="failed") ? "failed" : "cancelled";
          const confirmed = (chunks || []).filter((c:any)=>c.status==="succeeded")
            .reduce((sum:number,c:any)=>sum+Number(c.amount || 0),0);
          await checkDbWrite(supabase.from("money_sender_transfer_chunks")
            .update({status:"cancelled",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","pending"));
          const { data: stoppedJob, error: stoppedJobError } = await supabase.from("money_sender_transfer_jobs")
            .update({status:stopStatus,confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
            .eq("id",jobId).eq("user_id",uid).select("*").single();
          if (stoppedJobError) throw stoppedJobError;
          if (stoppedJob.bulk_recipient_id && stoppedJob.bulk_batch_id) {
            await checkDbWrite(supabase.from("money_sender_bulk_recipients")
              .update({status:stopStatus,confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
              .eq("id",stoppedJob.bulk_recipient_id).eq("user_id",uid));
            await checkDbWrite(supabase.from("money_sender_bulk_batches")
              .update({status:"partial",updated_at:new Date().toISOString()})
              .eq("id",stoppedJob.bulk_batch_id).eq("user_id",uid));
          }
          return json({job:stoppedJob,status:stopStatus,done:true});
        }
        const next = (chunks || []).find((c:any)=>c.status==="pending");
        if (next?.provider_response?.code === "money_guard_confirm" && input.confirmMoneyGuard !== true) {
          return json({requiresMoneyGuardConfirmation:true,status:"awaiting_confirmation",job,chunks:chunks || [],message:"LagosLife asks you to confirm its safety warning. Review the recipient and amount, then press the confirmation button to send this same transfer."});
        }
        if (input.confirmMoneyGuard === true && next?.provider_response?.code !== "money_guard_confirm") {
          return json({error:"There is no pending LagosLife safety confirmation for this transfer.",status:job.status},409);
        }
        if (!next) {
          // Reconcile only from durable chunk rows. Never infer completion merely
          // because there is no pending chunk: a prior failure/cancellation or a
          // missing row must remain visible and must never be treated as paid.
          const succeededChunks = (chunks || []).filter((c:any)=>c.status==="succeeded");
          const confirmed = succeededChunks.reduce((sum:number,c:any)=>sum+Number(c.amount || 0),0);
          const hasFailed = (chunks || []).some((c:any)=>c.status==="failed");
          const hasCancelled = (chunks || []).some((c:any)=>c.status==="cancelled");
          const allSucceeded = (chunks || []).length === Number(job.chunk_count)
            && succeededChunks.length === Number(job.chunk_count);
          const finalStatus = hasFailed ? "failed" : hasCancelled ? "cancelled" : allSucceeded ? "completed" : "unknown";
          const { data: finished, error: finishError } = await supabase.from("money_sender_transfer_jobs")
            .update({status:finalStatus,confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
            .eq("id",jobId).eq("user_id",uid).select("*").single();
          if (finishError) throw finishError;
          if (finished.bulk_recipient_id && finished.bulk_batch_id) {
            const { error: recipientError } = await supabase.from("money_sender_bulk_recipients")
              .update({status:finalStatus,confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
              .eq("id",finished.bulk_recipient_id).eq("user_id",uid);
            if (recipientError) throw recipientError;
            if (finalStatus === "completed") {
              const { data: remaining, error: remainingError } = await supabase.from("money_sender_bulk_recipients")
                .select("id").eq("batch_id",finished.bulk_batch_id).neq("status","completed");
              if (remainingError) throw remainingError;
              if (!remaining?.length) {
                const { error: batchError } = await supabase.from("money_sender_bulk_batches")
                  .update({status:"completed",updated_at:new Date().toISOString()})
                  .eq("id",finished.bulk_batch_id).eq("user_id",uid);
                if (batchError) throw batchError;
              }
            } else {
              await checkDbWrite(supabase.from("money_sender_bulk_batches")
                .update({status:finalStatus==="unknown"?"unknown":"partial",updated_at:new Date().toISOString()})
                .eq("id",finished.bulk_batch_id).eq("user_id",uid));
            }
          }
          return json({job:finished,status:finalStatus,done:true});
        }

        const { data: lastChunk, error: lastChunkError } = await supabase.from("money_sender_transfer_chunks")
          .select("attempted_at").eq("user_id",uid).not("attempted_at","is",null).order("attempted_at",{ascending:false}).limit(1).maybeSingle();
        if (lastChunkError) throw lastChunkError;
        const { data: lastLegacy, error: lastLegacyError } = await supabase.from("money_sender_transfers")
          .select("created_at").eq("user_id",uid).order("created_at",{ascending:false}).limit(1).maybeSingle();
        if (lastLegacyError) throw lastLegacyError;
        const lastAttempt = Math.max(lastChunk?.attempted_at ? new Date(lastChunk.attempted_at).getTime() : 0,lastLegacy?.created_at ? new Date(lastLegacy.created_at).getTime() : 0);
        const elapsed = Date.now()-lastAttempt;
        const confirmingMoneyGuard = input.confirmMoneyGuard === true && next?.provider_response?.code === "money_guard_confirm";
        if (!confirmingMoneyGuard && lastAttempt && elapsed < COOLDOWN_MS) {
          const retryIn = Math.ceil((COOLDOWN_MS-elapsed)/1000);
          return json({error:"Please wait before the next chunk is sent.",retryIn,status:"cooldown",job},429);
        }

        const now = new Date().toISOString();
        const { data: markedChunk, error: markError } = await supabase.from("money_sender_transfer_chunks")
          .update({status:"processing",attempted_at:now,updated_at:now}).eq("id",next.id).eq("status","pending").select("id").maybeSingle();
        if (markError) throw markError;
        if (!markedChunk) {
          const { data: latestJob, error: latestJobError } = await supabase.from("money_sender_transfer_jobs")
            .select("*").eq("id",jobId).eq("user_id",uid).single();
          if (latestJobError) throw latestJobError;
          return json({job:latestJob,done:true});
        }
        let res: Response;
        try {
          res = await provider("/api/send",cookie,"POST",{to:job.recipient_player_id,amount:Number(next.amount),...(pin ? {pin,transactionPin:pin}: {})},{"idempotency-key":next.idempotency_key});
        } catch {
          await checkDbWrite(supabase.from("money_sender_transfer_chunks").update({status:"unknown",provider_response:{message:"Network outcome uncertain; do not retry this chunk."},updated_at:new Date().toISOString()}).eq("id",next.id));
          await checkDbWrite(supabase.from("money_sender_transfer_chunks")
            .update({status:"cancelled",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","pending"));
          await checkDbWrite(supabase.from("money_sender_transfer_jobs").update({status:"unknown",confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()}).eq("id",jobId));
          if (job.bulk_recipient_id && job.bulk_batch_id) {
            await checkDbWrite(supabase.from("money_sender_bulk_recipients")
              .update({status:"unknown",confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()})
              .eq("id",job.bulk_recipient_id).eq("user_id",uid));
            await checkDbWrite(supabase.from("money_sender_bulk_batches")
              .update({status:"unknown",updated_at:new Date().toISOString()}).eq("id",job.bulk_batch_id).eq("user_id",uid));
          }
          return json({error:"Connection interrupted while LagosLife processed this chunk. Its result is uncertain; do not resend it.",status:"unknown",done:true},503);
        }
        const data = await readJson(res);
        const requiresStep = /two-step|2fa|verification|challenge/i.test(String(data.error || data.message || ""));
        if (requiresStep) {
          await checkDbWrite(supabase.from("money_sender_transfer_chunks").update({status:"pending",provider_response:{message:"Additional LagosLife verification required."},updated_at:new Date().toISOString()}).eq("id",next.id));
          await checkDbWrite(supabase.from("money_sender_transfer_jobs").update({confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()}).eq("id",jobId));
          return json({error:"LagosLife requires an additional verification code before this chunk can continue.",requiresStepTwoFactor:true,retryIn:31},403);
        }
        if (res.status === 429) {
          const rawWait = Number(data.retryIn || data.wait || data.retryAfter || data.cooldown || 31);
          const retryIn = Math.max(31,rawWait > 0 ? Math.ceil(rawWait < 120 ? rawWait : rawWait/1000) : 31);
          await checkDbWrite(supabase.from("money_sender_transfer_chunks").update({status:"pending",provider_response:data,updated_at:new Date().toISOString()}).eq("id",next.id));
          await checkDbWrite(supabase.from("money_sender_transfer_jobs").update({confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()}).eq("id",jobId));
          return json({error:data.error || "LagosLife is rate limiting transfers.",retryIn,status:"cooldown",job},429);
        }
        if (res.ok && !data.error && data.success !== false) {
          const previouslyConfirmed = (chunks || []).filter((c:any)=>c.status==="succeeded")
            .reduce((sum:number,c:any)=>sum+Number(c.amount || 0),0);
          const confirmed = previouslyConfirmed + Number(next.amount);
          const isLast = Number(next.chunk_index) === Number(job.chunk_count);
          const { error: successChunkError } = await supabase.from("money_sender_transfer_chunks")
            .update({status:"succeeded",provider_response:data,completed_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",next.id);
          if (successChunkError) throw successChunkError;
          const { data: latestJob, error: latestError } = await supabase.from("money_sender_transfer_jobs")
            .select("cancel_requested").eq("id",jobId).eq("user_id",uid).single();
          if (latestError) throw latestError;
          const cancelled = Boolean(latestJob.cancel_requested);
          const { data: currentJob, error: currentJobError } = await supabase.from("money_sender_transfer_jobs").select("status").eq("id",jobId).eq("user_id",uid).single();
          if (currentJobError) throw currentJobError;
          const paused = !cancelled && !isLast && currentJob.status === "paused";
          if (cancelled) {
            const { error: cancelPendingError } = await supabase.from("money_sender_transfer_chunks")
              .update({status:"cancelled",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","pending");
            if (cancelPendingError) throw cancelPendingError;
          }
          const nextStatus = isLast ? "completed" : cancelled ? "cancelled" : paused ? "paused" : "running";
          const { data: updatedJob, error: updateError } = await supabase.from("money_sender_transfer_jobs")
            .update({confirmed_amount:String(confirmed),status:nextStatus,updated_at:new Date().toISOString()})
            .eq("id",jobId).eq("user_id",uid).eq("status",currentJob.status).select("*").maybeSingle();
          if (updateError) throw updateError;
          let finalJob = updatedJob;
          if (!finalJob) {
            // Pause/cancel may have changed the job after the status read above.
            // Preserve that newer state while still recording the confirmed payment.
            const { data: latestState, error: latestStateError } = await supabase.from("money_sender_transfer_jobs")
              .select("*").eq("id",jobId).eq("user_id",uid).single();
            if (latestStateError) throw latestStateError;
            const { data: accountedJob, error: accountingError } = await supabase.from("money_sender_transfer_jobs")
              .update({confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
              .eq("id",jobId).eq("user_id",uid).select("*").single();
            if (accountingError) throw accountingError;
            finalJob = accountedJob || latestState;
          }
          if (job.bulk_recipient_id && job.bulk_batch_id && (isLast || finalJob.status === "cancelled")) {
            const recipientStatus = isLast ? "completed" : "cancelled";
            await checkDbWrite(supabase.from("money_sender_bulk_recipients")
              .update({status:recipientStatus,confirmed_amount:String(confirmed),updated_at:new Date().toISOString()})
              .eq("id",job.bulk_recipient_id).eq("user_id",uid));
            if (isLast) {
              const { data: remaining, error: remainingError } = await supabase.from("money_sender_bulk_recipients")
                .select("id").eq("batch_id",job.bulk_batch_id).neq("status","completed");
              if (remainingError) throw remainingError;
              if (!remaining?.length) {
                await checkDbWrite(supabase.from("money_sender_bulk_batches")
                  .update({status:"completed",updated_at:new Date().toISOString()})
                  .eq("id",job.bulk_batch_id).eq("user_id",uid));
              }
            } else {
              await checkDbWrite(supabase.from("money_sender_bulk_batches")
                .update({status:"partial",updated_at:new Date().toISOString()})
                .eq("id",job.bulk_batch_id).eq("user_id",uid));
            }
          }
          const { data: updatedChunks, error: updatedChunksError } = await supabase.from("money_sender_transfer_chunks")
            .select("id,chunk_index,amount,status,attempted_at,completed_at").eq("job_id",jobId).order("chunk_index");
          if (updatedChunksError) throw updatedChunksError;
          return json({job:finalJob,chunks:updatedChunks || [],chunkSent:true,done:finalJob.status!=="running"});
        }
        const isExplicitNoSendGuard = data?.code === "money_guard_confirm";
        const isPinSetupMismatch = data?.code === "pin_setup" && Boolean(pin);
        if (isPinSetupMismatch) data.error = "LagosLife rejected the PIN sent by Money Sender and still reports PIN setup required. Your PIN was supplied to the provider; do not reset it or keep retrying. This failed chunk was not confirmed.";
        // This provider response is a pre-send safety gate. Keep the same chunk pending
        // and require a fresh, deliberate user click before repeating its exact request.
        if (isExplicitNoSendGuard) {
          await checkDbWrite(supabase.from("money_sender_transfer_chunks")
            .update({status:"pending",provider_response:data,updated_at:new Date().toISOString()})
            .eq("id",next.id).eq("status","processing"));
          const { data: waitingJob, error: waitingJobError } = await supabase.from("money_sender_transfer_jobs")
            .update({status:"running",confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()})
            .eq("id",jobId).eq("user_id",uid).select("*").single();
          if (waitingJobError) throw waitingJobError;
          const { data: waitingChunks, error: waitingChunksError } = await supabase.from("money_sender_transfer_chunks")
            .select("id,chunk_index,amount,status,attempted_at,completed_at,provider_response").eq("job_id",jobId).order("chunk_index");
          if (waitingChunksError) throw waitingChunksError;
          return json({requiresMoneyGuardConfirmation:true,status:"awaiting_confirmation",job:waitingJob,chunks:waitingChunks || [],message:"LagosLife requires you to confirm its safety warning. Press the confirmation button only if you still want to send this exact amount to this recipient."});
        }
        const finalStatus = uncertainProviderStatus(res.status) ? "unknown" : "failed";
        const { error: failedChunkError } = await supabase.from("money_sender_transfer_chunks")
          .update({status:finalStatus,provider_response:data,updated_at:new Date().toISOString()}).eq("id",next.id);
        if (failedChunkError) throw failedChunkError;
        await checkDbWrite(supabase.from("money_sender_transfer_chunks")
          .update({status:"cancelled",updated_at:new Date().toISOString()}).eq("job_id",jobId).eq("status","pending"));
        const { error: failedJobError } = await supabase.from("money_sender_transfer_jobs")
          .update({status:finalStatus,confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()}).eq("id",jobId);
        if (failedJobError) throw failedJobError;
        if (job.bulk_recipient_id && job.bulk_batch_id) {
          const { error: recipientError } = await supabase.from("money_sender_bulk_recipients")
            .update({status:finalStatus,confirmed_amount:String(confirmedFromDurableChunks),updated_at:new Date().toISOString()})
            .eq("id",job.bulk_recipient_id).eq("user_id",uid);
          if (recipientError) throw recipientError;
          const { error: batchError } = await supabase.from("money_sender_bulk_batches")
            .update({status:finalStatus==="unknown"?"unknown":"partial",updated_at:new Date().toISOString()})
            .eq("id",job.bulk_batch_id).eq("user_id",uid);
          if (batchError) throw batchError;
        }
        return json({error:data.error || "LagosLife did not confirm this chunk.",status:finalStatus,done:true},res.status);
      } finally {
        const { error: releaseError } = await supabase.rpc("release_money_sender_send_lock", { p_user_id: uid, p_token: lockToken });
        if (releaseError) console.error("Could not release Money Sender send lock", releaseError.message);
      }
    }

    if (action === "send") {
      const { data: activeJobs, error: activeJobsError } = await supabase.from("money_sender_transfer_jobs")
        .select("id,status").eq("user_id",uid).in("status",["running","paused","unknown"]).limit(1);
      if (activeJobsError) throw activeJobsError;
      if (activeJobs?.length) return json({error:"A chunked transfer is already active or awaiting a safety check.",transferId:activeJobs[0].id,status:activeJobs[0].status},409);
      const recipientId = String(input.recipientId || "");
      let recipientUsername = String(input.recipientUsername || "").trim().replace(/^@/,"");
      const amount = Number(input.amount);
      const pin = String(input.pin || "");
      if (!/^[a-f0-9]{20}$/i.test(recipientId) || !recipientUsername || recipientUsername.length>40) return json({error:"Verify a valid recipient before sending."},400);
      if (!Number.isSafeInteger(amount) || amount <= 0) return json({error:"Enter a whole-number transfer amount."},400);
      if (amount > MAX_CHUNK) return json({error:"This LagosLife single-request amount exceeds the 100B provider request limit. Use the chunked transfer flow for larger amounts."},400);
      if (pin && !/^\d{4,6}$/.test(pin)) return json({error:"Transaction PIN must contain 4 to 6 digits."},400);
      const recipientLookup = await provider("/api/players?q="+encodeURIComponent(recipientUsername),cookie);
      const recipientPayload = await readJson(recipientLookup);
      if (!recipientLookup.ok) return json({error:recipientPayload.error || "Could not re-verify the recipient with LagosLife."},recipientLookup.status);
      const verifiedMatch = (recipientPayload.players || []).find((p:any)=>String(p.username||"").toLowerCase()===recipientUsername.toLowerCase());
      if (!verifiedMatch?.id || String(verifiedMatch.id).toLowerCase()!==recipientId.toLowerCase())
        return json({error:"The saved recipient no longer matches LagosLife. Check the original transfer before continuing."},409);
      recipientUsername = String(verifiedMatch.username);

      const lockToken = crypto.randomUUID();
      const { data: lockAcquired, error: lockError } = await supabase.rpc("acquire_money_sender_send_lock", { p_user_id: uid, p_token: lockToken });
      if (lockError) throw lockError;
      if (!lockAcquired) return json({error:"Another transfer from this LagosLife account is being processed. Wait for it to finish before starting another."},409);
      try {
        // Recheck chunked jobs after acquiring the account-wide lock. The earlier
        // preflight check alone can race with a job created on another request.
        const { data: lockedActiveJobs, error: lockedJobsError } = await supabase.from("money_sender_transfer_jobs")
          .select("id,status").eq("user_id",uid).in("status",["running","paused","unknown"]).limit(1);
        if (lockedJobsError) throw lockedJobsError;
        if (lockedActiveJobs?.length) return json({error:"A chunked transfer is already active or awaiting review. Resolve it before starting a separate transfer.",transferId:lockedActiveJobs[0].id,status:lockedActiveJobs[0].status},409);
        const { data: activeTxs, error: activeTxError } = await supabase.from("money_sender_transfers").select("id,idempotency_key,status,created_at,recipient_player_id,amount").eq("user_id",uid).in("status",["pending","unknown","processing"]).order("created_at",{ascending:false});
        if (activeTxError) throw activeTxError;
        const txMatch = (activeTxs || []).find((item: any) => item.recipient_player_id === recipientId && String(item.amount) === String(amount));
        let tx: { id: string; idempotency_key: string; status: string; created_at: string } | null = txMatch || null;
        const unresolved = (activeTxs || [])[0];
        if (unresolved && (unresolved.status === "unknown" || unresolved.status === "processing"))
          return json({error:"A previous transfer is still processing or has an uncertain result. Check your LagosLife wallet and resolve that transfer before sending anything else. This prevents duplicate payments.",status:unresolved.status,transferId:unresolved.id},409);
        if (unresolved?.status === "pending" && (!tx || unresolved.id !== tx.id))
          return json({error:"A previous transfer is waiting for verification or retry. Complete that same transfer before starting another.",status:"pending",transferId:unresolved.id},409);
  
        // A pending record is a retry of the same idempotent transaction, not a new send.
        if (!tx) {
          const last = await supabase.from("money_sender_transfers").select("created_at").eq("user_id",uid).order("created_at",{ascending:false}).limit(1).maybeSingle();
          if (last.error) throw last.error;
          if (last.data && Date.now()-new Date(last.data.created_at).getTime() < COOLDOWN_MS)
            return json({error:"Please wait 30.5 seconds between transfers from this LagosLife account.",retryIn:Math.ceil((COOLDOWN_MS-(Date.now()-new Date(last.data.created_at).getTime()))/1000)},429);
        }
        if (!tx) {
          const idempotencyKey = crypto.randomUUID();
          const { data: created, error: txError } = await supabase.from("money_sender_transfers").insert({
            user_id:uid,recipient_username:recipientUsername,recipient_player_id:recipientId,
            amount:String(amount),status:"processing",idempotency_key:idempotencyKey,
          }).select("id,idempotency_key,status,created_at").single();
          if (txError) throw txError;
          tx = created;
        } else {
          await checkDbWrite(supabase.from("money_sender_transfers").update({status:"processing",updated_at:new Date().toISOString()}).eq("id",tx.id));
        }
  
        if (!tx) throw new Error("Could not create or load the transfer record safely.");
  
        let res: Response;
        try {
          res = await provider("/api/send",cookie,"POST",{to:recipientId,amount,...(pin ? {pin}: {})},{"idempotency-key":tx.idempotency_key});
        } catch {
          await checkDbWrite(supabase.from("money_sender_transfers").update({status:"unknown",provider_response:{message:"Network outcome uncertain; do not retry as a new transfer."},updated_at:new Date().toISOString()}).eq("id",tx.id));
          return json({sent:false,transferId:tx.id,status:"unknown",error:"The connection was interrupted while LagosLife was processing this transfer. Its result is uncertain. Check your LagosLife wallet and contact support; do not send again yet."},503);
        }
        const data = await readJson(res);
        const requiresStep = /two-step|2fa|verification|challenge/i.test(String(data.error || data.message || ""));
        if (requiresStep) {
          await checkDbWrite(supabase.from("money_sender_transfers").update({status:"pending",provider_response:{message:"Additional LagosLife verification required."},updated_at:new Date().toISOString()}).eq("id",tx.id));
          return json({sent:false,requiresStepTwoFactor:true,transferId:tx.id,error:"LagosLife requires an additional verification code before this transfer can continue."},403);
        }
        if (res.status === 429) {
          const rawWait = Number(data.retryIn || data.wait || data.retryAfter || data.cooldown || 31);
          const retryIn = rawWait > 0 ? Math.ceil(rawWait < 120 ? rawWait : rawWait / 1000) : 31;
          await checkDbWrite(supabase.from("money_sender_transfers").update({status:"pending",provider_response:data,updated_at:new Date().toISOString()}).eq("id",tx.id));
          return json({sent:false,transferId:tx.id,retryIn:Math.max(31,retryIn),error:data.error || "LagosLife is rate limiting transfers. Wait before retrying."},429);
        }
        const status = res.ok && !data.error && data.success !== false ? "succeeded" : (uncertainProviderStatus(res.status) ? "unknown" : "failed");
        await checkDbWrite(supabase.from("money_sender_transfers").update({status,provider_response:data,updated_at:new Date().toISOString()}).eq("id",tx.id));
        if (status === "succeeded") return json({sent:true,transferId:tx.id,amount,recipientUsername});
        return json({sent:false,transferId:tx.id,error:data.error || "LagosLife did not confirm this transfer.",status},res.status);
      } finally {
        const { error: releaseError } = await supabase.rpc("release_money_sender_send_lock", { p_user_id: uid, p_token: lockToken });
        if (releaseError) console.error("Could not release Money Sender send lock", releaseError.message);
      }
    }

    if (action === "create_schedule") {
      const cookie = await cookieFor(uid,deviceId);
      if (!cookie) return json({error:"Connect your LagosLife account on this device before creating a schedule."},401);
      const providerSession = await provider("/api/auth/me",cookie);
      const providerMe = await readJson(providerSession);
      if (!providerSession.ok || !providerMe.user)
        return json({error:"Your LagosLife session has expired. Reconnect before saving this schedule."},401);

      const frequency = String(input.frequency || "");
      if (!["once","daily","weekly","monthly"].includes(frequency))
        return json({error:"Choose one-time, daily, weekly or monthly scheduling."},400);
      const amount = Number(input.amountEach);
      if (!Number.isSafeInteger(amount) || amount <= 0)
        return json({error:"Enter a valid positive whole-number amount per recipient."},400);
      const usernames = Array.isArray(input.usernames)
        ? input.usernames.map((x:any)=>String(x).trim().replace(/^@/,"")).filter(Boolean)
        : [];
      if (!usernames.length || usernames.length > 100)
        return json({error:"Enter between 1 and 100 recipient usernames."},400);
      if (usernames.some((name:string)=>name.length > 40))
        return json({error:"Each username must be 40 characters or fewer."},400);
      if (new Set(usernames.map((x:string)=>x.toLowerCase())).size !== usernames.length)
        return json({error:"Remove duplicate usernames before saving the schedule."},400);
      const chunksPerRecipient = Math.ceil(amount / MAX_CHUNK);
      if (!Number.isSafeInteger(amount * usernames.length) || chunksPerRecipient > MAX_CHUNKS_PER_TRANSFER
          || chunksPerRecipient * usernames.length > MAX_CHUNKS_PER_BULK_BATCH)
        return json({error:"This schedule exceeds the safe per-run payment limit. Reduce the amount or recipient count."},400);

      const startAt = new Date(String(input.startAt || ""));
      if (!Number.isFinite(startAt.getTime()) || startAt.getTime() <= Date.now())
        return json({error:"Choose a future start date and time in Nigeria time (WAT)."},400);
      if (startAt.getTime() > Date.now() + 2*365*24*60*60*1000)
        return json({error:"Schedules can start no more than two years ahead."},400);
      const scheduleTime = String(input.scheduleTime || "");
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduleTime))
        return json({error:"Choose a valid schedule time."},400);
      const watTime = new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Lagos",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(startAt);
      if (watTime !== scheduleTime)
        return json({error:"The start date and time must match the selected Nigeria time (WAT)."},400);

      const dayParts = new Intl.DateTimeFormat("en-US",{timeZone:"Africa/Lagos",weekday:"short",day:"2-digit"}).formatToParts(startAt);
      const weekdayName = dayParts.find((p:any)=>p.type==="weekday")?.value;
      const dayOfMonth = Number(dayParts.find((p:any)=>p.type==="day")?.value);
      const weekdays:Record<string,number> = {Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
      const weekdayIndex = weekdayName ? weekdays[weekdayName] : undefined;
      const dayOfWeek = frequency === "weekly" ? Number(input.dayOfWeek) : null;
      const monthlyDay = frequency === "monthly" ? Number(input.dayOfMonth) : null;
      if (frequency === "weekly" && (dayOfWeek === null || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 || weekdayIndex === undefined || dayOfWeek !== weekdayIndex))
        return json({error:"The first scheduled date must fall on the selected weekday."},400);
      if (frequency === "monthly" && (monthlyDay === null || !Number.isInteger(monthlyDay) || monthlyDay < 1 || monthlyDay > 28 || monthlyDay !== dayOfMonth))
        return json({error:"Choose a monthly day from 1 to 28 and make the first date match it."},400);
      const endAt = input.endAt ? new Date(String(input.endAt)) : null;
      if (endAt && (!Number.isFinite(endAt.getTime()) || endAt.getTime() < startAt.getTime()))
        return json({error:"The end date cannot be earlier than the first scheduled run."},400);

      const resolved:any[] = [];
      for (const username of usernames) {
        const lookup = await provider("/api/players?q="+encodeURIComponent(username),cookie);
        const payload = await readJson(lookup);
        if (!lookup.ok) return json({error:payload.error || "Could not verify @"+username+" with LagosLife. No schedule was saved."},lookup.status);
        const match = (payload.players || []).find((p:any)=>String(p.username||"").toLowerCase()===username.toLowerCase());
        if (!match?.id) return json({error:"LagosLife player @"+username+" was not found. No schedule was saved."},404);
        resolved.push({user_id:uid,recipient_username:String(match.username),recipient_player_id:String(match.id),amount:String(amount),sort_order:resolved.length+1});
      }

      const {data:schedule,error:scheduleError} = await supabase.from("money_sender_schedules").insert({
        user_id:uid,device_id:deviceId,frequency,timezone:"Africa/Lagos",schedule_time:scheduleTime+":00",
        day_of_week:dayOfWeek,day_of_month:monthlyDay,start_at:startAt.toISOString(),
        end_at:endAt ? endAt.toISOString() : null,next_run_at:startAt.toISOString(),
        amount_each:String(amount),total_per_run:String(amount*resolved.length),recipient_count:resolved.length,
        status:"draft",enabled:false,execution_mode:"manual_hold"
      }).select("*").single();
      if (scheduleError) throw scheduleError;
      const recipientRows = resolved.map((row:any)=>({...row,schedule_id:schedule.id}));
      const {data:recipients,error:recipientError} = await supabase.from("money_sender_schedule_recipients").insert(recipientRows).select("*");
      if (recipientError) {
        await checkDbWrite(supabase.from("money_sender_schedules").delete().eq("id",schedule.id).eq("user_id",uid));
        throw recipientError;
      }
      return json({schedule,recipients:recipients || [],automaticExecutionEnabled:false,
        message:"Schedule saved as a draft. Automatic execution is not enabled yet; no payments will be sent by this schedule."});
    }

    if (action === "list_schedules") {
      // Recover a run-claim that crashed before a bulk receipt was created.
      // A linked batch is never reset here because it may already contain payments.
      await checkDbWrite(supabase.from("money_sender_schedule_runs")
        .update({status:"queued",started_at:null,last_error:null,updated_at:new Date().toISOString()})
        .eq("user_id",uid).eq("status","running").is("bulk_batch_id",null)
        .lt("started_at",new Date(Date.now()-5*60_000).toISOString()));
      const {data:schedules,error:schedulesError} = await supabase.from("money_sender_schedules")
        .select("*").eq("user_id",uid).order("created_at",{ascending:false}).limit(25);
      if (schedulesError) throw schedulesError;
      const ids = (schedules || []).map((s:any)=>s.id);
      if (!ids.length) return json({schedules:[],recipients:[],runs:[],runRecipients:[],automaticExecutionEnabled:false});
      // Each schedule is capped at 100 recipients. Fetch separately so the
      // platform's default 1,000-row API limit cannot truncate saved schedules.
      const recipientPages = await Promise.all(ids.map(scheduleId =>
        supabase.from("money_sender_schedule_recipients").select("*")
          .eq("user_id",uid).eq("schedule_id",scheduleId).order("sort_order")
      ));
      const recipients:any[] = [];
      for (const page of recipientPages) {
        if (page.error) throw page.error;
        recipients.push(...(page.data || []));
      }
      const {data:runs,error:runsError}=await supabase.from("money_sender_schedule_runs").select("*").eq("user_id",uid).in("schedule_id",ids).order("scheduled_for",{ascending:false}).limit(25);
      if(runsError) throw runsError;
      const runIds=(runs||[]).map((r:any)=>r.id);
      const runRecipientPages=await Promise.all(runIds.map(runId=>supabase.from("money_sender_schedule_run_recipients").select("*").eq("user_id",uid).eq("run_id",runId).order("sort_order")));
      const runRecipients:any[]=[];
      for(const page of runRecipientPages){if(page.error) throw page.error; runRecipients.push(...(page.data||[]));}
      const bulkRecipientPages=await Promise.all((runs||[]).map((run:any)=>{
        const ids=runRecipients.filter((row:any)=>row.run_id===run.id && row.bulk_recipient_id).map((row:any)=>row.bulk_recipient_id);
        return ids.length ? supabase.from("money_sender_bulk_recipients").select("id,status,confirmed_amount").eq("user_id",uid).in("id",ids) : Promise.resolve({data:[],error:null});
      }));
      const bulkRowsForRuns:any[]=[];
      for(const page of bulkRecipientPages){if(page.error) throw page.error; bulkRowsForRuns.push(...(page.data||[]));}
      for(const row of runRecipients){
        const bulkRow=bulkRowsForRuns.find((item:any)=>item.id===row.bulk_recipient_id);
        if(!bulkRow) continue;
        const mapped=bulkRow.status==="completed"?"succeeded":(["queued","processing","failed","unknown","cancelled"].includes(bulkRow.status)?bulkRow.status:row.status);
        row.status=mapped;
        await checkDbWrite(supabase.from("money_sender_schedule_run_recipients").update({status:mapped,updated_at:new Date().toISOString()}).eq("id",row.id).eq("user_id",uid));
      }
      const linkedBatchIds=(runs||[]).map((run:any)=>run.bulk_batch_id).filter(Boolean);
      const {data:linkedBatches,error:linkedBatchesError}=linkedBatchIds.length
        ? await supabase.from("money_sender_bulk_batches").select("id,status").eq("user_id",uid).in("id",linkedBatchIds)
        : {data:[],error:null};
      if(linkedBatchesError) throw linkedBatchesError;
      for(const run of runs||[]){
        if(!run.bulk_batch_id) continue;
        const batch=(linkedBatches||[]).find((item:any)=>item.id===run.bulk_batch_id);
        const parent=(schedules||[]).find((item:any)=>item.id===run.schedule_id);
        const now=new Date().toISOString();
        if(batch?.status==="completed") {
          run.status="completed";
          const confirmed=runRecipients.filter((row:any)=>row.run_id===run.id && row.status==="succeeded").reduce((sum:number,row:any)=>sum+Number(row.amount||0),0);
          run.confirmed_total=String(confirmed);
          await checkDbWrite(supabase.from("money_sender_schedule_runs").update({status:"completed",confirmed_total:String(confirmed),completed_at:now,updated_at:now}).eq("id",run.id).eq("user_id",uid));
          if(parent && !parent.next_run_at){
            parent.status="completed"; parent.enabled=false;
            await checkDbWrite(supabase.from("money_sender_schedules").update({status:"completed",enabled:false,last_run_at:now,updated_at:now}).eq("id",parent.id).eq("user_id",uid));
          }
        } else if(batch?.status==="unknown") {
          run.status="unknown";
          if(parent){parent.status="needs_attention";parent.enabled=false;}
          await checkDbWrite(supabase.from("money_sender_schedule_runs").update({status:"unknown",last_error:"A payment outcome needs manual review.",updated_at:now}).eq("id",run.id).eq("user_id",uid));
          if(parent) await checkDbWrite(supabase.from("money_sender_schedules").update({status:"needs_attention",enabled:false,last_error:"A payment outcome needs manual review.",updated_at:now}).eq("id",parent.id).eq("user_id",uid));
        } else if(batch?.status==="partial" || batch?.status==="failed") {
          const linked=runRecipients.filter((row:any)=>row.run_id===run.id && row.bulk_recipient_id).map((row:any)=>bulkRowsForRuns.find((item:any)=>item.id===row.bulk_recipient_id)).filter(Boolean);
          const stillQueued=linked.some((row:any)=>["queued","processing"].includes(row.status));
          const hasUnknown=linked.some((row:any)=>row.status==="unknown");
          if(!stillQueued){
            run.status=hasUnknown?"unknown":"partial";
            if(parent){parent.status="needs_attention";parent.enabled=false;}
            await checkDbWrite(supabase.from("money_sender_schedule_runs").update({status:run.status,last_error:hasUnknown?"A payment outcome needs manual review.":"The batch ended before all scheduled recipients were confirmed.",updated_at:now}).eq("id",run.id).eq("user_id",uid));
            if(parent) await checkDbWrite(supabase.from("money_sender_schedules").update({status:"needs_attention",enabled:false,last_error:"Review the last scheduled payment run before resuming.",updated_at:now}).eq("id",parent.id).eq("user_id",uid));
          }
        }
      }
      return json({schedules,recipients,runs,runRecipients,automaticExecutionEnabled:false,manualConfirmationRequired:true});
    }

    if (action === "activate_schedule") {
      const scheduleId=String(input.scheduleId||"");
      const {data:schedule,error:scheduleError}=await supabase.from("money_sender_schedules").select("*").eq("id",scheduleId).eq("user_id",uid).maybeSingle();
      if(scheduleError) throw scheduleError;
      if(!schedule||schedule.status!=="draft"||schedule.enabled) return json({error:"Only a saved draft can be activated."},409);
      const currentCookie=await cookieFor(uid,deviceId);
      if(!currentCookie) return json({error:"Reconnect LagosLife on this device before activating the schedule."},401);
      const meRes=await provider("/api/auth/me",currentCookie); const meData=await readJson(meRes);
      if(!meRes.ok||!meData.user) return json({error:"Your LagosLife session has expired. Reconnect before activating this schedule."},401);
      const {data:activeJobs,error:jobsError}=await supabase.from("money_sender_transfer_jobs").select("id").eq("user_id",uid).in("status",["running","paused","unknown"]).limit(1);
      if(jobsError) throw jobsError;
      const {data:legacy,error:legacyError}=await supabase.from("money_sender_transfers").select("id,status").eq("user_id",uid).in("status",["pending","processing","unknown"]).limit(1);
      if(legacyError) throw legacyError;
      if(activeJobs?.length||legacy?.length) return json({error:"Resolve existing Money Sender transfers before activating Auto-Sprayer."},409);
      const {data:updated,error:updateError}=await supabase.from("money_sender_schedules").update({status:"active",enabled:true,execution_mode:"manual_hold",last_error:null,updated_at:new Date().toISOString()}).eq("id",scheduleId).eq("user_id",uid).eq("status","draft").select("*").single();
      if(updateError) throw updateError;
      return json({schedule:updated,message:"Schedule activated. When a run becomes due, it will wait for your review and explicit payment confirmation. No money is sent automatically."});
    }

    if (action === "pause_schedule") {
      const scheduleId=String(input.scheduleId||"");
      const {data:updated,error:updateError}=await supabase.from("money_sender_schedules").update({status:"paused",enabled:false,updated_at:new Date().toISOString()}).eq("id",scheduleId).eq("user_id",uid).eq("status","active").select("*").maybeSingle();
      if(updateError) throw updateError;
      if(!updated) return json({error:"This schedule is not currently active."},409);
      return json({schedule:updated,message:"Auto-Sprayer paused. No future due runs will be queued."});
    }

    if (action === "resume_schedule") {
      const scheduleId=String(input.scheduleId||"");
      const {data:schedule,error:scheduleError}=await supabase.from("money_sender_schedules").select("id,status,enabled").eq("id",scheduleId).eq("user_id",uid).maybeSingle();
      if(scheduleError) throw scheduleError;
      if(!schedule||!["paused","needs_attention"].includes(schedule.status)) return json({error:"This schedule is not paused."},409);
      const {data:activeJobs,error:jobsError}=await supabase.from("money_sender_transfer_jobs").select("id").eq("user_id",uid).in("status",["running","paused","unknown"]).limit(1);
      if(jobsError) throw jobsError;
      const {data:legacy,error:legacyError}=await supabase.from("money_sender_transfers").select("id").eq("user_id",uid).in("status",["pending","processing","unknown"]).limit(1);
      if(legacyError) throw legacyError;
      if(activeJobs?.length||legacy?.length) return json({error:"Resolve all pending or uncertain transfers before resuming this schedule."},409);
      const {data:updated,error:updateError}=await supabase.from("money_sender_schedules").update({status:"active",enabled:true,last_error:null,updated_at:new Date().toISOString()}).eq("id",scheduleId).eq("user_id",uid).select("*").single();
      if(updateError) throw updateError;
      return json({schedule:updated,message:"Auto-Sprayer resumed. Due runs still require your manual confirmation."});
    }

    if (action === "cancel_schedule") {
      const scheduleId = String(input.scheduleId || "");
      const {data:schedule,error:scheduleError} = await supabase.from("money_sender_schedules")
        .select("id,status,enabled").eq("id",scheduleId).eq("user_id",uid).maybeSingle();
      if (scheduleError) throw scheduleError;
      if (!schedule) return json({error:"Auto-Sprayer schedule not found."},404);
      if (schedule.status==="completed" || schedule.status==="cancelled") return json({error:"This schedule is already finished."},409);
      const {data:activeRuns,error:activeRunsError}=await supabase.from("money_sender_schedule_runs").select("id,status").eq("schedule_id",scheduleId).eq("user_id",uid).in("status",["running","unknown","paused"]).limit(1);
      if(activeRunsError) throw activeRunsError;
      if(activeRuns?.length) return json({error:"Resolve or review the current payment run before cancelling this schedule."},409);
      const {data:updated,error:updateError} = await supabase.from("money_sender_schedules")
        .update({status:"cancelled",enabled:false,updated_at:new Date().toISOString()})
        .eq("id",scheduleId).eq("user_id",uid).select("*").single();
      if (updateError) throw updateError;
      await checkDbWrite(supabase.from("money_sender_schedule_runs").update({status:"cancelled",updated_at:new Date().toISOString()}).eq("schedule_id",scheduleId).eq("user_id",uid).eq("status","queued"));
      return json({schedule:updated,message:"Schedule cancelled. Any unconfirmed due run was cancelled; completed payments remain in the receipt history."});
    }

    return json({error:"Unsupported Money Sender action."},400);
  } catch (e) {
    return json({error:e instanceof Error ? e.message : "Unexpected server error."},500);
  }
});
