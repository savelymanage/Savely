// Tells the phones that asked for it that a new version of Savely is online.
// Runs in GitHub Actions right after the website is published. Each phone's code is kept in a repository secret
// (SAVELY_PUSH, SAVELY_PUSH_2, SAVELY_PUSH_3); without one, nothing is sent and nothing fails.
import {createECDH, createHmac, createCipheriv, createPrivateKey, randomBytes, sign} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const b64 = bytes => Buffer.from(bytes).toString('base64url');
const raw = text => Buffer.from(String(text), 'base64url');
const mac = (key, ...parts) => { const h = createHmac('sha256', key); parts.forEach(p => h.update(p)); return h.digest(); };
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

export function readCode(line) {
  const m = String(line).trim().match(/^savely1\.([A-Za-z0-9_-]+)$/); if (!m) return null;
  try {
    const c = JSON.parse(raw(m[1]).toString()), url = new URL(c.e);
    return url.protocol === 'https:' && HOSTS.test(url.hostname) && raw(c.p).length === 65 && raw(c.a).length === 16 && raw(c.d).length === 32 ? c : null;
  } catch { return null; }
}

// Message encryption for Web Push (RFC 8291, aes128gcm).
export function seal(text, p256dh, auth, {salt = randomBytes(16), key} = {}) {
  const mine = createECDH('prime256v1'); if (key) mine.setPrivateKey(key); else mine.generateKeys();
  const me = mine.getPublicKey(), them = raw(p256dh), one = Buffer.from([1]);
  const ikm = mac(mac(raw(auth), mine.computeSecret(them)), Buffer.from('WebPush: info\0'), them, me, one);
  const prk = mac(salt, ikm);
  const cek = mac(prk, Buffer.from('Content-Encoding: aes128gcm\0'), one).subarray(0, 16);
  const nonce = mac(prk, Buffer.from('Content-Encoding: nonce\0'), one).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce), size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([me.length]), me, c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
}

// Proof that the message comes from the key the phone subscribed with (RFC 8292).
export function proof(endpoint, d, now = Date.now()) {
  const pair = createECDH('prime256v1'); pair.setPrivateKey(raw(d)); const pub = pair.getPublicKey();
  const key = createPrivateKey({format: 'jwk', key: {kty: 'EC', crv: 'P-256', d, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33))}});
  const body = b64(JSON.stringify({typ: 'JWT', alg: 'ES256'})) + '.' + b64(JSON.stringify({aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://savelymanage.github.io/Savely/'}));
  return `vapid t=${body}.${b64(sign('sha256', Buffer.from(body), {key, dsaEncoding: 'ieee-p1363'}))}, k=${b64(pub)}`;
}

export function request(code, message) {
  return [code.e, {method: 'POST', body: seal(JSON.stringify(message), code.p, code.a), headers: {
    Authorization: proof(code.e, code.d), 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm',
    TTL: '259200', Urgency: 'high', Topic: 'savely-update'}}];
}

const git = (...a) => { try { return execFileSync('git', a, {encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'ignore']}); } catch { return ''; } };
const mark = html => (html.match(/<meta name="savely-build" content="([^"]+)"/) || [])[1] || '';

async function main() {
  const codes = [process.env.SAVELY_PUSH, process.env.SAVELY_PUSH_2, process.env.SAVELY_PUSH_3].join('\n').split(/\s+/).filter(Boolean);
  if (!codes.length) return console.log('No phone is set up yet. In Savely: Settings, Notifications, App updates, Set up.');
  const test = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch', build = mark(readFileSync('index.html', 'utf8')), before = mark(git('show', 'HEAD^:index.html'));
  if (!test && build && build === before) return console.log('This upload did not change the app, so there is nothing to tell.');
  const message = test ? {type: 'test', build} : {type: 'update', build, news: git('log', '-1', '--format=%s').trim().slice(0, 140)};
  for (const [i, line] of codes.entries()) {
    const code = readCode(line); if (!code) { console.log(`::warning::Code ${i + 1} is not complete. Copy it again from Savely and paste all of it.`); continue; }
    let status = 0, why = '';
    for (let go = 0; go < 4; go++) {
      try { const r = await fetch(...request(code, message)); status = r.status; why = status < 300 ? '' : (await r.text()).slice(0, 200); } catch (e) { status = 0; why = e.message; }
      if (status && status !== 429 && status < 500) break; await new Promise(ok => setTimeout(ok, 2000 * (go + 1)));
    }
    if (status >= 200 && status < 300) console.log(`Phone ${i + 1}: sent.`);
    else if (status === 404 || status === 410) console.log(`::warning::Phone ${i + 1} no longer uses this code. Open Savely on it: Settings, Notifications, App updates, and do the steps again.`);
    else console.log(`::warning::Phone ${i + 1}: not sent (${status || 'no answer'}). ${why}`);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
