// Passkeys: the browser's half of src/routes/passkeys.ts.
const toBytes = (s) => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
const toText = (buf) => btoa(Array.from(new Uint8Array(buf), (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function available() {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}
const said = (e) => { throw e?.name === 'NotAllowedError' ? new Error('No passkey was used: it was cancelled, or there is none here for this site.') : e; };

export async function signIn(api) {
  const o = await api('/api/auth/passkey/authenticate-options', { method: 'POST', open: true });
  const cred = await navigator.credentials.get({ publicKey: { challenge: toBytes(o.challenge).buffer, rpId: o.rpId, allowCredentials: [], userVerification: o.userVerification, timeout: o.timeout } }).catch(said);
  if (!cred) throw new Error('No passkey was chosen.');
  const r = cred.response;
  await api('/api/auth/passkey/authenticate', { open: true, body: { id: cred.id, type: cred.type, response: { authenticatorData: toText(r.authenticatorData), clientDataJSON: toText(r.clientDataJSON), signature: toText(r.signature) } } });
}
export async function register(api, password, label) {
  const o = await api('/api/auth/passkey/register-options', { body: { password } });
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: toBytes(o.challenge).buffer, rp: o.rp, user: { ...o.user, id: toBytes(o.user.id).buffer }, pubKeyCredParams: o.pubKeyCredParams, authenticatorSelection: o.authenticatorSelection,
    excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ ...c, id: toBytes(c.id).buffer })), timeout: o.timeout, attestation: o.attestation,
  } }).catch(said);
  if (!cred) throw new Error('No passkey was made.');
  return api('/api/auth/passkey/register', { body: { id: cred.id, type: cred.type, label, response: { attestationObject: toText(cred.response.attestationObject), clientDataJSON: toText(cred.response.clientDataJSON) } } });
}
