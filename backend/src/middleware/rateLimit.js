import { createHmac } from "node:crypto";
import ipaddr from "ipaddr.js";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { getRedisCommandConnection } from "../services/redisService.js";
import { recordSecurityEvent } from "../services/securityEventService.js";
import { HttpError } from "../utils/httpError.js";

const minute = 60000;
const routes = new Set(["login","signup","forgot-password","resend-verification",
  "verify-email","reset-password","accept-invite","mfa/verify","mfa/resend"]);

function rule(scope, value, max, ms = env.authRateLimitWindowMs) {
  const digest = createHmac("sha256",env.sessionSecret).update("auth-limit/"+scope+"/"+value).digest("hex");
  return { scope, key:"vb:{auth-limits}:"+digest, max, ms };
}

function network(address) {
  if (!ipaddr.isValid(address)) return "unknown";
  const ip = ipaddr.process(address);
  return ip.kind()==="ipv6" ? ip.parts.slice(0,4).join(":") : ip.toString();
}

export function networkRules(req) {
  const route = req.path.slice(1).toLowerCase().replace(/\/$/,"");
  const ip = network(req.ip || req.socket?.remoteAddress || "");
  if (route==="csrf" && ["GET","HEAD"].includes(req.method)) {
    return [rule("csrf-ip",ip,env.authIpMax),rule("csrf-total","all",env.authGlobalMax,minute)];
  }
  if (req.method!=="POST" || !routes.has(route)) return [];
  const max = route==="signup" ? env.authSignupIpMax :
    ["forgot-password","resend-verification"].includes(route) ? env.authEmailIpMax : env.authIpMax;
  const rules = [rule(route+"-ip",ip,max)];
  if (route==="signup") rules.push(rule("signup-total","all",env.authSignupMax,minute));
  rules.push(rule("auth-total","all",env.authGlobalMax,minute));
  return rules;
}

export function identityRules(req) {
  const path = req.route.path;
  if (path==="/mfa/verify") {
    const challenge = req.session?.pendingAdminMfa;
    if (!challenge?.userId) return [];
    return [
      rule("mfa-challenge",challenge.attemptGroup || challenge.challengeId || req.sessionID,5,env.adminMfaTtlMinutes*minute),
      rule("mfa-account",challenge.userId,env.authRateLimitMax),
    ];
  }
  if (["/verify-email","/reset-password","/accept-invite"].includes(path)) {
    return typeof req.body?.token==="string" ? [rule(path,req.body.token,env.authRateLimitMax)] : [];
  }
  if (typeof req.body?.email !== "string") return [];
  const email = req.body.email.trim().toLowerCase();
  if (["/resend-verification","/forgot-password"].includes(path)) {
    return [
      rule(path+"-cooldown",email,1,env.authEmailCooldown*1000),
      rule(path+"-daily",email,env.authEmailDaily,1440*minute),
    ];
  }
  return [rule(path,email,env.authRateLimitMax)];
}

// Redis handles the shared ingress budget before session lookup. Account and
// challenge windows always use PostgreSQL, even when Redis reconnects.
const script = `
for i,key in ipairs(KEYS) do
  local cap = tonumber(ARGV[i*2-1])
  local count = tonumber(redis.call('GET',key) or '0')
  if count <= cap then
    redis.call('INCR',key)
    if count == 0 then redis.call('PEXPIRE',key,ARGV[i*2]) end
  end
  if count >= cap then return {i,redis.call('PTTL',key),count == cap and 1 or 0} end
end
return {0,0,0}`;

export async function checkLimits(rules, redis, db = query) {
  if (!rules.length) return;
  if (redis?.status==="ready") {
    try {
      const [index,wait,first] = await redis.eval(script,rules.length,
        ...rules.map(r=>r.key),...rules.flatMap(r=>[r.max,r.ms]));
      return index ? { rule:rules[index-1],wait,first:Boolean(first),store:"redis" } : undefined;
    } catch { /* use the shared fallback during connection loss */ }
  }
  const {rows:[row]} = await db("SELECT * FROM check_auth_limits($1::jsonb)",[JSON.stringify(rules)]);
  if (row) return { rule:rules[row.blocked-1],wait:Number(row.wait_ms),first:row.first_block,store:"postgres" };
}

// Keep mocked route tests subject to the same windows without a real database.
const testWindows = new Map();
function checkTestWindows(rules) {
  const now = Date.now();
  for (const rule of rules) {
    let window = testWindows.get(rule.key);
    if (!window || window.until <= now) {
      window = { until:now+rule.ms, hits:0 };
      testWindows.set(rule.key,window);
    }
    if (++window.hits > rule.max) {
      return {rule,wait:window.until-now,first:window.hits===rule.max+1,store:"test"};
    }
  }
}

async function enforce(req, res, rules, ingress = false) {
  if (!rules.length) return;
  let result;
  try {
    result = env.nodeEnv === "test" ? checkTestWindows(rules)
      : await checkLimits(rules, ingress ? getRedisCommandConnection() : null);
  } catch (error) {
    console.error("Authentication limiter unavailable",error.code || error.name);
    res.set("Retry-After","5");
    throw new HttpError(503,"Sign-in services are temporarily unavailable. Please try again shortly.");
  }
  if (!result) return;
  const {rule,wait,first,store} = result;
  if (first) void recordSecurityEvent({req,action:"SECURITY_RATE_LIMITED",
    reason:"Authentication request limit reached",metadata:{scope:rule.scope,store,max:rule.max}});
  const seconds = Math.max(1,Math.ceil(wait/1000));
  res.set("Retry-After",String(seconds));
  res.set("Cache-Control","no-store");
  throw new HttpError(429,`Too many requests. Try again in ${seconds} seconds.`,{retryAfter:seconds});
}

export function authIngress(req,res,next) {
  enforce(req,res,networkRules(req),true).then(() => next(), next);
}

export function authRateLimit(req,res,next) {
  enforce(req,res,identityRules(req)).then(() => next(), next);
}

export function limitMfaIssue(req,res,userId) {
  return enforce(req,res,[rule("mfa-issue",userId,1,env.authEmailCooldown*1000)]);
}

export function startLimitCleanup() {
  const prune = async () => {
    try {
      const {rowCount} = await query(`DELETE FROM auth_rate_windows WHERE bucket IN (
        SELECT bucket FROM auth_rate_windows WHERE expires_at<=now()
        ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)`);
      return rowCount === 1000;
    } catch (error) {
      console.error("Authentication limiter cleanup failed",error.code || error.name);
      return false;
    }
  };
  async function tick() {
    setTimeout(tick,await prune() ? 1000 : minute).unref();
  }
  void tick();
}
