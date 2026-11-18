// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title DeInsure - Autonomous Cold Chain Parametric Insurance Escrow
 * @notice Requires Oracle A's off-chain device-validation attestation and positive
 * decisions from Oracles B and C on the same telemetry hash.
 */
contract DeInsure is ReentrancyGuard {

    enum State { Created, Funded_Escrow, Active_Transit, Settled_Claim, Completed_Safe }

    State public currentState;
    address public insurer;
    address public client;
    uint256 public premium;
    uint256 public coverageAmount;

    // A validates evidence; B evaluates ML risk; C checks the thermal policy.
    address[3] public oracleNodes;
    mapping(uint256 => mapping(address => bool)) public spoilageVotes;
    mapping(uint256 => uint8) public voteCount;
    mapping(uint256 => bytes32) public journeyTelemetryHash;
    uint256 public currentJourneyId;
    uint256 public transitStartedAt;

    event StateChanged(State newState);
    event OracleVoteSubmitted(uint256 indexed journeyId, address indexed oracle, bool isSpoiled);
    event ClaimSettled(address indexed client, uint256 amount);
    event SafeCompletion(address indexed insurer, uint256 amount);

    modifier inState(State _state) {
        require(currentState == _state, "Invalid state transition");
        _;
    }

    modifier onlyOracle() {
        require(
            msg.sender == oracleNodes[0] || 
            msg.sender == oracleNodes[1] || 
            msg.sender == oracleNodes[2],
            "Not an authorized oracle node"
        );
        _;
    }

    constructor(
        address _client, 
        address _oracle1, 
        address _oracle2, 
        address _oracle3, 
        uint256 _premium, 
        uint256 _coverage
    ) {
        require(_client != address(0), "Invalid client address");
        require(_oracle1 != address(0) && _oracle2 != address(0) && _oracle3 != address(0), "Invalid oracle address");
        require(_oracle1 != _oracle2 && _oracle1 != _oracle3 && _oracle2 != _oracle3, "Duplicate oracle address");
        
        insurer = msg.sender;
        client = _client;
        oracleNodes[0] = _oracle1;
        oracleNodes[1] = _oracle2;
        oracleNodes[2] = _oracle3;
        premium = _premium;
        coverageAmount = _coverage;
        currentState = State.Created;
        currentJourneyId = 1;
    }

    function fundEscrow() external payable inState(State.Created) nonReentrant {
        require(msg.sender == insurer, "Only insurer can fund coverage");
        require(msg.value == coverageAmount, "Must fund exact coverage amount");
        currentState = State.Funded_Escrow;
        emit StateChanged(currentState);
    }

    function payPremium() external payable inState(State.Funded_Escrow) nonReentrant {
        require(msg.sender == client, "Only client pays premium");
        require(msg.value == premium, "Must pay exact premium");
        
        (bool success, ) = payable(insurer).call{value: premium}("");
        require(success, "Premium transfer failed");
        
        currentState = State.Active_Transit;
        transitStartedAt = block.timestamp;
        emit StateChanged(currentState);
    }

    /**
     * @dev Oracle A attests validated evidence; B and C independently approve spoilage.
     */
    function submitSpoilageVote(
        uint256 journeyId, 
        bool isSpoiled, 
        bytes32 telemetryHash
    ) external onlyOracle inState(State.Active_Transit) nonReentrant {
        require(journeyId == currentJourneyId, "Wrong journey");
        require(telemetryHash != bytes32(0), "Missing telemetry hash");
        // Healthy observations must not consume an oracle's later claim vote.
        if (!isSpoiled) {
            emit OracleVoteSubmitted(journeyId, msg.sender, false);
            return;
        }
        require(!spoilageVotes[journeyId][msg.sender], "Oracle node already voted for this journey");
        if (journeyTelemetryHash[journeyId] == bytes32(0)) {
            journeyTelemetryHash[journeyId] = telemetryHash;
        } else {
            require(journeyTelemetryHash[journeyId] == telemetryHash, "Telemetry hash mismatch");
        }

        spoilageVotes[journeyId][msg.sender] = true;
        emit OracleVoteSubmitted(journeyId, msg.sender, isSpoiled);

        voteCount[journeyId]++;

        // Security attestation by A and positive decisions from B and C are required.
        if (spoilageVotes[journeyId][oracleNodes[0]] &&
            spoilageVotes[journeyId][oracleNodes[1]] &&
            spoilageVotes[journeyId][oracleNodes[2]] && voteCount[journeyId] == 3) {
            _settleClaim();
        }
    }

    function _settleClaim() internal {
        currentState = State.Settled_Claim;
        uint256 amount = coverageAmount;
        (bool success, ) = payable(client).call{value: amount}("");
        require(success, "Claim settlement transfer failed");
        emit StateChanged(currentState);
        emit ClaimSettled(client, amount);
    }

    function completeJourneySafe() external inState(State.Active_Transit) nonReentrant {
        require(msg.sender == insurer || msg.sender == client, "Unauthorized");
        require(voteCount[currentJourneyId] == 0, "Claim attestation pending");
        currentState = State.Completed_Safe;
        uint256 amount = coverageAmount;
        (bool success, ) = payable(insurer).call{value: amount}("");
        require(success, "Safe completion transfer failed");
        emit StateChanged(currentState);
        emit SafeCompletion(insurer, amount);
    }
}
