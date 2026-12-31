// Deploys the token contract. The steps before and after it are in docs/deployment.md.
const hre = require("hardhat");

async function main() {
  const { ethers } = hre;
  const gameServer = process.env.GAME_SERVER_ADDRESS;
  // A contract with a wrong signer would refuse every withdrawal.
  if (!ethers.isAddress(gameServer) || gameServer === ethers.ZeroAddress) {
    throw new Error("Set GAME_SERVER_ADDRESS to the address that signs the withdrawals. The backend prints it when it starts.");
  }
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("Set DEPLOYER_PRIVATE_KEY to the key of the wallet that pays for this and becomes the admin.");

  console.log("Network:", hre.network.name);
  console.log("Deployer and admin:", deployer.address);
  console.log("Game server:", ethers.getAddress(gameServer));

  const token = await ethers.deployContract("SpaceCargoToken", [gameServer, deployer.address]);
  // Printed before anything else can fail: from here on the transaction is paid for.
  console.log("SpaceCargoToken address:", await token.getAddress());
  await token.waitForDeployment();

  const accepted = await token.hasRole(await token.GAME_SERVER_ROLE(), gameServer);
  if (!accepted) throw new Error("The contract does not accept the game server.");
  console.log("Deployed. The contract accepts the game server.");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
