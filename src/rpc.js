/**
 * JSON-RPC method handlers for the Mini Solana Validator.
 */

const bs58 = require('bs58');
const { processTransaction } = require('./transaction');
const { readTokenAccount, readMint, TOKEN_PROGRAM_ID } = require('./token-program');

const bs58Encode = (buf) => (bs58.default ? bs58.default.encode(buf) : bs58.encode(buf));

// ── Rent exemption formula ──
function getRentExemption(dataSize) {
  return (dataSize + 128) * 2;
}

// ── RPC Error helpers ──
function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function rpcSuccess(id, result) {
  return { jsonrpc: '2.0', id, result };
}

// ── Safe wrapper — catches any exception inside a method handler ──
function safe(id, fn) {
  try {
    return fn();
  } catch (e) {
    console.error(`[RPC method error] ${e.message}`);
    return rpcError(id, -32603, `Internal error: ${e.message}`);
  }
}

// ── Method dispatcher ──
function handleRpcRequest(body, accountStore, ledgerState) {
  if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || !body.method) {
    return rpcError(body?.id ?? null, -32600, 'Invalid request');
  }

  const { id, method, params } = body;

  switch (method) {
    case 'getVersion':
      return safe(id, () => getVersion(id));
    case 'getSlot':
      return safe(id, () => getSlot(id, ledgerState));
    case 'getBlockHeight':
      return safe(id, () => getBlockHeight(id, ledgerState));
    case 'getHealth':
      return safe(id, () => getHealth(id));
    case 'getLatestBlockhash':
      return safe(id, () => getLatestBlockhash(id, ledgerState));
    case 'getBalance':
      return safe(id, () => getBalance(id, params, accountStore, ledgerState));
    case 'getAccountInfo':
      return safe(id, () => getAccountInfo(id, params, accountStore, ledgerState));
    case 'getMinimumBalanceForRentExemption':
      return safe(id, () => getMinimumBalanceForRentExemption(id, params));
    case 'getTokenAccountBalance':
      return safe(id, () => getTokenAccountBalance(id, params, accountStore, ledgerState));
    case 'getTokenAccountsByOwner':
      return safe(id, () => getTokenAccountsByOwner(id, params, accountStore, ledgerState));
    case 'requestAirdrop':
      return safe(id, () => requestAirdrop(id, params, accountStore, ledgerState));
    case 'sendTransaction':
      return safe(id, () => sendTransaction(id, params, accountStore, ledgerState));
    case 'getSignatureStatuses':
      return safe(id, () => getSignatureStatuses(id, params, ledgerState));
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

// ── Method implementations ──

function getVersion(id) {
  return rpcSuccess(id, {
    'solana-core': '1.18.0',
    'feature-set': 1,
  });
}

function getSlot(id, ledgerState) {
  return rpcSuccess(id, ledgerState.getSlot());
}

function getBlockHeight(id, ledgerState) {
  return rpcSuccess(id, ledgerState.getBlockHeight());
}

function getHealth(id) {
  return rpcSuccess(id, 'ok');
}

function getLatestBlockhash(id, ledgerState) {
  const blockhash = ledgerState.generateBlockhash();
  return rpcSuccess(id, {
    context: { slot: ledgerState.getSlot() },
    value: {
      blockhash,
      lastValidBlockHeight: ledgerState.getBlockHeight() + 150,
    },
  });
}

function getBalance(id, params, accountStore, ledgerState) {
  if (!params || !params[0]) {
    return rpcError(id, -32602, 'Invalid params: missing pubkey');
  }

  const pubkey = params[0];
  const account = accountStore.getAccount(pubkey);
  const lamports = account ? account.lamports : 0;

  return rpcSuccess(id, {
    context: { slot: ledgerState.getSlot() },
    value: lamports,
  });
}

function getAccountInfo(id, params, accountStore, ledgerState) {
  if (!params || !params[0]) {
    return rpcError(id, -32602, 'Invalid params: missing pubkey');
  }

  const pubkey = params[0];
  const account = accountStore.getAccount(pubkey);

  if (!account) {
    return rpcSuccess(id, {
      context: { slot: ledgerState.getSlot() },
      value: null,
    });
  }

  const data = account.data || Buffer.alloc(0);

  return rpcSuccess(id, {
    context: { slot: ledgerState.getSlot() },
    value: {
      data: [data.toString('base64'), 'base64'],
      executable: account.executable || false,
      lamports: account.lamports,
      owner: account.owner,
      rentEpoch: 0,
    },
  });
}

function getMinimumBalanceForRentExemption(id, params) {
  if (!params || typeof params[0] !== 'number') {
    return rpcError(id, -32602, 'Invalid params: missing dataSize');
  }

  return rpcSuccess(id, getRentExemption(params[0]));
}

function getTokenAccountBalance(id, params, accountStore, ledgerState) {
  if (!params || !params[0] || typeof params[0] !== 'string') {
    return rpcError(id, -32602, 'Invalid params: missing pubkey');
  }

  const pubkey = params[0];
  const account = accountStore.getAccount(pubkey);

  if (!account || !account.data || account.data.length !== 165) {
    return rpcError(id, -32602, 'Account not found or not a token account');
  }

  // Verify it's owned by Token Program
  if (account.owner !== TOKEN_PROGRAM_ID) {
    return rpcError(id, -32602, 'Account is not a token account');
  }

  let tokenData;
  try {
    tokenData = readTokenAccount(account.data);
  } catch (e) {
    return rpcError(id, -32602, 'Failed to read token account data');
  }

  // Get decimals from the mint
  let decimals = 0;
  try {
    const mintPubkey = bs58Encode(tokenData.mint);
    const mintAccount = accountStore.getAccount(mintPubkey);
    if (mintAccount && mintAccount.data && mintAccount.data.length >= 82) {
      const mint = readMint(mintAccount.data);
      decimals = mint.decimals;
    }
  } catch (_) {
    // If mint read fails, default decimals to 0
  }

  const amount = tokenData.amount.toString();
  const uiAmount = Number(tokenData.amount) / Math.pow(10, decimals);

  return rpcSuccess(id, {
    context: { slot: ledgerState.getSlot() },
    value: {
      amount,
      decimals,
      uiAmount,
    },
  });
}

function getTokenAccountsByOwner(id, params, accountStore, ledgerState) {
  if (!params || !params[0] || typeof params[0] !== 'string') {
    return rpcError(id, -32602, 'Invalid params: missing owner');
  }
  if (!params[1] || typeof params[1] !== 'object') {
    return rpcError(id, -32602, 'Invalid params: missing or invalid filter');
  }

  const ownerPubkey = params[0];
  const filter = params[1];

  let results;
  try {
    results = accountStore.findTokenAccountsByOwner(ownerPubkey, filter);
  } catch (e) {
    return rpcError(id, -32602, `Failed to query token accounts: ${e.message}`);
  }

  const value = results.map(({ pubkey, account }) => {
    const data = account.data || Buffer.alloc(0);
    return {
      pubkey,
      account: {
        data: [data.toString('base64'), 'base64'],
        executable: account.executable || false,
        lamports: account.lamports,
        owner: account.owner,
        rentEpoch: 0,
      },
    };
  });

  return rpcSuccess(id, {
    context: { slot: ledgerState.getSlot() },
    value,
  });
}

function requestAirdrop(id, params, accountStore, ledgerState) {
  if (!params || !params[0] || typeof params[0] !== 'string') {
    return rpcError(id, -32602, 'Invalid params: missing pubkey');
  }
  if (params[1] == null || typeof params[1] !== 'number' || params[1] < 0 || !Number.isFinite(params[1])) {
    return rpcError(id, -32602, 'Invalid params: lamports must be a non-negative number');
  }

  const pubkey = params[0];
  const lamports = Math.floor(params[1]);

  const account = accountStore.getOrCreateDefault(pubkey);
  account.lamports += lamports;

  const sig = ledgerState.generateSignature();
  ledgerState.recordSignature(sig);
  ledgerState.incrementSlot();

  return rpcSuccess(id, sig);
}

function sendTransaction(id, params, accountStore, ledgerState) {
  if (!params || !params[0]) {
    return rpcError(id, -32602, 'Invalid params: missing encoded transaction');
  }

  const encodedTx = params[0];

  try {
    const sig = processTransaction(encodedTx, accountStore, ledgerState, getRentExemption);
    return rpcSuccess(id, sig);
  } catch (e) {
    return rpcError(id, -32003, `Transaction failed: ${e.message}`);
  }
}

function getSignatureStatuses(id, params, ledgerState) {
  if (!params || !Array.isArray(params[0])) {
    return rpcError(id, -32602, 'Invalid params: expected array of signatures');
  }

  const signatures = params[0];
  const value = signatures.map(sig => ledgerState.getSignatureStatus(sig));

  return rpcSuccess(id, {
    context: { slot: ledgerState.getSlot() },
    value,
  });
}

module.exports = { handleRpcRequest };
