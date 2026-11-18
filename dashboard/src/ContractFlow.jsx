import { contractFlowSteps } from './contract.js'

export default function ContractFlow({ state }) {
  return (
    <div className="contract-flow">
      {contractFlowSteps(state).map((step, index) => (
        <div key={index} style={{ display: 'contents' }}>
          {index > 0 && <div className={`flow-connector ${step.className ? 'active' : ''}`}></div>}
          <div className={`flow-step ${step.className}`}>
            <div className="flow-icon" aria-hidden="true">{step.icon}</div>
            <div className="flow-label">{step.label}</div>
          </div>
        </div>
      ))}
    </div>
  )
}
