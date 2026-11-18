const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  if (hre.network.name !== "localhost") {
    throw new Error("Demo funding is allowed only on the localhost Hardhat network");
  }
  const details = JSON.parse(fs.readFileSync(path.join(__dirname, "../deployed_contract.local.json"), "utf8"));
  if (details.network !== "localhost") {
    throw new Error("Deploy the contract to localhost first");
  }
  const provider = hre.ethers.provider;
  if ((await provider.getCode(details.address)) === "0x") {
    throw new Error("The deployment address has no contract on this local chain");
  }
  const contract = await hre.ethers.getContractAt("DeInsure", details.address);
  const insurer = await hre.ethers.getSigner(details.insurer);
  const client = await hre.ethers.getSigner(details.client);
  const state = await contract.currentState();
  if (state === 0n) {
    await (await contract.connect(insurer).fundEscrow({ value: BigInt(details.coverage) })).wait();
  }
  if (await contract.currentState() === 1n) {
    await (await contract.connect(client).payPremium({ value: BigInt(details.premium) })).wait();
  }
  if (await contract.currentState() !== 2n) {
    throw new Error("Policy is not active after local funding");
  }
  console.log("Local demo policy is active; signed telemetry can now trigger settlement.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
