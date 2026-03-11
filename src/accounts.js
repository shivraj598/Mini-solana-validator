/**
 * In-memory account store for the Mini Solana Validator.
 */

const bs58 = require('bs58');

const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';

const bs58Encode = (buf) => (bs58.default ? bs58.default.encode(buf) : bs58.encode(buf));

class AccountStore {
  constructor() {
    // Map<string(base58 pubkey), AccountData>
    this.accounts = new Map();
  }

  /**
   * Get an account. Returns null if it doesn't exist.
   */
  getAccount(pubkey) {
    return this.accounts.get(pubkey) || null;
  }

  /**
   * Set/create an account.
   */
  setAccount(pubkey, accountData) {
    this.accounts.set(pubkey, accountData);
  }

  /**
   * Delete an account.
   */
  deleteAccount(pubkey) {
    this.accounts.delete(pubkey);
  }

  /**
   * Check if an account exists (has data or lamports).
   */
  accountExists(pubkey) {
    const acc = this.accounts.get(pubkey);
    if (!acc) return false;
    return acc.lamports > 0 || (acc.data && acc.data.length > 0);
  }

  /**
   * Get or create a default account (System Program owned, 0 lamports).
   */
  getOrCreateDefault(pubkey) {
    let acc = this.accounts.get(pubkey);
    if (!acc) {
      acc = {
        lamports: 0,
        owner: SYSTEM_PROGRAM_ID,
        data: Buffer.alloc(0),
        executable: false,
      };
      this.accounts.set(pubkey, acc);
    }
    return acc;
  }

  /**
   * Find all token accounts matching a filter for a given owner.
   */
  findTokenAccountsByOwner(ownerPubkey, filter) {
    const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
    const results = [];

    if (!filter || typeof filter !== 'object') {
      return results;
    }

    for (const [pubkey, account] of this.accounts.entries()) {
      // Must be owned by Token Program
      if (account.owner !== TOKEN_PROGRAM_ID) continue;
      // Must have 165 bytes of data (token account)
      if (!account.data || account.data.length !== 165) continue;

      let tokenOwnerBase58;
      try {
        const tokenOwner = account.data.slice(32, 64);
        tokenOwnerBase58 = bs58Encode(tokenOwner);
      } catch (_) {
        continue; // skip corrupted accounts
      }

      if (tokenOwnerBase58 !== ownerPubkey) continue;

      if (filter.mint) {
        try {
          const mint = account.data.slice(0, 32);
          const mintBase58 = bs58Encode(mint);
          if (mintBase58 !== filter.mint) continue;
        } catch (_) {
          continue;
        }
      } else if (filter.programId) {
        if (account.owner !== filter.programId) continue;
      }

      results.push({
        pubkey,
        account,
      });
    }

    return results;
  }
}

module.exports = { AccountStore, SYSTEM_PROGRAM_ID };
