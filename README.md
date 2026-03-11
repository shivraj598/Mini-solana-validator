# Mini Solana Validator

An in-memory, single-node Solana-compatible JSON-RPC server. Accepts **real Solana transactions** (the same binary wire format used by mainnet) and executes them against an in-memory ledger. Standard Solana client libraries (`@solana/web3.js`, `@solana/spl-token`) can interact with this server as if it were a real Solana cluster.

## Features

- **Full JSON-RPC 2.0** — batch requests, proper error codes, content-type handling
- **System Program** — `CreateAccount`, `Transfer`
- **SPL Token Program** — `InitializeMint2`, `InitializeAccount3`, `MintTo`, `Transfer`, `TransferChecked`, `Burn`, `CloseAccount`
- **Associated Token Account Program** — PDA-derived ATA creation
- **Ed25519 signature verification** — real cryptographic validation via `tweetnacl`
- **Blockhash tracking** — rejects transactions with unknown blockhashes
- **Crash-safe** — process-level exception handlers, per-request try-catch, strict input validation

## Quick Start

```bash
npm install && npm start
```

Server listens on **port 3000**.

## RPC Methods

### Cluster Info

| Method | Response |
|---|---|
| `getVersion` | `{ "solana-core": "1.18.0", "feature-set": 1 }` |
| `getSlot` | Current slot number (increments after each transaction) |
| `getBlockHeight` | Current block height |
| `getHealth` | `"ok"` |

### Blockhash

| Method | Params | Description |
|---|---|---|
| `getLatestBlockhash` | `[{ commitment }]` | Returns a new blockhash tracked by the server |

### Account Queries

| Method | Params | Description |
|---|---|---|
| `getBalance` | `[pubkeyBase58]` | Returns lamport balance (0 for non-existent) |
| `getAccountInfo` | `[pubkeyBase58, { encoding: "base64" }]` | Returns full account info or `null` |
| `getMinimumBalanceForRentExemption` | `[dataSize]` | Returns `(dataSize + 128) * 2` |

### Token Queries

| Method | Params | Description |
|---|---|---|
| `getTokenAccountBalance` | `[pubkeyBase58]` | Token balance with decimals and uiAmount |
| `getTokenAccountsByOwner` | `[ownerBase58, filter, { encoding }]` | Filter by `{ mint }` or `{ programId }` |

### Transactions

| Method | Params | Description |
|---|---|---|
| `requestAirdrop` | `[pubkeyBase58, lamports]` | Credit account with SOL |
| `sendTransaction` | `[base64Tx, { encoding }]` | Decode, verify signatures, execute |
| `getSignatureStatuses` | `[[sig1, sig2, ...]]` | Status for processed transactions |

### Error Codes

| Code | Meaning |
|---|---|
| `-32601` | Method not found |
| `-32600` | Invalid request (malformed JSON, missing fields) |
| `-32602` | Invalid params |
| `-32003` | Transaction failed (bad signature, insufficient funds, etc.) |

## Programs

### System Program (`11111111111111111111111111111111`)

| Instruction | Discriminator (u32 LE) | Description |
|---|---|---|
| CreateAccount | `0` | Create a new account with space, lamports, and owner |
| Transfer | `2` | Transfer lamports between accounts |

### SPL Token Program (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`)

| Instruction | Discriminator (u8) | Description |
|---|---|---|
| InitializeMint2 | `20` | Initialize a mint with decimals and authority |
| InitializeAccount3 | `18` | Initialize a token account |
| MintTo | `7` | Mint tokens to a destination account |
| Transfer | `3` | Transfer tokens between accounts |
| TransferChecked | `12` | Transfer with decimal verification |
| Burn | `8` | Burn tokens, reduce supply |
| CloseAccount | `9` | Close zero-balance account, reclaim lamports |

### Associated Token Account Program (`ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL`)

Derives the ATA address via PDA: `findProgramAddress([owner, TOKEN_PROGRAM_ID, mint], ATA_PROGRAM_ID)` and creates + initializes the token account in one instruction.

## Project Structure

```
src/
├── index.js            # Express server, JSON body parsing, error handling
├── rpc.js              # JSON-RPC method dispatcher and implementations
├── transaction.js      # Transaction deserialization, signature verification, execution
├── accounts.js         # In-memory account store (Map-based)
├── ledger.js           # Slot, block height, blockhash, and signature tracking
├── system-program.js   # System Program instruction handlers
├── token-program.js    # SPL Token Program instruction handlers
└── ata-program.js      # Associated Token Account Program handler

test/
├── basic-test.js       # Core RPC and SOL transfer tests
├── token-test.js       # Mint, ATA, token transfer, burn, TransferChecked
└── stress-test.js      # Concurrency, malformed input, and edge case tests
```

## Data Layouts

**Token Account (165 bytes):**
```
[32B mint][32B owner][8B amount][36B delegate option][1B state]
[12B isNative option][8B delegatedAmount][36B closeAuthority option]
```

**Mint (82 bytes):**
```
[4B mintAuthorityOption][32B mintAuthority][8B supply][1B decimals]
[1B isInitialized][4B freezeAuthorityOption][32B freezeAuthority]
```

## Testing

Start the server, then run the tests:

```bash
# Terminal 1 — start server
npm start

# Terminal 2 — run tests
node test/basic-test.js     # Core RPC + SOL transfers
node test/token-test.js     # SPL Token + ATA operations
node test/stress-test.js    # Concurrency & crash safety (134 assertions)
```

## Example Usage

```javascript
const { Connection, Keypair, LAMPORTS_PER_SOL } = require('@solana/web3.js');

const connection = new Connection('http://localhost:3000', 'confirmed');
const wallet = Keypair.generate();

// Airdrop SOL
await connection.requestAirdrop(wallet.publicKey, 10 * LAMPORTS_PER_SOL);

// Check balance
const balance = await connection.getBalance(wallet.publicKey);
console.log(`Balance: ${balance / LAMPORTS_PER_SOL} SOL`);
```

## Tech Stack

- **Node.js** + **Express** — HTTP server
- **@solana/web3.js** — transaction deserialization, PublicKey operations
- **tweetnacl** — ed25519 signature verification
- **bs58** — Base58 encoding/decoding
- All state in memory (no database)

## License

MIT
