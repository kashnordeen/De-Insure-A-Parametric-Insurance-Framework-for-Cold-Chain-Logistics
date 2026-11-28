const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const signers = await hre.ethers.getSigners();
  const insurer = signers[0];
  if (!insurer) throw new Error("Configure a deployer for this network");
  const local = ["localhost", "hardhat"].includes(hre.network.name);
  const addresses = local ? signers.slice(1, 5).map(signer => signer.address)
    : ["CLIENT_ADDRESS", "ORACLE_A_ADDRESS", "ORACLE_B_ADDRESS", "ORACLE_C_ADDRESS"].map(name => {
      if (!hre.ethers.isAddress(process.env[name] || "")) throw new Error(`Configure ${name} explicitly`);
      return process.env[name];
    });
  if (addresses.length !== 4) throw new Error("Four client/oracle addresses are required");
  const [client, oracle1, oracle2, oracle3] = addresses;

  console.log("Deploying DeInsure Smart Contract on network:", hre.network.name);
  console.log("Insurer (Deployer):", insurer.address);
  console.log("Client:", client);
  console.log("Oracle 1:", oracle1);
  console.log("Oracle 2:", oracle2);
  console.log("Oracle 3:", oracle3);

  const premium = hre.ethers.parseEther("0.01"); // 0.01 ETH
  const coverage = hre.ethers.parseEther("0.1"); // 0.1 ETH

  const DeInsure = await hre.ethers.getContractFactory("DeInsure");
  const deInsure = await DeInsure.deploy(
    client, oracle1, oracle2, oracle3,
    premium,
    coverage
  );

  await deInsure.waitForDeployment();
  const receipt = await deInsure.deploymentTransaction().wait();
  const contractAddress = await deInsure.getAddress();

  console.log("DeInsure contract deployed to:", contractAddress);

  const artifactPath = path.join(__dirname, "../artifacts/contracts/DeInsure.sol/DeInsure.json");
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));

  const deploymentData = {
    address: contractAddress,
    network: hre.network.name,
    abi: artifact.abi,
    insurer: insurer.address,
    client,
    oracles: [oracle1, oracle2, oracle3],
    premium: premium.toString(),
    coverage: coverage.toString(),
    deployedAt: new Date().toISOString()
  };
  deploymentData.chainId = Number((await hre.ethers.provider.getNetwork()).chainId);
  deploymentData.transactionHash = receipt.hash;
  deploymentData.blockHash = receipt.blockHash;
  deploymentData.blockNumber = receipt.blockNumber;

  let outputPath = path.join(__dirname, hre.network.name === "localhost"
    ? "../deployed_contract.local.json" : "../deployed_contract.json");
  if (process.env.DEINSURE_LOCAL_MANIFEST_OUTPUT) {
    if (hre.network.name !== 'localhost') throw new Error('Staged manifests require the local network');
    const stagingRoot = fs.realpathSync(path.join(__dirname, '../../.local-appdata'));
    const requested = path.resolve(process.env.DEINSURE_LOCAL_MANIFEST_OUTPUT);
    const parent = fs.realpathSync(path.dirname(requested));
    const relative = path.relative(stagingRoot, parent);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Manifest staging must stay below the private project folder');
    outputPath = path.join(parent, path.basename(requested));
  }
  fs.writeFileSync(outputPath, JSON.stringify(deploymentData, null, 2));
  console.log("Deployment details saved to:", outputPath);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
