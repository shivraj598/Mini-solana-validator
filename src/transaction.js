/**
 * Transaction processor: deserialize, verify signatures, execute instructions.
 */

const { Transaction } = require('@solana/web3.js');
const nacl = require('tweetnacl');
const bs58 = require('bs58');
const { executeSystemInstruction } = require('./system-program');
const { executeTokenInstruction, TOKEN_PROGRAM_ID } = require('./token-program');
const { executeAtaInstruction, ATA_PROGRAM_ID } = require('./ata-program');
const { SYSTEM_PROGRAM_ID } = require('./accounts');

const bs58Encode = (buf) => (bs58.default ? bs58.default.encode(buf) : bs58.encode(buf));
const bs58Decode = (str) => (bs58.default ? bs58.default.decode(str) : bs58.decode(str));

/**
 * Process a base64-encoded transaction.
 * @returns {string} The transaction signature (base58).
 */
function processTransaction(base64Tx, accountStore, ledgerState, getRentExemption) {
  // 1. Decode from base64
  const txBytes = Buffer.from(base64Tx, 'base64');

  // 2. Deserialize the transaction
  let tx;
  try {
    tx = Transaction.from(txBytes);
  } catch (e) {
    throw new Error(`Failed to deserialize transaction: ${e.message}`);
  }

  // 3. Verify blockhash
  const recentBlockhash = tx.recentBlockhash;
  if (!ledgerState.isValidBlockhash(recentBlockhash)) {
    throw new Error('Transaction uses an unknown blockhash');
  }

  // 4. Compile message once (expensive) and extract metadata
  let compiledMsg;
  try {
    compiledMsg = tx.compileMessage();
  } catch (e) {
    throw new Error(`Failed to compile transaction message: ${e.message}`);
  }

  const message = tx.serializeMessage();
  const accountKeys = compiledMsg.accountKeys.map(k => k.toBase58());
  const numRequiredSignatures = compiledMsg.header.numRequiredSignatures;

  // 6. Verify all signatures
  const signers = new Set();

  if (!tx.signatures || tx.signatures.length === 0) {
    throw new Error('Transaction has no signatures');
  }

  for (let i = 0; i < numRequiredSignatures; i++) {
    const sigInfo = tx.signatures[i];
    if (!sigInfo || !sigInfo.signature) {
      throw new Error(`Missing signature for required signer index ${i}`);
    }

    const sigBytes = sigInfo.signature;

    // Check for all-zero signature (invalid)
    const isAllZero = sigBytes.every(b => b === 0);
    if (isAllZero) {
      throw new Error(`Signature for signer ${i} is all zeros`);
    }

    const pubkeyBytes = sigInfo.publicKey.toBytes();

    let valid;
    try {
      valid = nacl.sign.detached.verify(
        Uint8Array.from(message),
        Uint8Array.from(sigBytes),
        Uint8Array.from(pubkeyBytes)
      );
    } catch (e) {
      throw new Error(`Signature verification failed for signer ${i}: ${e.message}`);
    }

    if (!valid) {
      throw new Error(`Invalid signature for signer ${sigInfo.publicKey.toBase58()}`);
    }

    signers.add(sigInfo.publicKey.toBase58());
  }

  // 7. Execute each instruction

  for (const ix of compiledMsg.instructions) {
    const programId = accountKeys[ix.programIdIndex];
    const ixData = Buffer.from(bs58Decode(ix.data));

    const instruction = {
      accounts: ix.accounts,  // array of indices into accountKeys
      data: ixData,
    };

    switch (programId) {
      case SYSTEM_PROGRAM_ID:
        executeSystemInstruction(instruction, accountKeys, accountStore, signers);
        break;
      case TOKEN_PROGRAM_ID:
        executeTokenInstruction(instruction, accountKeys, accountStore, signers);
        break;
      case ATA_PROGRAM_ID:
        executeAtaInstruction(instruction, accountKeys, accountStore, signers, getRentExemption);
        break;
      default:
        throw new Error(`Unknown program: ${programId}`);
    }
  }

  // 8. Record the first signature & increment slot
  const firstSig = bs58Encode(Buffer.from(tx.signatures[0].signature));
  ledgerState.recordSignature(firstSig);
  ledgerState.incrementSlot();

  return firstSig;
}

module.exports = { processTransaction };
