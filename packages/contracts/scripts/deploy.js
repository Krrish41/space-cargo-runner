// Deploys the token contract. It opens a page on this computer, and the wallet in the browser pays and
// signs there, so no private key has to lie in a file. The steps around it are in docs/deployment.md.
const { exec } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { createServer } = require("node:http");
const path = require("node:path");
const { artifacts, ethers, network } = require("hardhat");

const PORT = 5191;

/** The two files that name the contract in use. */
const ADDRESS_FILES = ["apps/backend/src/lib/chain.ts", "apps/frontend/src/contracts/SpaceCargoToken.ts"].map((file) => path.join(__dirname, "../../..", file));
const ADDRESS = /(?<=CONTRACT(?:_ADDRESS)? = ')0x[0-9a-fA-F]{40}(?=')/;
const addressIn = (file) => fs.readFileSync(file, "utf8").match(ADDRESS)[0];
const writeAddress = (file, address) => fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(ADDRESS, address));

/** With the names from the public list of networks (chainid.network). MetaMask warns about others. */
const NETWORKS = {
  34: { chainName: "SecureChain Mainnet", nativeCurrency: { name: "SecureChain", symbol: "SCAI", decimals: 18 }, blockExplorerUrls: ["https://explorer.securechain.ai"] },
  3434: { chainName: "SecureChain Testnet", nativeCurrency: { name: "SCAI", symbol: "SCAI", decimals: 18 }, blockExplorerUrls: ["https://testnet.securechain.ai"] },
};

/** Asks again every two seconds, because a block takes a moment and one node can lag behind another. */
async function untilAnswered(question) {
  for (let tries = 0; tries < 150; tries += 1) {
    const answer = await question().catch(() => null);
    if (answer !== null) return answer;
    await new Promise((next) => setTimeout(next, 2000));
  }
  throw new Error("The network has not confirmed it after five minutes. Look at the transaction in your wallet before you try again.");
}

/** The transaction that this wallet has to send. The wallet becomes the admin of the contract. */
async function prepare(gameServer, from) {
  const { abi, bytecode } = await artifacts.readArtifact("SpaceCargoToken");
  const { data } = await new ethers.ContractFactory(abi, bytecode).getDeployTransaction(gameServer, from);
  return { data };
}

/** Waits for the transaction, and checks the contract that it made. */
async function finish(gameServer, oldAddress, hash) {
  const { status, contractAddress } = await untilAnswered(() => ethers.provider.getTransactionReceipt(hash));
  if (status !== 1 || !contractAddress) throw new Error("The network refused the transaction. There is no new contract.");
  const address = ethers.getAddress(contractAddress);
  // It happens if the network was reset and the wallet starts counting from the beginning.
  if (address === oldAddress) throw new Error("The new contract has the address of the old one, and old signatures would work again. Reload the page and deploy once more.");
  const token = await ethers.getContractAt("SpaceCargoToken", address, ethers.provider);
  const accepted = await untilAnswered(() => token.hasRole(ethers.id("GAME_SERVER_ROLE"), gameServer));
  if (!accepted) throw new Error(`The contract ${address} does not accept the address that signs the withdrawals.`);
  return { address };
}

/** Runs in the browser. */
async function deployWithWallet(run, chain) {
  const button = document.querySelector("button");
  const say = (text) => (document.querySelector("[role=status]").textContent = text);
  const ask = (method, ...params) => window.ethereum.request({ method, params });
  const post = async (step, body) => {
    const response = await fetch(`/${step}`, { method: "POST", headers: { "x-run": run }, body: JSON.stringify(body) });
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    return answer;
  };
  let sent = false;
  button.disabled = true;
  try {
    if (!window.ethereum) throw new Error(`There is no wallet in this browser. Open ${location.href} in the browser that has MetaMask.`);
    say("Answer the questions of your wallet.");
    await ask("eth_requestAccounts");
    if (Number(await ask("eth_chainId")) !== Number(chain.chainId)) {
      await ask("wallet_switchEthereumChain", { chainId: chain.chainId }).catch(async (error) => {
        if (error.code === 4001) throw error;
        await ask("wallet_addEthereumChain", chain);
        // MetaMask shares the account with a new network only after the page has asked for it again.
        await ask("wallet_requestPermissions", { eth_accounts: {} });
      });
    }
    const [from] = await ask("eth_accounts");
    const { data } = await post("prepare", { from });
    const hash = await ask("eth_sendTransaction", { from, data });
    sent = true;
    say("Sent. The contract is checked as soon as the network has confirmed it.");
    const { address } = await post("finish", { hash });
    say(`Done. The new contract is ${address}. You can close this page.`);
  } catch (error) {
    say(error.code === 4001 ? "You said no in the wallet. Nothing was sent." : error.message);
  }
  // After a paid transaction, a second click would pay for another contract.
  button.disabled = sent;
}

const pageFor = (run, chain, gameServer) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Deploy the token contract</title>
<style>
  body { max-width: 36rem; margin: 3rem auto; padding: 0 1rem; font: 1.05rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
  dt { font-weight: 600; }
  dd { margin: 0 0 1rem; }
  button { padding: .6rem 1.2rem; font: inherit; }
</style>
<h1>Deploy the token contract</h1>
<p>Your wallet pays for it, about 0.0015 SCAI, and becomes the admin of the contract. This cannot be undone.</p>
<dl>
  <dt>Network</dt><dd>${chain.chainName}</dd>
  <dt>Address that signs the withdrawals</dt><dd>${gameServer}</dd>
</dl>
<button>Deploy with my wallet</button>
<p role="status"></p>
<script>
  ${deployWithWallet}
  document.querySelector("button").onclick = () => deployWithWallet(${JSON.stringify(run)}, ${JSON.stringify(chain)});
</script>
`;

/** Serves the page on this computer. onDone gets the address of the new contract. */
async function serveDeployment({ gameServer, oldAddress, chain, port, onDone }) {
  const run = randomUUID();
  let host;
  const server = createServer(async (request, response) => {
    const answer = (status, type, body) => response.writeHead(status, { "content-type": type }).end(body);
    // Other sites in the same browser can reach this port too. They know neither the right host nor the run.
    if (request.headers.host !== host) return answer(403, "text/plain", "Forbidden");
    if (request.method === "GET") return answer(200, "text/html", pageFor(run, chain, gameServer));
    if (request.headers["x-run"] !== run) return answer(403, "application/json", '{"error":"Reload the page."}');
    try {
      let body = "";
      for await (const part of request) body += part;
      const { from, hash } = JSON.parse(body);
      const result = request.url === "/prepare" ? await prepare(gameServer, from) : await finish(gameServer, oldAddress, hash);
      if (result.address) onDone(result.address);
      answer(200, "application/json", JSON.stringify(result));
    } catch (error) {
      console.error(error.message);
      answer(400, "application/json", JSON.stringify({ error: error.message }));
    }
  });
  await new Promise((ready, failed) => server.once("error", failed).listen(port, "127.0.0.1", ready));
  host = `127.0.0.1:${server.address().port}`;
  return { server, url: `http://${host}/` };
}

async function main() {
  const gameServer = process.env.GAME_SERVER_ADDRESS;
  // A contract with a wrong signer would refuse every withdrawal.
  if (!ethers.isAddress(gameServer) || gameServer === ethers.ZeroAddress) {
    throw new Error("Set GAME_SERVER_ADDRESS to the address that signs the withdrawals. The admin panel shows it.");
  }
  const { chainId, url: rpcUrl } = network.config;
  if (!NETWORKS[chainId]) throw new Error("Use npm run deploy:mainnet or npm run deploy:testnet.");
  const live = chainId === 34;

  const { server, url } = await serveDeployment({
    gameServer: ethers.getAddress(gameServer),
    oldAddress: live ? addressIn(ADDRESS_FILES[0]) : null,
    chain: { chainId: ethers.toQuantity(chainId), rpcUrls: [rpcUrl], ...NETWORKS[chainId] },
    port: PORT,
    onDone(address) {
      console.log("SpaceCargoToken address:", address);
      if (live) {
        for (const file of ADDRESS_FILES) writeAddress(file, address);
        console.log("The game and the backend now name this contract. Run the tests, commit and push.");
      }
      server.close();
    },
  });
  console.log(`Open ${url} in the browser that has your wallet.`);
  if (process.platform === "win32") exec(`start ${url}`);
}

module.exports = { ADDRESS_FILES, addressIn, serveDeployment, writeAddress };

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
