/**
 * Associated Token Account (ATA) Program implementation.
 * Program ID: ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL
 *
 * The Create instruction derives the ATA PDA and creates + initializes a token account.
 */

const { PublicKey } = require('@solana/web3.js');
const bs58 = require('bs58');
const { TOKEN_PROGRAM_ID } = require('./token-program');
const { SYSTEM_PROGRAM_ID } = require('./accounts');

const bs58Encode = (buf) => (bs58.default ? bs58.default.encode(buf) : bs58.encode(buf));
const bs58Decode = (str) => (bs58.default ? bs58.default.decode(str) : bs58.decode(str));

const ATA_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';

function executeAtaInstruction(instruction, accountKeys, accountStore, signers, getRentExemption) {
  const accounts = instruction.accounts;
  if (accounts.length < 6) {
    throw new Error('ATA Create requires at least 6 accounts');
  }

  const payerPubkey = accountKeys[accounts[0]];
  const ataPubkey = accountKeys[accounts[1]];
  const ownerPubkey = accountKeys[accounts[2]];
  const mintPubkey = accountKeys[accounts[3]];
  // accounts[4] = systemProgram
  // accounts[5] = tokenProgram

  // Derive the expected ATA address
  const ownerKey = new PublicKey(ownerPubkey);
  const mintKey = new PublicKey(mintPubkey);
  const tokenProgramKey = new PublicKey(TOKEN_PROGRAM_ID);
  const ataProgramKey = new PublicKey(ATA_PROGRAM_ID);

  const [expectedAta] = PublicKey.findProgramAddressSync(
    [ownerKey.toBuffer(), tokenProgramKey.toBuffer(), mintKey.toBuffer()],
    ataProgramKey
  );

  if (expectedAta.toBase58() !== ataPubkey) {
    throw new Error('ATA Create: derived address does not match provided ATA account');
  }

  // Check ATA doesn't already exist
  if (accountStore.accountExists(ataPubkey)) {
    throw new Error('ATA Create: account already exists');
  }

  // Calculate rent-exempt minimum for 165 bytes
  const rentExemptMin = getRentExemption(165);

  // Debit payer
  const payerAccount = accountStore.getOrCreateDefault(payerPubkey);
  if (payerAccount.lamports < rentExemptMin) {
    throw new Error('ATA Create: payer has insufficient lamports for rent');
  }
  payerAccount.lamports -= rentExemptMin;

  // Create the ATA account owned by Token Program
  const data = Buffer.alloc(165);

  // Set mint
  Buffer.from(bs58Decode(mintPubkey)).copy(data, 0);
  // Set owner
  Buffer.from(bs58Decode(ownerPubkey)).copy(data, 32);
  // amount = 0
  data.writeBigUInt64LE(0n, 64);
  // delegate option = 0
  data.writeUInt32LE(0, 72);
  // state = 1 (initialized)
  data[108] = 1;
  // isNative option = 0
  data.writeUInt32LE(0, 109);
  data.writeBigUInt64LE(0n, 113);
  // delegatedAmount = 0
  data.writeBigUInt64LE(0n, 121);
  // closeAuthority option = 0
  data.writeUInt32LE(0, 129);

  accountStore.setAccount(ataPubkey, {
    lamports: rentExemptMin,
    owner: TOKEN_PROGRAM_ID,
    data,
    executable: false,
  });
}

module.exports = { executeAtaInstruction, ATA_PROGRAM_ID };
