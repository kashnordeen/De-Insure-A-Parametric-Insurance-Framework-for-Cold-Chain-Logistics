import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { shortAddress } from './WalletPanel.jsx';
async function authRequest(path, body) {
  const response = await fetch(`/api/auth/${path}`, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    headers: {
      'X-DeInsure-Origin': window.location.origin,
      ...(body ? {
        'Content-Type': 'application/json'
      } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Client sign-in is unavailable. Check the local backend and try again.');
  return data;
}
export default function ClientPortal({
  policy,
  browserWallet,
  reading,
  onTracking,
  onPolicy
}) {
  const [session, setSession] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const account = browserWallet.wallet?.address;
  const correctClient = account && account.toLowerCase() === policy.client?.toLowerCase();
  const eligible = correctClient && browserWallet.wallet?.chainId === 31337 && policy.deployment_verified;
  useEffect(() => {
    let current = true;
    setSession(null);
    const check = () => authRequest('session').then(result => {
      if (current) setSession(result.authenticated ? result : null);
    }).catch(() => {
      if (current) setSession(null);
    });
    void check();
    const timer = setInterval(check, 30000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [policy.deployment_id, account]);
  const signIn = async () => {
    if (lock.current || !eligible) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const challenge = await authRequest('challenge', {
        address: account
      });
      const accounts = await window.ethereum.request({
        method: 'eth_accounts'
      });
      const chain = await window.ethereum.request({
        method: 'eth_chainId'
      });
      if (accounts[0]?.toLowerCase() !== account.toLowerCase() || Number(chain) !== 31337) throw new Error('Your wallet changed. Select the assigned client account on the local test chain.');
      const bytes = new TextEncoder().encode(challenge.message);
      const encoded = '0x' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      const signature = await window.ethereum.request({
        method: 'personal_sign',
        params: [encoded, account]
      });
      await authRequest('login', {
        nonce: challenge.nonce,
        signature
      });
      setSession(await authRequest('session'));
    } catch (failure) {
      setSession(null);
      setError(failure.code === 4001 ? 'Sign-in was cancelled in your wallet.' : failure.message || 'Your wallet could not sign this request.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const signOut = async () => {
    setBusy(true);
    setError('');
    try {
      await authRequest('logout', {});
      setSession(null);
    } catch {
      setError('Sign-out could not reach the service. Please retry.');
    } finally {
      setBusy(false);
    }
  };
  const authenticated = session?.authenticated && session.deployment_id === policy.deployment_id && (!account || session.address?.toLowerCase() === account.toLowerCase());
  return <div className="client-layout"><section className="panel client-entry"><span className="client-emblem"><Icon name="shield" size={30} /></span><span className="eyebrow">CLIENT PORTAL</span><h2>{authenticated ? 'Your cargo. Your coverage.' : 'Welcome to your cargo workspace.'}</h2><p>{authenticated ? 'Your wallet has been verified against the client assigned to this policy.' : 'Sign in with your assigned client wallet to view your shipment and insurance in one place.'}</p>
    {authenticated ? <><span className="status positive"><Icon name="check" size={15} />Client verified</span><p className="mono break-word">{session.address}</p><button className="button secondary" onClick={signOut} disabled={busy}><Icon name="logout" size={17} />Sign out</button></> : <>
      <ol className="login-steps"><li><span>1</span>Connect your browser wallet</li><li><span>2</span>Select the policy’s client account</li><li><span>3</span>Approve a sign-in message</li></ol>
      {!account ? <button className="button" onClick={browserWallet.connect} disabled={browserWallet.busy}>Connect client wallet<Icon name="arrow" size={17} /></button> : browserWallet.wallet.chainId !== 31337 ? <button className="button" onClick={browserWallet.switchChain} disabled={browserWallet.busy}>Switch to local test chain</button> : <button className="button" onClick={signIn} disabled={!eligible || busy}>{busy ? 'Waiting for signature…' : 'Sign in with client wallet'}<Icon name="arrow" size={17} /></button>}
      {account && !correctClient && <p className="login-hint">This wallet is not the assigned client. Select {shortAddress(policy.client)} in your wallet.</p>}
      {!policy.deployment_verified && <p className="login-hint">A verified local policy is required before client sign-in.</p>}
    </>}
    {(error || browserWallet.error) && <p className="notice error" role="alert">{error || browserWallet.error}</p>}<p className="subtle">No password or private key is collected. Sign-in authorizes no payment. Sessions expire after 30 minutes. This portal is for the local demonstration.</p></section>
    <section className="panel client-preview"><div className="panel-heading"><div><span className="eyebrow">YOUR SHIPMENT</span><h2>{authenticated ? 'Shipment summary' : 'A clear view of every journey.'}</h2></div><Icon name="truck" size={24} /></div><div className="client-truck-art" aria-hidden="true"><Icon name="truck" size={100} /><span>MONITORED · PROTECTED · TRACEABLE</span></div>
      {authenticated ? <><dl className="shipment-details"><div><dt>Device</dt><dd>{reading.device_id || 'Awaiting telemetry'}</dd></div><div><dt>Coverage</dt><dd>{policy.coverage_eth} test ETH</dd></div><div><dt>Policy status</dt><dd>{policy.state}</dd></div><div><dt>Temperature</dt><dd>{reading.temp !== null ? `${reading.temp.toFixed(1)}°C` : 'Unavailable'}</dd></div></dl><div className="client-actions"><button className="button" onClick={onTracking}>Track cargo<Icon name="arrow" size={16} /></button><button className="button secondary" onClick={onPolicy}>Manage policy</button></div></> : <div className="client-feature-list"><span><Icon name="pin" />Live cargo location & recorded route</span><span><Icon name="temp" />Signed temperature & humidity evidence</span><span><Icon name="shield" />Policy coverage & confirmed transactions</span></div>}
    </section></div>;
}
