const { expect } = require("chai");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ethers } = require("hardhat");
const { ADDRESS_FILES, addressIn, serveDeployment, writeAddress } = require("../scripts/deploy");

describe("Deployment page", function () {
  let wallet, gameServer, stranger, servers;

  beforeEach(async function () {
    [wallet, gameServer, stranger] = await ethers.getSigners();
    servers = [];
  });
  afterEach(function () {
    for (const server of servers) server.close();
  });

  async function open(options = {}) {
    const done = [];
    const chain = { chainId: "0x7a69", chainName: "Test" };
    const { server, url } = await serveDeployment({ gameServer: gameServer.address, oldAddress: null, chain, port: 0, onDone: (address) => done.push(address), ...options });
    servers.push(server);
    const page = await (await fetch(url)).text();
    const [run] = page.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/);
    const post = async (step, body, headers = { "x-run": run }) => {
      const response = await fetch(url + step, { method: "POST", headers, body: JSON.stringify(body) });
      return { status: response.status, ...(await response.json()) };
    };
    /** What the wallet does after the click. */
    const send = (transaction) => ethers.provider.send("eth_sendTransaction", [{ from: wallet.address, ...transaction }]);
    return { done, page, post, send };
  }

  it("Should deploy a contract that accepts the game server and has the wallet as its admin", async function () {
    const { done, page, post, send } = await open();
    expect(page).to.contain(gameServer.address);
    const { data } = await post("prepare", { from: wallet.address });
    const { address } = await post("finish", { hash: await send({ data }) });
    expect(done).to.deep.equal([address]);

    const token = await ethers.getContractAt("SpaceCargoToken", address);
    expect(await token.hasRole(await token.GAME_SERVER_ROLE(), gameServer.address)).to.be.true;
    expect(await token.hasRole(await token.ADMIN_ROLE(), wallet.address)).to.be.true;
    expect(await token.hasRole(await token.ADMIN_ROLE(), gameServer.address)).to.be.false;
  });

  it("Should refuse the address of the old contract, a wrong signer, and a transaction without a contract", async function () {
    const nonce = await ethers.provider.getTransactionCount(wallet.address);
    const old = await open({ oldAddress: ethers.getCreateAddress({ from: wallet.address, nonce }) });
    const { data } = await old.post("prepare", { from: wallet.address });
    const again = await old.post("finish", { hash: await old.send({ data }) });
    expect(again.status).to.equal(400);
    expect(again.error).to.contain("old signatures would work again");

    const other = await open({ gameServer: stranger.address });
    const wrong = await other.post("finish", { hash: await other.send({ data }) });
    expect(wrong.error).to.contain("does not accept the address");

    const none = await other.post("finish", { hash: await other.send({ to: stranger.address, value: "0x1" }) });
    expect(none.error).to.contain("There is no new contract");
    expect([...old.done, ...other.done]).to.be.empty;
  });

  it("Should answer only its own page", async function () {
    const { post } = await open();
    expect((await post("prepare", { from: wallet.address }, {})).status).to.equal(403);
    expect((await post("prepare", { from: wallet.address }, { "x-run": "guessed" })).status).to.equal(403);
  });

  it("Should write the new address into the game and the backend", function () {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "scr-"));
    try {
      for (const [index, file] of ADDRESS_FILES.entries()) {
        const copy = path.join(folder, `${index}.ts`);
        fs.copyFileSync(file, copy);
        const before = addressIn(copy);
        expect(before).to.equal(addressIn(ADDRESS_FILES[0]));
        writeAddress(copy, stranger.address);
        expect(fs.readFileSync(copy, "utf8")).to.equal(fs.readFileSync(file, "utf8").replace(before, stranger.address));
      }
    } finally {
      fs.rmSync(folder, { recursive: true });
    }
  });
});
