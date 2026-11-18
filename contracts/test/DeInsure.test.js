const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("DeInsure Contract Suite", function () {
  let DeInsure;
  let deInsure;
  let insurer, client, oracle1, oracle2, oracle3, hardwareDevice;
  const premium = ethers.parseEther("0.1");
  const coverageAmount = ethers.parseEther("1.0");

  beforeEach(async function () {
    [insurer, client, oracle1, oracle2, oracle3, hardwareDevice] = await ethers.getSigners();

    DeInsure = await ethers.getContractFactory("DeInsure");
    deInsure = await DeInsure.connect(insurer).deploy(
      client.address,
      oracle1.address,
      oracle2.address,
      oracle3.address,
      premium,
      coverageAmount
    );
    await deInsure.waitForDeployment();
  });

  it("Should initialize in Created state with correct parameters", async function () {
    expect(await deInsure.currentState()).to.equal(0); // State.Created
    expect(await deInsure.insurer()).to.equal(insurer.address);
    expect(await deInsure.client()).to.equal(client.address);
    expect(await deInsure.premium()).to.equal(premium);
    expect(await deInsure.coverageAmount()).to.equal(coverageAmount);
  });

  it("Should allow Insurer to fund escrow", async function () {
    await expect(deInsure.connect(insurer).fundEscrow({ value: coverageAmount }))
      .to.emit(deInsure, "StateChanged")
      .withArgs(1); // State.Funded_Escrow

    expect(await deInsure.currentState()).to.equal(1);
  });

  it("Should allow Client to pay premium and activate transit", async function () {
    await deInsure.connect(insurer).fundEscrow({ value: coverageAmount });

    const insurerBalanceBefore = await ethers.provider.getBalance(insurer.address);

    await expect(deInsure.connect(client).payPremium({ value: premium }))
      .to.emit(deInsure, "StateChanged")
      .withArgs(2); // State.Active_Transit

    const insurerBalanceAfter = await ethers.provider.getBalance(insurer.address);
    expect(insurerBalanceAfter - insurerBalanceBefore).to.equal(premium);
    expect(await deInsure.currentState()).to.equal(2);
  });

  it("settles only after the security attestation and both risk approvals", async function () {
    await deInsure.connect(insurer).fundEscrow({ value: coverageAmount });
    await deInsure.connect(client).payPremium({ value: premium });

    const journeyId = 1;
    const telemetryHash = ethers.keccak256(ethers.toUtf8Bytes("temp:25.0,hum:60,vib:2.0"));
    
    // A attests validated evidence; B and C decide the claim.
    await deInsure.connect(oracle1).submitSpoilageVote(journeyId, true, telemetryHash);
    expect(await deInsure.currentState()).to.equal(2); // Still Active_Transit

    const clientBalanceBefore = await ethers.provider.getBalance(client.address);

    await deInsure.connect(oracle2).submitSpoilageVote(journeyId, true, telemetryHash);
    expect(await deInsure.currentState()).to.equal(2);

    await expect(deInsure.connect(oracle3).submitSpoilageVote(journeyId, true, telemetryHash))
      .to.emit(deInsure, "StateChanged")
      .withArgs(3) // State.Settled_Claim
      .to.emit(deInsure, "ClaimSettled")
      .withArgs(client.address, coverageAmount);

    const clientBalanceAfter = await ethers.provider.getBalance(client.address);
    expect(clientBalanceAfter - clientBalanceBefore).to.equal(coverageAmount);
    expect(await deInsure.currentState()).to.equal(3);
  });

  it("rejects a mismatched record and a missing security attestation", async function () {
    await deInsure.connect(insurer).fundEscrow({ value: coverageAmount });
    await deInsure.connect(client).payPremium({ value: premium });
    const hash = ethers.keccak256(ethers.toUtf8Bytes("validated packet"));
    await deInsure.connect(oracle2).submitSpoilageVote(1, true, hash);
    await deInsure.connect(oracle3).submitSpoilageVote(1, true, hash);
    expect(await deInsure.currentState()).to.equal(2);
    await expect(deInsure.connect(oracle1).submitSpoilageVote(1, true, ethers.ZeroHash))
      .to.be.revertedWith("Missing telemetry hash");
    await expect(deInsure.connect(oracle1).submitSpoilageVote(1, true, ethers.keccak256(ethers.toUtf8Bytes("other"))))
      .to.be.revertedWith("Telemetry hash mismatch");
  });

  it("Should return escrow to insurer upon Safe Journey Completion", async function () {
    await deInsure.connect(insurer).fundEscrow({ value: coverageAmount });
    await deInsure.connect(client).payPremium({ value: premium });

    const insurerBalanceBefore = await ethers.provider.getBalance(insurer.address);

    await expect(deInsure.connect(insurer).completeJourneySafe())
      .to.emit(deInsure, "StateChanged")
      .withArgs(4) // State.Completed_Safe
      .to.emit(deInsure, "SafeCompletion")
      .withArgs(insurer.address, coverageAmount);

    expect(await deInsure.currentState()).to.equal(4);
  });

  it("does not let a negative observation block a later claim", async function () {
    await deInsure.fundEscrow({ value: coverageAmount });
    await deInsure.connect(client).payPremium({ value: premium });
    const healthy = ethers.id("healthy record");
    const spoiled = ethers.id("later validated spoilage");
    await deInsure.connect(oracle2).submitSpoilageVote(1, false, healthy);
    expect(await deInsure.journeyTelemetryHash(1)).to.equal(ethers.ZeroHash);
    for (const oracle of [oracle1, oracle2, oracle3]) {
      await deInsure.connect(oracle).submitSpoilageVote(1, true, spoiled);
    }
    expect(await deInsure.currentState()).to.equal(3);
  });

  it("cannot return escrow while an approved claim is being attested", async function () {
    await deInsure.fundEscrow({ value: coverageAmount });
    await deInsure.connect(client).payPremium({ value: premium });
    await deInsure.connect(oracle1).submitSpoilageVote(1, true, ethers.id("claim evidence"));
    await expect(deInsure.completeJourneySafe()).to.be.revertedWith("Claim attestation pending");
  });

  it("rejects votes for another journey", async function () {
    await deInsure.fundEscrow({ value: coverageAmount });
    await deInsure.connect(client).payPremium({ value: premium });
    await expect(deInsure.connect(oracle1).submitSpoilageVote(2, true, ethers.id("claim")))
      .to.be.revertedWith("Wrong journey");
  });
});
