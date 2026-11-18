const address = value => typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value) ? value : null
const amount = value => typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? value : null

export function contractSnapshot(contract) {
  const connected = contract?.connected === true
  return {
    connected,
    address: connected ? address(contract.address) || '--' : '--',
    state: connected && typeof contract.state === 'string' ? contract.state : 'Unknown',
    coverageEth: connected ? amount(contract.coverage_eth) : null,
    premiumEth: connected ? amount(contract.premium_eth) : null,
    oracles: [0, 1, 2].map(index => connected ? address(contract.oracles?.[index]) : null),
  }
}

export function contractFlowSteps(state) {
  const stage = { Created: 0, Funded: 1, Transit: 2, Settled: 3, Completed: 3 }[state] ?? -1
  const steps = ['Created', 'Escrow Funded', 'Active Transit'].map((label, index) => ({
    label, className: stage > index ? 'completed' : stage === index ? 'active' : '',
    icon: stage >= index ? '✓' : '',
  }))
  const label = state === 'Completed' ? 'Completed safely' : state === 'Settled' ? 'Claim settled' : 'Journey outcome'
  steps.push({ label, className: state === 'Completed' ? 'completed' : state === 'Settled' ? 'danger' : '', icon: stage === 3 ? '✓' : '' })
  return steps
}
