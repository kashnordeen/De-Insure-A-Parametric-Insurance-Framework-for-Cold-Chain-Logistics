import { useEffect, useRef, useState } from 'react';
import { fetchApi } from '../polling.js';
import { policyActionGate, sendPolicyTransaction, walletError, reconcileLocalTransaction } from '../walletTransactions.js';
import ContractFlow from '../ContractFlow.jsx';
import { loadUnresolved, saveUnresolved, clearUnresolved } from '../pendingTransactions.js';
export const shortAddress = address => address ? `${address.slice(0, 7)}â€¦${address.slice(-5)}` : 'Not connected';
const actions = [['fundEscrow', 'Fund coverage', 'Insurer'], ['payPremium', 'Pay premium', 'Client'], ['completeJourneySafe', 'Complete safely', 'Insurer or client']];
export default function WalletPanel({
  policy,
  browserWallet,
  events,
  eventsAvailable
}) {
  const {
    wallet,
    busy,
    error,
    connect,
    disconnect,
    switchChain,
    refresh
  } = browserWallet;
  const [review, setReview] = useState(null);
  const restored = record => ({
    stage: 'unknown',
    hash: record.hash,
    submitted: record,
    message: 'A previous transaction has no confirmed outcome yet. Check its receipt before submitting another.'
  });
  const [transaction, setTransaction] = useState(() => {
    const saved = loadUnresolved(policy.deployment_id);
    return saved ? restored(saved) : null;
  });
  const lock = useRef(false);
  const dialog = useRef(null);
  useEffect(() => {
    const saved = loadUnresolved(policy.deployment_id);
    if (saved && !lock.current) setTransaction(restored(saved));
  }, [policy.deployment_id]);
  useEffect(() => {
    if (review) dialog.current?.showModal();else dialog.current?.close();
  }, [review]);
  const execute = async () => {
    if (lock.current || !review) return;
    lock.current = true;
    setTransaction({
      stage: 'awaiting',
      message: 'Review and approve the request in your wallet.'
    });
    try {
      const fresh = await fetchApi('/contract', new AbortController().signal);
      const unresolved = loadUnresolved(fresh.deployment_id);
      if (unresolved) {
        setTransaction(restored(unresolved));
        setReview(null);
        return;
      }
      if (fresh.deployment_id !== review.policy.deployment_id) throw {
        safeMessage: 'The deployment changed. Close this review and inspect the new policy.'
      };
      const receipt = await sendPolicyTransaction({
        ethereum: window.ethereum,
        policy: fresh,
        account: review.account,
        action: review.action,
        onSubmitted: (hash, submitted) => {
          const saved = saveUnresolved(review.policy.deployment_id, submitted);
          setTransaction({
            stage: hash ? 'submitted' : 'awaiting',
            hash,
            submitted,
            message: (hash ? 'Submitted. Waiting for the transaction receipt.' : 'Approve or reject the exact request in your wallet.') + (saved ? '' : ' Keep this tab open: pending recovery could not be saved.')
          });
        }
      });
      clearUnresolved(review.policy.deployment_id);
      setTransaction({
        ...receipt,
        stage: 'confirmed',
        message: `Confirmed in block ${receipt.block}. The policy will refresh automatically.`
      });
      setReview(null);
      void refresh();
    } catch (failure) {
      if (!failure.submitted) clearUnresolved(review.policy.deployment_id);
      setTransaction(previous => ({
        ...previous,
        stage: failure.submitted ? 'unknown' : 'error',
        submitted: failure.submitted || previous?.submitted,
        message: walletError(failure)
      }));
    } finally {
      lock.current = false;
    }
  };
  const pending = ['awaiting', 'submitted'].includes(transaction?.stage) || transaction?.stage === 'unknown' && transaction.submitted?.deployment_id === policy.deployment_id || !!loadUnresolved(policy.deployment_id);
  const awaitingWallet = ['awaiting', 'submitted'].includes(transaction?.stage);
  useEffect(() => {
    if (review && !pending && (review.account !== wallet?.address || review.chainId !== wallet?.chainId)) {
      setReview(null);
      setTransaction({
        stage: 'error',
        message: 'The wallet account or network changed. Review this action again.'
      });
    }
  }, [review, wallet?.address, wallet?.chainId, pending]);
  const checkReceipt = async () => {
    if (lock.current || !transaction?.submitted) return;
    lock.current = true;
    try {
      const receipt = await reconcileLocalTransaction(transaction.submitted);
      if (receipt) {
        clearUnresolved(transaction.submitted.deployment_id);
        setTransaction({
          ...receipt,
          stage: receipt.status === 'confirmed' ? 'confirmed' : 'error',
          message: receipt.status === 'confirmed' ? `Confirmed in block ${receipt.block}.` : receipt.status === 'cancelled' ? 'The wallet replaced the request with a different transaction; the reviewed action was not confirmed.' : 'The original transaction reverted.'
        });
        setReview(null);
      }
    } catch {/* Keep the original uncertain outcome and hash visible. */} finally {
      lock.current = false;
    }
  };
  return <div className="wallet-layout"><section className="panel policy-panel"><div className="panel-heading"><div><span className="eyebrow">On-chain protection</span><h2>Your policy. Every step, visible.</h2></div>
    <span className={`status ${policy.connected ? 'positive' : 'neutral'}`}>{policy.loading ? 'Checking chain…' : policy.connected ? policy.state : 'Chain offline'}</span></div>
    <div className="policy-amount"><span>Coverage escrow</span><strong>{policy.connected ? `${policy.coverage_eth} ETH` : 'â€”'}</strong><small>Local test funds Â· Premium {policy.connected ? `${policy.premium_eth} ETH` : 'unavailable'}</small></div>
    <ContractFlow state={policy.connected ? policy.state : 'Unknown'} />
    <dl className="policy-details"><div><dt>Contract</dt><dd className="mono" title={policy.address}>{shortAddress(policy.address)}</dd></div><div><dt>Escrow balance</dt><dd>{policy.connected ? `${policy.escrow_eth} ETH` : 'â€”'}</dd></div>
      <div><dt>Insurer</dt><dd className="mono" title={policy.insurer}>{shortAddress(policy.insurer)}</dd></div><div><dt>Client</dt><dd className="mono" title={policy.client}>{shortAddress(policy.client)}</dd></div>
      <div><dt>Oracle approvals</dt><dd>{policy.connected ? `${policy.vote_count ?? 0} / 3` : 'â€”'}</dd></div><div><dt>Deployment</dt><dd>{policy.deployment_verified ? 'Receipt verified' : 'Requires local deployment'}</dd></div></dl>
    {!policy.connected && !policy.loading && <p className="notice">Start the local chain and deploy a policy to enable transactions.</p>}
    <div className="policy-actions">{actions.map(([action, label, role]) => {
          const blocked = policyActionGate(action, policy, wallet?.address, wallet?.chainId);
          return <div key={action}><button className={`button ${action === 'completeJourneySafe' ? 'secondary' : ''}`} disabled={!!blocked || pending} title={blocked || label} onClick={() => {
              setTransaction(null);
              setReview({
                action,
                label,
                policy,
                account: wallet.address,
                chainId: wallet.chainId
              });
            }}>{label}</button><small>{blocked || `${role} approval required in your wallet.`}</small></div>;
        })}</div><p className="subtle">Claim payout is released only by the verified three-oracle path. Safe completion returns coverage to the insurer.</p></section>
    <aside className="panel wallet-card"><span className="eyebrow">Your signing account</span><div className="wallet-glyph" aria-hidden="true">â†—</div><h2>{wallet ? shortAddress(wallet.address) : 'Connect your wallet.'}</h2>
      <p>Sign policy transactions with your browser wallet. Your private keys stay in your wallet.</p>
      {wallet && <><div className="wallet-balance">{wallet.balance}<span>ETH</span></div><span className={`status ${wallet.chainId === 31337 ? 'positive' : 'warning'}`}>{wallet.network}</span><p className="mono break-word">{wallet.address}</p></>}
      {error && <p role="alert" className="notice error">{error}</p>}
      <button className="button" disabled={busy || pending} onClick={wallet ? disconnect : connect}>{busy ? 'Waiting for walletâ€¦' : wallet ? 'Disconnect view' : 'Connect browser wallet'}</button>
      {wallet && wallet.chainId !== 31337 && <button className="button secondary" disabled={busy || pending} onClick={switchChain}>Switch to local test chain</button>}
      <p className="subtle">Only Hardhat Localhost (31337) is enabled for this demo. Use dedicated test accounts and test ETH.</p></aside>
    {transaction && <div className={`notice transaction-notice ${transaction.stage === 'error' ? 'error' : ''}`} role="status"><strong>{transaction.stage === 'confirmed' ? 'Transaction confirmed' : transaction.stage === 'error' ? 'Action needs attention' : 'Transaction in progress'}</strong><span>{transaction.message}</span>{transaction.hash && <code className="break-word">{transaction.hash}</code>}{transaction.stage === 'unknown' && <button className="button secondary" onClick={checkReceipt}>Check original receipt</button>}</div>}
    <section className="panel events-panel"><div className="panel-heading"><div><span className="eyebrow">Immutable activity</span><h2>Transaction receipts</h2></div><span className="mono">{events.length} events</span></div>
      <div className="table-scroll" tabIndex="0" aria-label="Scrollable transaction receipts"><table><thead><tr><th>Event</th><th>Transaction hash</th><th>Block</th></tr></thead><tbody>
        {events.map(event => <tr key={`${event.tx_hash}:${event.index}`}><td><span className="status neutral">{event.event}</span></td><td className="mono" title={event.tx_hash}>{shortAddress(event.tx_hash)}</td><td className="mono">{event.block}</td></tr>)}
        {!events.length && <tr><td colSpan="3" className="empty-cell">{eventsAvailable ? 'No events have been mined for this deployment yet.' : 'Connect the local chain to load verified receipts.'}</td></tr>}</tbody></table></div></section>
    <dialog ref={dialog} className="transaction-dialog" aria-labelledby="review-title" onCancel={event => {
      if (awaitingWallet) event.preventDefault();else setReview(null);
    }}>
      {review && <><span className="eyebrow">Review before signing</span><h2 id="review-title">{review.label}</h2><dl className="policy-details"><div><dt>Network</dt><dd>Hardhat Localhost Â· 31337</dd></div><div><dt>Signer</dt><dd className="mono break-word">{review.account}</dd></div>
        <div><dt>Contract</dt><dd className="mono break-word">{review.policy.address}</dd></div><div><dt>Value</dt><dd>{review.action === 'fundEscrow' ? review.policy.coverage_eth : review.action === 'payPremium' ? review.policy.premium_eth : '0'} test ETH + gas</dd></div></dl>
        <p>We recheck the deployment receipt, current policy, active account, and exact payment before requesting your wallet signature.</p>
        {transaction && <p role="status">{transaction.message}</p>}<div className="inline-controls"><button className="button secondary" disabled={awaitingWallet} onClick={() => setReview(null)}>{transaction?.stage === 'unknown' ? 'Close review' : 'Cancel'}</button>{transaction?.stage === 'unknown' ? <button className="button" onClick={checkReceipt}>Check original receipt</button> : <button className="button" disabled={pending} onClick={execute}>{pending ? 'Waiting for walletâ€¦' : 'Continue to wallet'}</button>}</div></>}
    </dialog>
  </div>;
}
