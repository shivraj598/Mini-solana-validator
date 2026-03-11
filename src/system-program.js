/**
 * System Program implementation.
 * Program ID: 11111111111111111111111111111111
 *
 * Supported instructions:
 *   - CreateAccount (disc=0)
 *   - Transfer (disc=2)
 */

const { SYSTEM_PROGRAM_ID } = require('./accounts');
const bs58 = require('bs58');

const bs58Encode = (buf) => (bs58.default ? bs58.default.encode(buf) : bs58.encode(buf));

function executeSystemInstruction(instruction, accountKeys, accountStore, signers) {
  const data = instruction.data;

  if (data.length < 4) {
    throw new Error('System instruction data too short');
  }

  const discriminator = data.readUInt32LE(0);

  switch (discriminator) {
    case 0:
      return createAccount(instruction, accountKeys, accountStore, signers, data);
    case 2:
      return transfer(instruction, accountKeys, accountStore, signers, data);
    default:
      throw new Error(`Unknown system instruction discriminator: ${discriminator}`);
  }
}

function createAccount(instruction, accountKeys, accountStore, signers, data) {
  if (data.length < 4 + 8 + 8 + 32) {
    throw new Error('CreateAccount data too short');
  }

  const lamports = data.readBigUInt64LE(4);
  const space = data.readBigUInt64LE(12);
  const ownerBytes = data.slice(20, 52);
  const ownerPubkey = bs58Encode(ownerBytes);

  const accounts = instruction.accounts;
  if (accounts.length < 2) {
    throw new Error('CreateAccount requires at least 2 accounts');
  }

  const payerPubkey = accountKeys[accounts[0]];
  const newAccountPubkey = accountKeys[accounts[1]];

  // New account must be a signer
  if (!signers.has(newAccountPubkey)) {
    throw new Error('CreateAccount: new account must be a signer');
  }

  // Fail if account already exists
  if (accountStore.accountExists(newAccountPubkey)) {
    throw new Error('CreateAccount: account already exists');
  }

  const payerAccount = accountStore.getOrCreateDefault(payerPubkey);

  const lamportsNum = Number(lamports);
  if (payerAccount.lamports < lamportsNum) {
    throw new Error('CreateAccount: insufficient lamports in payer');
  }

  payerAccount.lamports -= lamportsNum;

  accountStore.setAccount(newAccountPubkey, {
    lamports: lamportsNum,
    owner: ownerPubkey,
    data: Buffer.alloc(Number(space)),
    executable: false,
  });
}

function transfer(instruction, accountKeys, accountStore, signers, data) {
  if (data.length < 4 + 8) {
    throw new Error('Transfer data too short');
  }

  const lamports = Number(data.readBigUInt64LE(4));

  const accounts = instruction.accounts;
  if (accounts.length < 2) {
    throw new Error('Transfer requires at least 2 accounts');
  }

  const fromPubkey = accountKeys[accounts[0]];
  const toPubkey = accountKeys[accounts[1]];

  // From account must be a signer
  if (!signers.has(fromPubkey)) {
    throw new Error('Transfer: source must be a signer');
  }

  const fromAccount = accountStore.getOrCreateDefault(fromPubkey);
  const toAccount = accountStore.getOrCreateDefault(toPubkey);

  if (fromAccount.lamports < lamports) {
    throw new Error('Transfer: insufficient lamports');
  }

  fromAccount.lamports -= lamports;
  toAccount.lamports += lamports;
}

module.exports = { executeSystemInstruction };
