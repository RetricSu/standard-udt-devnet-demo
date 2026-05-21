const path = require("path");
const { execFileSync } = require("child_process");
const dotenv = require("dotenv");
const ccc = require("@ckb-ccc/core");

dotenv.config({ quiet: true });

const DEPLOYED = require("../deployment/devnet-scripts.json").devnet;
const SYSTEM = require("../deployment/system-scripts.json").devnet;

const OWNER_PRIVKEY =
  process.env.PRIVATE_KEY ||
  "0x6109170b275a09ad54877b82f7d9930f88cab5717d484fb4741ae9d1dd078cd6";

const OWNER_ADDRESS =
  "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvwg2cen8extgq8s5puft8vf40px3f599cytcyd8";
const USER1_ADDRESS =
  "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqt435c3epyrupszm7khk6weq5lrlyt52lg48ucew";

const CKB = (n) => ccc.fixedPointFrom(n);
const UDT = (n) => ccc.hexFrom(ccc.numLeToBytes(BigInt(n), 16));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const encoderManifest = path.resolve(
  __dirname,
  "../tools/udt-encoder/Cargo.toml",
);

function runEncoder(...args) {
  return execFileSync(
    "cargo",
    ["run", "--quiet", "--manifest-path", encoderManifest, "--", ...args],
    { encoding: "utf8" },
  ).trim();
}

function deployedScript(name, args) {
  const item = DEPLOYED[name];
  if (!item) {
    throw new Error(`missing deployed script: ${name}`);
  }
  return {
    codeHash: item.codeHash,
    hashType: item.hashType,
    args,
  };
}

function depList(name) {
  return (DEPLOYED[name]?.cellDeps || []).map((d) => d.cellDep);
}

function scriptHash(script) {
  return ccc.hashCkb(ccc.Script.from(script).toBytes());
}

async function first(gen, hint) {
  for await (const item of gen) return item;
  throw new Error(`no cell found: ${hint}`);
}

async function getSingletonByType(client, type, hint) {
  const cell = await client.findSingletonCellByType(type, true);
  if (!cell) throw new Error(`missing singleton type cell: ${hint}`);
  return cell;
}

function udtAmountFromCell(cell) {
  return ccc.numLeFromBytes(ccc.bytesFrom(cell.outputData).slice(0, 16));
}

async function sendAndWait(client, signer, label, tx, allowFailure = false) {
  try {
    await tx.completeInputsByCapacity(signer);
    await tx.completeFeeBy(signer, 1000);
    const txHash = await signer.sendTransaction(tx);
    await client.waitTransaction(txHash, 0, 120000, 1000);
    console.log(`[OK] ${label}: ${txHash}`);
    return txHash;
  } catch (err) {
    if (allowFailure) {
      const msg = err && err.message ? err.message : String(err);
      console.log(`[EXPECTED_FAIL] ${label}: ${msg}`);
      return null;
    }
    throw err;
  }
}

function txBase() {
  return ccc.Transaction.from({});
}

async function main() {
  const knownScripts = {
    [ccc.KnownScript.Secp256k1Blake160]: SYSTEM.secp256k1_blake160_sighash_all
      .script,
    [ccc.KnownScript.Secp256k1Multisig]: SYSTEM.secp256k1_blake160_multisig_all
      .script,
    [ccc.KnownScript.NervosDao]: SYSTEM.dao.script,
    [ccc.KnownScript.AnyoneCanPay]: SYSTEM.anyone_can_pay.script,
    [ccc.KnownScript.OmniLock]: SYSTEM.omnilock.script,
    [ccc.KnownScript.XUdt]: SYSTEM.xudt.script,
    [ccc.KnownScript.TypeId]: {
      codeHash:
        "0x00000000000000000000000000000000000000000000000000545950455f4944",
      hashType: "type",
      cellDeps: [],
    },
  };

  const client = new ccc.ClientPublicTestnet({
    url: "http://127.0.0.1:28114",
    fallbacks: ["http://127.0.0.1:8114"],
    scripts: knownScripts,
  });

  const signer = new ccc.SignerCkbPrivateKey(client, OWNER_PRIVKEY);
  const ownerAddr = await signer.getRecommendedAddressObj();
  const user1Addr = await ccc.Address.fromString(USER1_ADDRESS, client);

  const ownerLock = ownerAddr.script;
  const user1Lock = user1Addr.script;
  const ownerLockHash = scriptHash(ownerLock);
  const user1LockHash = scriptHash(user1Lock);

  console.log(`Owner lock hash: ${ownerLockHash}`);
  console.log(`User1 lock hash: ${user1LockHash}`);

  const alwaysSuccessLock = deployedScript("always_success", "0x");

  const sudtMetaBytes = runEncoder("sudt-meta-untracked", ownerLockHash);
  const xudtMetaDisabled = runEncoder(
    "xudt-meta",
    "0x00",
    ownerLockHash,
    ownerLockHash,
  );
  const xudtMetaBlacklist = runEncoder(
    "xudt-meta",
    "0x02",
    ownerLockHash,
    ownerLockHash,
  );
  const accessEmpty = runEncoder("access-shard", "-");
  const accessWithUser1 = runEncoder("access-shard", user1LockHash);

  // 1) Create sUDT metadata cell (untracked)
  const sudtMetaFunding = await first(
    signer.findCells({ scriptLenRange: [0, 1], outputDataLenRange: [0, 1] }, true),
    "funding for sudt-meta",
  );
  const sudtMetaType = deployedScript(
    "sudt-meta",
    ccc.hashTypeId(sudtMetaFunding, 0),
  );
  const sudtType = deployedScript("sudt", scriptHash(sudtMetaType));

  const txCreateSudtMeta = txBase();
  txCreateSudtMeta.addInput(sudtMetaFunding);
  txCreateSudtMeta.addOutput(
    { capacity: CKB("800"), lock: alwaysSuccessLock, type: sudtMetaType },
    sudtMetaBytes,
  );
  txCreateSudtMeta.addCellDeps(depList("sudt-meta"));
  await sendAndWait(client, signer, "create sudt-meta", txCreateSudtMeta);

  // 2) Mint sUDT to owner
  const sudtMetaCell = await getSingletonByType(client, sudtMetaType, "sudt-meta");
  const txMintSudt = txBase();
  txMintSudt.addOutput(
    { capacity: CKB("400"), lock: ownerLock, type: sudtType },
    UDT(1000),
  );
  txMintSudt.addCellDeps(depList("sudt"));
  txMintSudt.addCellDeps({ outPoint: sudtMetaCell.outPoint, depType: "code" });
  await sendAndWait(client, signer, "mint sUDT", txMintSudt);

  // 3) Transfer sUDT owner -> user1
  const ownerSudtCell = await first(
    client.findCellsByLock(ownerLock, sudtType, true),
    "owner sudt cell",
  );
  const ownerSudtAmount = udtAmountFromCell(ownerSudtCell);
  const txTransferSudt = txBase();
  txTransferSudt.addInput(ownerSudtCell);
  txTransferSudt.addOutput(
    { capacity: CKB("400"), lock: user1Lock, type: sudtType },
    UDT(300),
  );
  txTransferSudt.addOutput(
    { capacity: CKB("400"), lock: ownerLock, type: sudtType },
    UDT(ownerSudtAmount - 300n),
  );
  txTransferSudt.addCellDeps(depList("sudt"));
  await sendAndWait(client, signer, "transfer sUDT", txTransferSudt);

  // 4) Create xUDT metadata cell (disabled mode)
  const xudtMetaFunding = await first(
    signer.findCells({ scriptLenRange: [0, 1], outputDataLenRange: [0, 1] }, true),
    "funding for xudt-meta",
  );
  const xudtMetaType = deployedScript(
    "xudt-meta",
    ccc.hashTypeId(xudtMetaFunding, 0),
  );
  const xudtType = deployedScript("xudt", scriptHash(xudtMetaType));
  const accessType = deployedScript("access-list", scriptHash(xudtMetaType));

  const txCreateXudtMeta = txBase();
  txCreateXudtMeta.addInput(xudtMetaFunding);
  txCreateXudtMeta.addOutput(
    { capacity: CKB("900"), lock: alwaysSuccessLock, type: xudtMetaType },
    xudtMetaDisabled,
  );
  txCreateXudtMeta.addCellDeps(depList("xudt-meta"));
  await sendAndWait(client, signer, "create xudt-meta (disabled)", txCreateXudtMeta);

  // 5) Mint xUDT to owner
  let xudtMetaCell = await getSingletonByType(client, xudtMetaType, "xudt-meta");
  const txMintXudt = txBase();
  txMintXudt.addOutput(
    { capacity: CKB("400"), lock: ownerLock, type: xudtType },
    UDT(1000),
  );
  txMintXudt.addCellDeps(depList("xudt"));
  txMintXudt.addCellDeps({ outPoint: xudtMetaCell.outPoint, depType: "code" });
  await sendAndWait(client, signer, "mint xUDT", txMintXudt);

  // 6) Transfer xUDT owner -> user1 (access disabled)
  let ownerXudtCell = await first(
    client.findCellsByLock(ownerLock, xudtType, true),
    "owner xudt cell",
  );
  let ownerXudtAmount = udtAmountFromCell(ownerXudtCell);
  const txTransferXudtDisabled = txBase();
  txTransferXudtDisabled.addInput(ownerXudtCell);
  txTransferXudtDisabled.addOutput(
    { capacity: CKB("400"), lock: user1Lock, type: xudtType },
    UDT(200),
  );
  txTransferXudtDisabled.addOutput(
    { capacity: CKB("400"), lock: ownerLock, type: xudtType },
    UDT(ownerXudtAmount - 200n),
  );
  txTransferXudtDisabled.addCellDeps(depList("xudt"));
  txTransferXudtDisabled.addCellDeps({ outPoint: xudtMetaCell.outPoint, depType: "code" });
  await sendAndWait(
    client,
    signer,
    "transfer xUDT (access disabled)",
    txTransferXudtDisabled,
  );

  // 7) Enable blacklist mode and create full-domain empty AccessList shard
  xudtMetaCell = await getSingletonByType(client, xudtMetaType, "xudt-meta before blacklist");
  const txEnableBlacklist = txBase();
  txEnableBlacklist.addInput(xudtMetaCell);
  txEnableBlacklist.addOutput(
    { capacity: CKB("900"), lock: alwaysSuccessLock, type: xudtMetaType },
    xudtMetaBlacklist,
  );
  txEnableBlacklist.addOutput(
    { capacity: CKB("500"), lock: alwaysSuccessLock, type: accessType },
    accessEmpty,
  );
  txEnableBlacklist.addCellDeps(depList("xudt-meta"));
  txEnableBlacklist.addCellDeps(depList("access-list"));
  txEnableBlacklist.addCellDeps(depList("always_success"));
  await sendAndWait(client, signer, "enable xUDT blacklist", txEnableBlacklist);

  // 8) Add user1 lock hash to blacklist
  let accessCell = await getSingletonByType(client, accessType, "access-list before add");
  xudtMetaCell = await getSingletonByType(client, xudtMetaType, "xudt-meta dep for access-list update");

  const txAddBlacklist = txBase();
  txAddBlacklist.addInput(accessCell);
  txAddBlacklist.addOutput(
    { capacity: CKB("500"), lock: alwaysSuccessLock, type: accessType },
    accessWithUser1,
  );
  txAddBlacklist.addCellDeps(depList("access-list"));
  txAddBlacklist.addCellDeps(depList("always_success"));
  txAddBlacklist.addCellDeps({ outPoint: xudtMetaCell.outPoint, depType: "code" });
  await sendAndWait(client, signer, "add blacklist entry(user1)", txAddBlacklist);

  // 9) (Expected fail) transfer to blacklisted user1
  accessCell = await getSingletonByType(client, accessType, "access-list with user1 blacklisted");
  xudtMetaCell = await getSingletonByType(client, xudtMetaType, "xudt-meta in blacklist mode");
  ownerXudtCell = await first(
    client.findCellsByLock(ownerLock, xudtType, true),
    "owner xudt for blacklist fail case",
  );
  ownerXudtAmount = udtAmountFromCell(ownerXudtCell);

  const txBlacklistFail = txBase();
  txBlacklistFail.addInput(ownerXudtCell);
  txBlacklistFail.addOutput(
    { capacity: CKB("400"), lock: user1Lock, type: xudtType },
    UDT(50),
  );
  txBlacklistFail.addOutput(
    { capacity: CKB("400"), lock: ownerLock, type: xudtType },
    UDT(ownerXudtAmount - 50n),
  );
  txBlacklistFail.addCellDeps(depList("xudt"));
  txBlacklistFail.addCellDeps({ outPoint: xudtMetaCell.outPoint, depType: "code" });
  txBlacklistFail.addCellDeps({ outPoint: accessCell.outPoint, depType: "code" });
  await sendAndWait(
    client,
    signer,
    "transfer xUDT to blacklisted user1 (should fail)",
    txBlacklistFail,
    true,
  );

  // 10) Remove user1 from blacklist
  accessCell = await getSingletonByType(client, accessType, "access-list before remove");
  xudtMetaCell = await getSingletonByType(client, xudtMetaType, "xudt-meta dep before remove");

  const txRemoveBlacklist = txBase();
  txRemoveBlacklist.addInput(accessCell);
  txRemoveBlacklist.addOutput(
    { capacity: CKB("500"), lock: alwaysSuccessLock, type: accessType },
    accessEmpty,
  );
  txRemoveBlacklist.addCellDeps(depList("access-list"));
  txRemoveBlacklist.addCellDeps(depList("always_success"));
  txRemoveBlacklist.addCellDeps({ outPoint: xudtMetaCell.outPoint, depType: "code" });
  await sendAndWait(client, signer, "remove blacklist entry(user1)", txRemoveBlacklist);

  // 11) Transfer xUDT owner -> user1 (blacklist active but user1 removed)
  accessCell = await getSingletonByType(client, accessType, "access-list empty proof");
  xudtMetaCell = await getSingletonByType(client, xudtMetaType, "xudt-meta after remove");
  ownerXudtCell = await first(
    client.findCellsByLock(ownerLock, xudtType, true),
    "owner xudt final transfer",
  );
  ownerXudtAmount = udtAmountFromCell(ownerXudtCell);

  const txTransferXudtAfterRemove = txBase();
  txTransferXudtAfterRemove.addInput(ownerXudtCell);
  txTransferXudtAfterRemove.addOutput(
    { capacity: CKB("400"), lock: user1Lock, type: xudtType },
    UDT(100),
  );
  txTransferXudtAfterRemove.addOutput(
    { capacity: CKB("400"), lock: ownerLock, type: xudtType },
    UDT(ownerXudtAmount - 100n),
  );
  txTransferXudtAfterRemove.addCellDeps(depList("xudt"));
  txTransferXudtAfterRemove.addCellDeps({ outPoint: xudtMetaCell.outPoint, depType: "code" });
  txTransferXudtAfterRemove.addCellDeps({ outPoint: accessCell.outPoint, depType: "code" });
  await sendAndWait(
    client,
    signer,
    "transfer xUDT after blacklist remove",
    txTransferXudtAfterRemove,
  );

  // Final balances
  const ownerSudt = await first(client.findCellsByLock(ownerLock, sudtType, true), "owner sudt final");
  const user1Sudt = await first(client.findCellsByLock(user1Lock, sudtType, true), "user1 sudt final");
  const ownerXudtFinal = await first(client.findCellsByLock(ownerLock, xudtType, true), "owner xudt final");
  const user1XudtFinal = await first(client.findCellsByLock(user1Lock, xudtType, true), "user1 xudt final");

  console.log("\n=== Final Token Balances ===");
  console.log(`sUDT owner: ${udtAmountFromCell(ownerSudt).toString()}`);
  console.log(`sUDT user1: ${udtAmountFromCell(user1Sudt).toString()}`);
  console.log(`xUDT owner: ${udtAmountFromCell(ownerXudtFinal).toString()}`);
  console.log(`xUDT user1: ${udtAmountFromCell(user1XudtFinal).toString()}`);

  console.log("\nDemo complete.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
