/**
 * Ledger state: tracks slot, block height, blockhashes, signatures.
 */

const bs58 = require('bs58');
const crypto = require('crypto');

const bs58Encode = (buf) => (bs58.default ? bs58.default.encode(buf) : bs58.encode(buf));

class LedgerState {
  constructor() {
    this.slot = 1;
    this.blockHeight = 1;
    this.blockhashes = new Set();
    this.signatures = new Map(); // sig -> { slot, err }
  }

  getSlot() {
    return this.slot;
  }

  getBlockHeight() {
    return this.blockHeight;
  }

  incrementSlot() {
    this.slot++;
    this.blockHeight++;
  }

  /**
   * Generate a new blockhash and track it.
   */
  generateBlockhash() {
    const hash = crypto.randomBytes(32);
    const encoded = bs58Encode(hash);
    this.blockhashes.add(encoded);
    return encoded;
  }

  /**
   * Check if a blockhash was issued by this server.
   */
  isValidBlockhash(blockhash) {
    return this.blockhashes.has(blockhash);
  }

  /**
   * Record a processed transaction signature.
   */
  recordSignature(signature, err = null) {
    this.signatures.set(signature, {
      slot: this.slot,
      err,
    });
  }

  /**
   * Get signature status.
   */
  getSignatureStatus(signature) {
    const record = this.signatures.get(signature);
    if (!record) return null;
    return {
      slot: record.slot,
      confirmations: null,
      err: record.err,
      confirmationStatus: 'confirmed',
    };
  }

  /**
   * Generate a unique fake signature.
   */
  generateSignature() {
    return bs58Encode(crypto.randomBytes(64));
  }
}

module.exports = { LedgerState };
