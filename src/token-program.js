/**
 * SPL Token Program implementation.
 * Program ID: TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA
 *
 * Token Account Data Layout (165 bytes):
 *   [32 bytes mint][32 bytes owner][8 bytes amount (u64 LE)]
 *   [36 bytes delegate option][1 byte state]
 *   [12 bytes isNative option][8 bytes delegatedAmount (u64 LE)]
 *   [36 bytes closeAuthority option]
 *
 * Mint Data Layout (82 bytes):
 *   [4 bytes mintAuthorityOption (u32 LE)][32 bytes mintAuthority]
 *   [8 bytes supply (u64 LE)][1 byte decimals][1 byte isInitialized]
 *   [4 bytes freezeAuthorityOption (u32 LE)][32 bytes freezeAuthority]
 *
 * Supported instructions:
 *   - InitializeMint2 (disc=20)
 *   - InitializeAccount3 (disc=18)
 *   - MintTo (disc=7)
 *   - Transfer (disc=3)
 *   - TransferChecked (disc=12)
 *   - Burn (disc=8)
 *   - CloseAccount (disc=9)
 */

const bs58 = require('bs58');

const bs58Encode = (buf) => (bs58.default ? bs58.default.encode(buf) : bs58.encode(buf));
const bs58Decode = (str) => (bs58.default ? bs58.default.decode(str) : bs58.decode(str));

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

// ── Helpers to read/write token account and mint data ──

function readTokenAccount(data) {
  if (!data || data.length < 165) {
    throw new Error('Invalid token account data length');
  }
  return {
    mint: data.slice(0, 32),
    owner: data.slice(32, 64),
    amount: data.readBigUInt64LE(64),
    // delegate option at 72: 4 bytes option + 32 bytes pubkey
    delegateOption: data.readUInt32LE(72),
    delegate: data.slice(76, 108),
    state: data[108],
    // isNative option at 109: 4 bytes option + 8 bytes value
    isNativeOption: data.readUInt32LE(109),
    isNative: data.readBigUInt64LE(113),
    delegatedAmount: data.readBigUInt64LE(121),
    // closeAuthority option at 129: 4 bytes option + 32 bytes pubkey
    closeAuthorityOption: data.readUInt32LE(129),
    closeAuthority: data.slice(133, 165),
  };
}

function writeTokenAccountAmount(data, amount) {
  data.writeBigUInt64LE(amount, 64);
}

function readMint(data) {
  if (!data || data.length < 82) {
    throw new Error('Invalid mint data length');
  }
  return {
    mintAuthorityOption: data.readUInt32LE(0),
    mintAuthority: data.slice(4, 36),
    supply: data.readBigUInt64LE(36),
    decimals: data[44],
    isInitialized: data[45],
    freezeAuthorityOption: data.readUInt32LE(46),
    freezeAuthority: data.slice(50, 82),
  };
}

function writeMintSupply(data, supply) {
  data.writeBigUInt64LE(supply, 36);
}

// ── Main dispatcher ──

function executeTokenInstruction(instruction, accountKeys, accountStore, signers) {
  const data = instruction.data;
  if (data.length < 1) {
    throw new Error('Token instruction data too short');
  }

  const disc = data[0];

  switch (disc) {
    case 20:
      return initializeMint2(instruction, accountKeys, accountStore, data);
    case 18:
      return initializeAccount3(instruction, accountKeys, accountStore, data);
    case 7:
      return mintTo(instruction, accountKeys, accountStore, signers, data);
    case 3:
      return tokenTransfer(instruction, accountKeys, accountStore, signers, data);
    case 12:
      return transferChecked(instruction, accountKeys, accountStore, signers, data);
    case 8:
      return burn(instruction, accountKeys, accountStore, signers, data);
    case 9:
      return closeAccount(instruction, accountKeys, accountStore, signers);
    default:
      throw new Error(`Unknown token instruction discriminator: ${disc}`);
  }
}

// ── Instruction implementations ──

function initializeMint2(instruction, accountKeys, accountStore, data) {
  // disc(1) + decimals(1) + mintAuthority(32) + hasFreezeAuth(1) + freezeAuthority(32)
  if (data.length < 67) {
    throw new Error('InitializeMint2 data too short');
  }

  const decimals = data[1];
  const mintAuthority = data.slice(2, 34);
  const hasFreezeAuth = data[34];
  const freezeAuthority = data.slice(35, 67);

  const mintPubkey = accountKeys[instruction.accounts[0]];
  const mintAccount = accountStore.getAccount(mintPubkey);

  if (!mintAccount) {
    throw new Error('InitializeMint2: mint account does not exist');
  }

  // Check if already initialized
  if (mintAccount.data && mintAccount.data.length >= 82 && mintAccount.data[45] === 1) {
    throw new Error('InitializeMint2: mint already initialized');
  }

  // Ensure data is 82 bytes
  if (mintAccount.data.length < 82) {
    const newData = Buffer.alloc(82);
    mintAccount.data.copy(newData, 0, 0, Math.min(mintAccount.data.length, 82));
    mintAccount.data = newData;
  }

  const d = mintAccount.data;

  // mintAuthorityOption = 1
  d.writeUInt32LE(1, 0);
  // mintAuthority
  mintAuthority.copy(d, 4);
  // supply = 0
  d.writeBigUInt64LE(0n, 36);
  // decimals
  d[44] = decimals;
  // isInitialized = 1
  d[45] = 1;

  if (hasFreezeAuth) {
    d.writeUInt32LE(1, 46);
    freezeAuthority.copy(d, 50);
  } else {
    d.writeUInt32LE(0, 46);
    Buffer.alloc(32).copy(d, 50);
  }
}

function initializeAccount3(instruction, accountKeys, accountStore, data) {
  // disc(1) + owner(32)
  if (data.length < 33) {
    throw new Error('InitializeAccount3 data too short');
  }

  const ownerBytes = data.slice(1, 33);

  const accounts = instruction.accounts;
  const tokenAccountPubkey = accountKeys[accounts[0]];
  const mintPubkey = accountKeys[accounts[1]];

  const tokenAccount = accountStore.getAccount(tokenAccountPubkey);
  if (!tokenAccount) {
    throw new Error('InitializeAccount3: token account does not exist');
  }

  // Ensure data is 165 bytes
  if (tokenAccount.data.length < 165) {
    const newData = Buffer.alloc(165);
    tokenAccount.data.copy(newData, 0, 0, Math.min(tokenAccount.data.length, 165));
    tokenAccount.data = newData;
  }

  const d = tokenAccount.data;
  const mintBytes = bs58Decode(mintPubkey);

  // mint
  Buffer.from(mintBytes).copy(d, 0);
  // owner
  ownerBytes.copy(d, 32);
  // amount = 0
  d.writeBigUInt64LE(0n, 64);
  // delegate option = 0 (None)
  d.writeUInt32LE(0, 72);
  Buffer.alloc(32).copy(d, 76);
  // state = 1 (initialized)
  d[108] = 1;
  // isNative option = 0
  d.writeUInt32LE(0, 109);
  d.writeBigUInt64LE(0n, 113);
  // delegatedAmount = 0
  d.writeBigUInt64LE(0n, 121);
  // closeAuthority option = 0
  d.writeUInt32LE(0, 129);
  Buffer.alloc(32).copy(d, 133);
}

function mintTo(instruction, accountKeys, accountStore, signers, data) {
  // disc(1) + amount(8)
  if (data.length < 9) {
    throw new Error('MintTo data too short');
  }

  const amount = data.readBigUInt64LE(1);
  const accounts = instruction.accounts;

  const mintPubkey = accountKeys[accounts[0]];
  const destPubkey = accountKeys[accounts[1]];
  const authorityPubkey = accountKeys[accounts[2]];

  // Authority must be signer
  if (!signers.has(authorityPubkey)) {
    throw new Error('MintTo: authority must be a signer');
  }

  const mintAccount = accountStore.getAccount(mintPubkey);
  if (!mintAccount || mintAccount.data.length < 82) {
    throw new Error('MintTo: invalid mint account');
  }

  const mint = readMint(mintAccount.data);
  if (!mint.isInitialized) {
    throw new Error('MintTo: mint not initialized');
  }

  // Verify authority matches mint authority
  const mintAuthBase58 = bs58Encode(mint.mintAuthority);
  if (mintAuthBase58 !== authorityPubkey) {
    throw new Error('MintTo: authority does not match mint authority');
  }

  const destAccount = accountStore.getAccount(destPubkey);
  if (!destAccount || destAccount.data.length < 165) {
    throw new Error('MintTo: invalid destination token account');
  }

  const tokenData = readTokenAccount(destAccount.data);

  // Update destination amount
  const newAmount = tokenData.amount + amount;
  writeTokenAccountAmount(destAccount.data, newAmount);

  // Update mint supply
  const newSupply = mint.supply + amount;
  writeMintSupply(mintAccount.data, newSupply);
}

function tokenTransfer(instruction, accountKeys, accountStore, signers, data) {
  // disc(1) + amount(8)
  if (data.length < 9) {
    throw new Error('Token Transfer data too short');
  }

  const amount = data.readBigUInt64LE(1);
  const accounts = instruction.accounts;

  const sourcePubkey = accountKeys[accounts[0]];
  const destPubkey = accountKeys[accounts[1]];
  const ownerPubkey = accountKeys[accounts[2]];

  // Owner must be signer
  if (!signers.has(ownerPubkey)) {
    throw new Error('Token Transfer: owner must be a signer');
  }

  const sourceAccount = accountStore.getAccount(sourcePubkey);
  if (!sourceAccount || sourceAccount.data.length < 165) {
    throw new Error('Token Transfer: invalid source account');
  }

  const sourceData = readTokenAccount(sourceAccount.data);
  const sourceOwner58 = bs58Encode(sourceData.owner);

  if (sourceOwner58 !== ownerPubkey) {
    throw new Error('Token Transfer: owner does not match source account owner');
  }

  if (sourceData.amount < amount) {
    throw new Error('Token Transfer: insufficient token balance');
  }

  const destAccount = accountStore.getAccount(destPubkey);
  if (!destAccount || destAccount.data.length < 165) {
    throw new Error('Token Transfer: invalid destination account');
  }

  const destData = readTokenAccount(destAccount.data);

  writeTokenAccountAmount(sourceAccount.data, sourceData.amount - amount);
  writeTokenAccountAmount(destAccount.data, destData.amount + amount);
}

function transferChecked(instruction, accountKeys, accountStore, signers, data) {
  // disc(1) + amount(8) + decimals(1)
  if (data.length < 10) {
    throw new Error('TransferChecked data too short');
  }

  const amount = data.readBigUInt64LE(1);
  const decimals = data[9];
  const accounts = instruction.accounts;

  const sourcePubkey = accountKeys[accounts[0]];
  const mintPubkey = accountKeys[accounts[1]];
  const destPubkey = accountKeys[accounts[2]];
  const ownerPubkey = accountKeys[accounts[3]];

  // Verify decimals matches mint
  const mintAccount = accountStore.getAccount(mintPubkey);
  if (!mintAccount || mintAccount.data.length < 82) {
    throw new Error('TransferChecked: invalid mint');
  }
  const mint = readMint(mintAccount.data);
  if (mint.decimals !== decimals) {
    throw new Error('TransferChecked: decimals mismatch');
  }

  // Owner must be signer
  if (!signers.has(ownerPubkey)) {
    throw new Error('TransferChecked: owner must be a signer');
  }

  const sourceAccount = accountStore.getAccount(sourcePubkey);
  if (!sourceAccount || sourceAccount.data.length < 165) {
    throw new Error('TransferChecked: invalid source account');
  }

  const sourceData = readTokenAccount(sourceAccount.data);
  const sourceOwner58 = bs58Encode(sourceData.owner);

  if (sourceOwner58 !== ownerPubkey) {
    throw new Error('TransferChecked: owner does not match');
  }

  if (sourceData.amount < amount) {
    throw new Error('TransferChecked: insufficient token balance');
  }

  const destAccount = accountStore.getAccount(destPubkey);
  if (!destAccount || destAccount.data.length < 165) {
    throw new Error('TransferChecked: invalid destination account');
  }

  const destData = readTokenAccount(destAccount.data);

  writeTokenAccountAmount(sourceAccount.data, sourceData.amount - amount);
  writeTokenAccountAmount(destAccount.data, destData.amount + amount);
}

function burn(instruction, accountKeys, accountStore, signers, data) {
  // disc(1) + amount(8)
  if (data.length < 9) {
    throw new Error('Burn data too short');
  }

  const amount = data.readBigUInt64LE(1);
  const accounts = instruction.accounts;

  const tokenAccountPubkey = accountKeys[accounts[0]];
  const mintPubkey = accountKeys[accounts[1]];
  const ownerPubkey = accountKeys[accounts[2]];

  // Owner must be signer
  if (!signers.has(ownerPubkey)) {
    throw new Error('Burn: owner must be a signer');
  }

  const tokenAccount = accountStore.getAccount(tokenAccountPubkey);
  if (!tokenAccount || tokenAccount.data.length < 165) {
    throw new Error('Burn: invalid token account');
  }

  const tokenData = readTokenAccount(tokenAccount.data);
  const tokenOwner58 = bs58Encode(tokenData.owner);

  if (tokenOwner58 !== ownerPubkey) {
    throw new Error('Burn: owner does not match');
  }

  if (tokenData.amount < amount) {
    throw new Error('Burn: insufficient token balance');
  }

  const mintAccount = accountStore.getAccount(mintPubkey);
  if (!mintAccount || mintAccount.data.length < 82) {
    throw new Error('Burn: invalid mint');
  }

  const mint = readMint(mintAccount.data);

  writeTokenAccountAmount(tokenAccount.data, tokenData.amount - amount);
  writeMintSupply(mintAccount.data, mint.supply - amount);
}

function closeAccount(instruction, accountKeys, accountStore, signers) {
  const accounts = instruction.accounts;

  const accountPubkey = accountKeys[accounts[0]];
  const destPubkey = accountKeys[accounts[1]];
  const ownerPubkey = accountKeys[accounts[2]];

  // Owner must be signer
  if (!signers.has(ownerPubkey)) {
    throw new Error('CloseAccount: owner must be a signer');
  }

  const tokenAccount = accountStore.getAccount(accountPubkey);
  if (!tokenAccount) {
    throw new Error('CloseAccount: account does not exist');
  }

  // If it's a token account, check balance is 0
  if (tokenAccount.data && tokenAccount.data.length >= 165) {
    const tokenData = readTokenAccount(tokenAccount.data);
    if (tokenData.amount > 0n) {
      throw new Error('CloseAccount: account balance is not 0');
    }

    const tokenOwner58 = bs58Encode(tokenData.owner);
    if (tokenOwner58 !== ownerPubkey) {
      throw new Error('CloseAccount: owner does not match');
    }
  }

  // Transfer remaining lamports to destination
  const destAccount = accountStore.getOrCreateDefault(destPubkey);
  destAccount.lamports += tokenAccount.lamports;

  // Delete the account
  accountStore.deleteAccount(accountPubkey);
}

module.exports = { executeTokenInstruction, TOKEN_PROGRAM_ID, readTokenAccount, readMint };
