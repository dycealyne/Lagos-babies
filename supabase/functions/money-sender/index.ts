/// <reference lib="deno.ns" />
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const BASE = "https://lagoslife.app";
const MAX_CHUNK = 100_000_000_000;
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
  return fetch(BASE + path, { method, headers, ...(body === undefined ? {} : { body:JSON.stringify(body) }), redirect:"manual" });
}
async function readJson(res: Response) {
  return await res.json().catch(() => ({}));
}
async function getSession(uid: string) {
  const { data, error } = await supabase.from("money_sender_sessions").select("*").eq("user_id", uid).maybeSingle();
  if (error) throw error;
  return data;
}
async function saveSession(uid: string, cookie: string, challenge?: { value:string; method?:string; to?:string }) {
  const row: Record<string,unknown> = {
    user_id:uid, encrypted_cookie:cookie ? await seal(cookie) : null,
    encrypted_challenge:challenge?.value ? await seal(challenge.value) : null,
    challenge_method:challenge?.method || null, challenge_to:challenge?.to || null,
    updated_at:new Date().toISOString(),
    expires_at:cookie ? new Date(Date.now() + 12*60*60*1000).toISOString() : null,
  };
  const { error } = await supabase.from("money_sender_sessions").upsert(row, { onConflict:"user_id" });
  if (error) throw error;
}
async function cookieFor(uid:string) {
  const s = await getSession(uid);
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

    if (action === "login") {
      const username = String(input.username || "").trim();
      const password = String(input.password || "");
      if (!username || !password || password.length > 512) return json({error:"Enter your LagosLife username and password."},400);
      const res = await fetch(BASE + "/api/auth/login", {
        method:"POST", headers:{accept:"*/*","content-type":"application/json",origin:BASE,referer:BASE+"/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36"},
        body:JSON.stringify({username,password}), redirect:"manual",
      });
      const data = await readJson(res);
      const cookie = mergeCookies("", cleanCookieParts(res.headers));
      if (!res.ok) return json({error:data.error || "LagosLife login failed."},res.status);
      const needs2fa = data.code === "two_factor" || data.code === "challenge" || Boolean(data.challenge);
      if (needs2fa) {
        const challenge = String(data.challenge || data.data?.challenge || "");
        if (!challenge) return json({error:"LagosLife returned a 2FA challenge without a challenge token."},502);
        await saveSession(uid,cookie,{value:challenge,method:data.method,to:data.to});
        return json({twoFactorRequired:true,method:data.method || "unknown",to:data.to || null});
      }
      if (!cookie) return json({error:"LagosLife login succeeded but did not return a session cookie."},502);
      const verify = await provider("/api/auth/me",cookie);
      const me = await readJson(verify);
      if (!verify.ok || !me.user) return json({error:"Could not verify the LagosLife login session."},502);
      await saveSession(uid,cookie);
      return json({authenticated:true,user:me.user});
    }

    if (action === "complete_login_2fa") {
      const s = await getSession(uid);
      if (!s?.encrypted_challenge) return json({error:"No pending LagosLife verification."},400);
      const code = String(input.code || "").trim();
      if (!/^\d{6}$/.test(code)) return json({error:"Enter the 6-digit LagosLife verification code."},400);
      let cookie = s.encrypted_cookie ? await unseal(s.encrypted_cookie) : "";
      const challenge = await unseal(s.encrypted_challenge);
      const res = await provider("/api/auth/2fa",cookie,"POST",{action:"login",challenge,code});
      const data = await readJson(res);
      cookie = mergeCookies(cookie,cleanCookieParts(res.headers));
      if (!res.ok) return json({error:data.error || "LagosLife verification failed."},res.status);
      const verify = await provider("/api/auth/me",cookie);
      const me = await readJson(verify);
      if (!verify.ok || !me.user) return json({error:"LagosLife session verification failed after 2FA."},502);
      await saveSession(uid,cookie);
      return json({authenticated:true,user:me.user});
    }

    if (action === "elevate_2fa") {
      const code = String(input.code || "").trim();
      if (!/^\d{6}$/.test(code)) return json({error:"Enter the 6-digit LagosLife verification code."},400);
      let cookie = await cookieFor(uid);
      if (!cookie) return json({error:"Connect your LagosLife account first."},401);
      const res = await provider("/api/auth/2fa",cookie,"POST",{action:"step",code});
      const data = await readJson(res);
      cookie = mergeCookies(cookie,cleanCookieParts(res.headers));
      if (!res.ok) return json({error:data.error || "LagosLife two-step verification failed."},res.status);
      await saveSession(uid,cookie);
      return json({elevated:true});
    }

    if (action === "logout") {
      const { error } = await supabase.from("money_sender_sessions").delete().eq("user_id",uid);
      if (error) throw error;
      return json({loggedOut:true});
    }

    const cookie = await cookieFor(uid);
    if (!cookie) return json({error:"Connect your LagosLife account first."},401);

    if (action === "me" || action === "balance") {
      const path = action === "me" ? "/api/auth/me" : "/api/save";
      const res = await provider(path,cookie);
      const data = await readJson(res);
      if (!res.ok) return json({error:data.error || "Could not load LagosLife account."},res.status);
      if (action === "me") return json({user:data.user});
      return json({walletBalance:data.data?.game?.money ?? null,bankSavings:data.data?.game?.bank?.saved ?? null,ledger:data.data?.game?.ledger ?? []});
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

    if (action === "send") {
      const recipientId = String(input.recipientId || "");
      const recipientUsername = String(input.recipientUsername || "").trim();
      const amount = Number(input.amount);
      const pin = String(input.pin || "");
      if (!/^[a-f0-9]{20}$/i.test(recipientId) || !recipientUsername) return json({error:"Verify the recipient before sending."},400);
      if (!Number.isSafeInteger(amount) || amount <= 0) return json({error:"Enter a whole-number transfer amount."},400);
      if (amount > MAX_CHUNK) return json({error:"Transfers are limited to ₦100 billion per request."},400);
      if (pin && !/^\d{4}$/.test(pin)) return json({error:"Transaction PIN must contain 4 digits."},400);

      const lockToken = crypto.randomUUID();
      const { data: lockAcquired, error: lockError } = await supabase.rpc("acquire_money_sender_send_lock", { p_user_id: uid, p_token: lockToken });
      if (lockError) throw lockError;
      if (!lockAcquired) return json({error:"Another transfer from this LagosLife account is being processed. Wait for it to finish before starting another."},409);
      try {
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
          await supabase.from("money_sender_transfers").update({status:"processing",updated_at:new Date().toISOString()}).eq("id",tx.id);
        }
  
        if (!tx) throw new Error("Could not create or load the transfer record safely.");
  
        let res: Response;
        try {
          res = await provider("/api/send",cookie,"POST",{to:recipientId,amount,...(pin ? {pin}: {})},{"idempotency-key":tx.idempotency_key});
        } catch {
          await supabase.from("money_sender_transfers").update({status:"unknown",provider_response:{message:"Network outcome uncertain; do not retry as a new transfer."},updated_at:new Date().toISOString()}).eq("id",tx.id);
          return json({sent:false,transferId:tx.id,status:"unknown",error:"The connection was interrupted while LagosLife was processing this transfer. Its result is uncertain. Check your LagosLife wallet and contact support; do not send again yet."},503);
        }
        const data = await readJson(res);
        const requiresStep = /two-step|2fa|verification|challenge/i.test(String(data.error || data.message || ""));
        if (requiresStep) {
          await supabase.from("money_sender_transfers").update({status:"pending",provider_response:{message:"Additional LagosLife verification required."},updated_at:new Date().toISOString()}).eq("id",tx.id);
          return json({sent:false,requiresStepTwoFactor:true,transferId:tx.id,error:"LagosLife requires an additional verification code before this transfer can continue."},403);
        }
        if (res.status === 429) {
          const rawWait = Number(data.retryIn || data.wait || data.retryAfter || data.cooldown || 31);
          const retryIn = rawWait > 0 ? Math.ceil(rawWait < 120 ? rawWait : rawWait / 1000) : 31;
          await supabase.from("money_sender_transfers").update({status:"pending",provider_response:data,updated_at:new Date().toISOString()}).eq("id",tx.id);
          return json({sent:false,transferId:tx.id,retryIn:Math.max(31,retryIn),error:data.error || "LagosLife is rate limiting transfers. Wait before retrying."},429);
        }
        const status = res.status === 200 ? "succeeded" : (res.status >= 500 ? "unknown" : "failed");
        await supabase.from("money_sender_transfers").update({status,provider_response:data,updated_at:new Date().toISOString()}).eq("id",tx.id);
        if (res.status === 200) return json({sent:true,transferId:tx.id,amount,recipientUsername});
        return json({sent:false,transferId:tx.id,error:data.error || "LagosLife did not confirm this transfer.",status},res.status);
      } finally {
        const { error: releaseError } = await supabase.rpc("release_money_sender_send_lock", { p_user_id: uid, p_token: lockToken });
        if (releaseError) console.error("Could not release Money Sender send lock", releaseError.message);
      }
    }

    return json({error:"Unsupported Money Sender action."},400);
  } catch (e) {
    return json({error:e instanceof Error ? e.message : "Unexpected server error."},500);
  }
});
