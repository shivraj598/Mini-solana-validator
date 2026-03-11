/**
 * Mini Solana Validator — in-memory single-node JSON-RPC server.
 *
 * Listens on port 3000 and implements Solana-compatible RPC methods
 * including System Program, SPL Token Program, and ATA Program.
 */

const express = require('express');
const { AccountStore } = require('./accounts');
const { LedgerState } = require('./ledger');
const { handleRpcRequest } = require('./rpc');

// ── Process-level safety nets ──
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err);
  // Keep running — this is an in-memory validator, not a bank
});

process.on('unhandledRejection', (reason) => {
  console.error('[WARN] Unhandled promise rejection:', reason);
});

const app = express();

// ── JSON body parser with error handling ──
// If the client sends malformed JSON, return a proper JSON-RPC error
// instead of Express's default HTML 400 response.
app.use((req, res, next) => {
  express.json({ limit: '10mb' })(req, res, (err) => {
    if (err) {
      // Malformed JSON → JSON-RPC invalid request
      return res.status(200).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Parse error: invalid JSON' },
      });
    }
    next();
  });
});

// Always respond with JSON content type
app.use((_req, res, next) => {
  res.setHeader('Content-Type', 'application/json');
  next();
});

// Initialise global state
const accountStore = new AccountStore();
const ledgerState = new LedgerState();

// JSON-RPC endpoint — wrapped in try-catch so no throw can kill the server
app.post('/', (req, res) => {
  try {
    const body = req.body;

    // Handle batch requests
    if (Array.isArray(body)) {
      const results = body.map(item => {
        try {
          return handleRpcRequest(item, accountStore, ledgerState);
        } catch (e) {
          console.error('[RPC batch item error]', e);
          return {
            jsonrpc: '2.0',
            id: item?.id ?? null,
            error: { code: -32603, message: `Internal error: ${e.message}` },
          };
        }
      });
      return res.json(results);
    }

    const result = handleRpcRequest(body, accountStore, ledgerState);
    res.json(result);
  } catch (e) {
    console.error('[RPC error]', e);
    res.json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: { code: -32603, message: `Internal error: ${e.message}` },
    });
  }
});

// Health check GET
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// ── Start server with keep-alive timeout for slow clients ──
const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => {
  console.log(`Mini Solana Validator listening on port ${PORT}`);
});
server.keepAliveTimeout = 65000;   // slightly above typical LB idle timeout
server.headersTimeout = 66000;     // must be > keepAliveTimeout
server.requestTimeout = 30000;     // kill requests that hang > 30s

module.exports = app;
