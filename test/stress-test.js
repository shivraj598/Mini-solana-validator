/**
 * Stress test: simulates many concurrent users hitting the Mini Solana Validator.
 *
 * Tests:
 *   1. Concurrent airdrops to many wallets
 *   2. Concurrent balance reads (while writes happen)
 *   3. Rapid-fire SOL transfers between wallets
 *   4. Concurrent token operations (mint, ATA, transfer)
 *   5. Malformed / garbage requests (should never crash)
 *   6. Batch JSON-RPC requests
 *   7. Edge cases: empty params, wrong types, huge numbers
 */

const http = require('http');

const RPC_URL = 'http://localhost:3000';

let passed = 0;
let failed = 0;

function rpc(method, params = []) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: Date.now() + Math.random(), method, params });
    const req = http.request(RPC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error(`Non-JSON response: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function rawPost(body) {
  return new Promise((resolve, reject) => {
    const req = http.request(RPC_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error(`Non-JSON response: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function assert(condition, msg) {
  if (!condition) {
    failed++;
    console.error(`  FAIL: ${msg}`);
  } else {
    passed++;
  }
}

async function test1_concurrentAirdrops() {
  console.log('\n=== Test 1: Concurrent airdrops (50 wallets) ===');
  const pubkeys = Array.from({ length: 50 }, (_, i) => {
    const { Keypair } = require('@solana/web3.js');
    return Keypair.generate().publicKey.toBase58();
  });

  const results = await Promise.all(
    pubkeys.map(pk => rpc('requestAirdrop', [pk, 1000000000]))
  );

  for (let i = 0; i < results.length; i++) {
    assert(results[i].result && !results[i].error, `airdrop ${i} should succeed`);
  }

  // Verify all balances
  const balances = await Promise.all(
    pubkeys.map(pk => rpc('getBalance', [pk]))
  );

  for (let i = 0; i < balances.length; i++) {
    assert(balances[i].result?.value === 1000000000, `balance ${i} should be 1 SOL`);
  }

  console.log(`  Airdrops: ${results.filter(r => r.result).length}/50 succeeded`);
}

async function test2_concurrentReads() {
  console.log('\n=== Test 2: Concurrent reads (100 mixed queries) ===');
  const queries = [];
  for (let i = 0; i < 20; i++) queries.push(rpc('getSlot'));
  for (let i = 0; i < 20; i++) queries.push(rpc('getBlockHeight'));
  for (let i = 0; i < 20; i++) queries.push(rpc('getVersion'));
  for (let i = 0; i < 20; i++) queries.push(rpc('getHealth'));
  for (let i = 0; i < 20; i++) queries.push(rpc('getLatestBlockhash', [{}]));

  const results = await Promise.all(queries);
  let allOk = true;
  for (const r of results) {
    if (r.error) { allOk = false; break; }
  }
  assert(allOk, 'all concurrent reads should succeed');
  console.log(`  All 100 reads returned without error: ${allOk}`);
}

async function test3_malformedRequests() {
  console.log('\n=== Test 3: Malformed / garbage requests (should not crash server) ===');

  // 1. Empty body
  const r1 = await rawPost('');
  assert(r1 && r1.error, 'empty body should return error');

  // 2. Invalid JSON
  const r2 = await rawPost('{not json');
  assert(r2 && r2.error, 'invalid JSON should return error');

  // 3. Missing jsonrpc field
  const r3 = await rawPost({ id: 1, method: 'getSlot' });
  assert(r3 && r3.error, 'missing jsonrpc should return error');

  // 4. Missing method
  const r4 = await rawPost({ jsonrpc: '2.0', id: 1 });
  assert(r4 && r4.error, 'missing method should return error');

  // 5. Unknown method
  const r5 = await rpc('nonExistentMethod');
  assert(r5.error && r5.error.code === -32601, 'unknown method should return -32601');

  // 6. getBalance with no params
  const r6 = await rpc('getBalance');
  assert(r6.error && r6.error.code === -32602, 'getBalance no params should return -32602');

  // 7. getBalance with number instead of string
  const r7 = await rpc('getBalance', [12345]);
  // Should still handle it (coerce or error)—just shouldn't crash
  assert(r7 !== undefined, 'getBalance with number param should not crash');

  // 8. sendTransaction with garbage
  const r8 = await rpc('sendTransaction', ['not-base64!!!']);
  assert(r8.error && r8.error.code === -32003, 'garbage tx should return -32003');

  // 9. requestAirdrop with negative lamports
  const r9 = await rpc('requestAirdrop', ['SomeKey111111111111111111111111111111111111111', -100]);
  assert(r9.error, 'negative airdrop should error');

  // 10. requestAirdrop with NaN
  const r10 = await rpc('requestAirdrop', ['SomeKey111111111111111111111111111111111111111', 'not-a-number']);
  assert(r10.error, 'NaN airdrop should error');

  // 11. getTokenAccountBalance with non-existent account
  const r11 = await rpc('getTokenAccountBalance', ['11111111111111111111111111111111']);
  assert(r11.error, 'token balance for non-token should error');

  // 12. getTokenAccountsByOwner with null filter
  const r12 = await rpc('getTokenAccountsByOwner', ['SomeKey111111111111111111111111111111111111111', null, { encoding: 'base64' }]);
  assert(r12.error, 'null filter should error');

  // 13. getMinimumBalanceForRentExemption with string
  const r13 = await rpc('getMinimumBalanceForRentExemption', ['abc']);
  assert(r13.error, 'string dataSize should error');

  // 14. getSignatureStatuses with non-array
  const r14 = await rpc('getSignatureStatuses', ['not-an-array']);
  assert(r14.error, 'non-array sigs should error');

  // Verify server is still alive
  const health = await rpc('getHealth');
  assert(health.result === 'ok', 'server should still be healthy after garbage');

  console.log(`  Server survived all malformed inputs`);
}

async function test4_batchRequests() {
  console.log('\n=== Test 4: Batch JSON-RPC requests ===');

  const batch = [
    { jsonrpc: '2.0', id: 1, method: 'getVersion' },
    { jsonrpc: '2.0', id: 2, method: 'getSlot' },
    { jsonrpc: '2.0', id: 3, method: 'getHealth' },
    { jsonrpc: '2.0', id: 4, method: 'nonExistent' },
    { jsonrpc: '2.0', id: 5, method: 'getBalance', params: ['11111111111111111111111111111111'] },
  ];

  const results = await rawPost(batch);
  assert(Array.isArray(results), 'batch should return array');
  assert(results.length === 5, 'batch should return 5 results');

  // First three should succeed
  assert(results[0].result !== undefined, 'batch[0] getVersion should succeed');
  assert(results[1].result !== undefined, 'batch[1] getSlot should succeed');
  assert(results[2].result === 'ok', 'batch[2] getHealth should be ok');

  // Fourth should be method not found
  assert(results[3].error?.code === -32601, 'batch[3] nonExistent should be -32601');

  // Fifth should succeed
  assert(results[4].result !== undefined, 'batch[4] getBalance should succeed');

  console.log(`  Batch of 5 processed correctly`);
}

async function test5_rapidFireTransfers() {
  console.log('\n=== Test 5: Rapid-fire SOL transfers (20 sequential) ===');

  const { Keypair, SystemProgram, Transaction, LAMPORTS_PER_SOL, Connection } = require('@solana/web3.js');
  const connection = new Connection(RPC_URL, 'confirmed');

  // Setup: Fund a payer
  const payer = Keypair.generate();
  await connection.requestAirdrop(payer.publicKey, 100 * LAMPORTS_PER_SOL);

  let successCount = 0;
  for (let i = 0; i < 20; i++) {
    try {
      const recipient = Keypair.generate();
      const { blockhash } = await connection.getLatestBlockhash();
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: payer.publicKey,
          toPubkey: recipient.publicKey,
          lamports: 0.1 * LAMPORTS_PER_SOL,
        })
      );
      tx.recentBlockhash = blockhash;
      tx.feePayer = payer.publicKey;
      tx.sign(payer);
      await connection.sendRawTransaction(tx.serialize());
      successCount++;
    } catch (e) {
      console.error(`  Transfer ${i} failed:`, e.message);
    }
  }

  assert(successCount === 20, `all 20 transfers should succeed (got ${successCount})`);

  // Verify payer balance
  const balance = await connection.getBalance(payer.publicKey);
  const expected = (100 - 20 * 0.1) * LAMPORTS_PER_SOL;
  assert(balance === expected, `payer balance should be ${expected} (got ${balance})`);

  console.log(`  ${successCount}/20 rapid transfers succeeded`);
}

async function test6_concurrentTransfers() {
  console.log('\n=== Test 6: Concurrent transfers from same payer (10 parallel) ===');

  const { Keypair, SystemProgram, Transaction, LAMPORTS_PER_SOL, Connection } = require('@solana/web3.js');
  const connection = new Connection(RPC_URL, 'confirmed');

  const payer = Keypair.generate();
  await connection.requestAirdrop(payer.publicKey, 100 * LAMPORTS_PER_SOL);

  // Pre-fetch blockhashes (each needs unique)
  const blockhashes = [];
  for (let i = 0; i < 10; i++) {
    const { blockhash } = await connection.getLatestBlockhash();
    blockhashes.push(blockhash);
  }

  const promises = blockhashes.map((bh, i) => {
    const recipient = Keypair.generate();
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: recipient.publicKey,
        lamports: 1 * LAMPORTS_PER_SOL,
      })
    );
    tx.recentBlockhash = bh;
    tx.feePayer = payer.publicKey;
    tx.sign(payer);
    return connection.sendRawTransaction(tx.serialize()).then(() => true).catch(() => false);
  });

  const results = await Promise.all(promises);
  const successes = results.filter(Boolean).length;

  // At least some should succeed; Node.js is single-threaded so they serialize
  // but we want to make sure the server doesn't crash
  assert(successes > 0, `at least some concurrent transfers should succeed (got ${successes})`);

  // Verify server is still alive
  const health = await rpc('getHealth');
  assert(health.result === 'ok', 'server healthy after concurrent transfers');

  console.log(`  ${successes}/10 concurrent transfers succeeded`);
}

async function test7_edgeCases() {
  console.log('\n=== Test 7: Edge cases ===');

  // 1. getAccountInfo for system program itself
  const r1 = await rpc('getAccountInfo', ['11111111111111111111111111111111', { encoding: 'base64' }]);
  assert(!r1.error, 'getAccountInfo on system program should not error');

  // 2. Very large airdrop
  const { Keypair } = require('@solana/web3.js');
  const bigWallet = Keypair.generate().publicKey.toBase58();
  const r2 = await rpc('requestAirdrop', [bigWallet, Number.MAX_SAFE_INTEGER]);
  assert(r2.result, 'large airdrop should succeed');

  const r3 = await rpc('getBalance', [bigWallet]);
  assert(r3.result?.value === Number.MAX_SAFE_INTEGER, 'balance should match large airdrop');

  // 3. getSignatureStatuses with empty array
  const r4 = await rpc('getSignatureStatuses', [[]]);
  assert(r4.result?.value?.length === 0, 'empty sig array should return empty');

  // 4. Repeated airdrops to same account (accumulate)
  const repeated = Keypair.generate().publicKey.toBase58();
  await rpc('requestAirdrop', [repeated, 100]);
  await rpc('requestAirdrop', [repeated, 200]);
  await rpc('requestAirdrop', [repeated, 300]);
  const r5 = await rpc('getBalance', [repeated]);
  assert(r5.result?.value === 600, 'repeated airdrops should accumulate');

  // 5. Slot should be incrementing
  const s1 = await rpc('getSlot');
  await rpc('requestAirdrop', [Keypair.generate().publicKey.toBase58(), 1]);
  const s2 = await rpc('getSlot');
  assert(s2.result > s1.result, 'slot should increment after airdrop');

  console.log(`  All edge cases handled`);
}

async function main() {
  console.log('╔══════════════════════════════════════════════════╗');
  console.log('║   Mini Solana Validator — Stress & Safety Test   ║');
  console.log('╚══════════════════════════════════════════════════╝');

  // Verify server is up
  try {
    const health = await rpc('getHealth');
    if (health.result !== 'ok') throw new Error('unhealthy');
  } catch (e) {
    console.error('Server is not running on port 3000. Start it first.');
    process.exit(1);
  }

  await test1_concurrentAirdrops();
  await test2_concurrentReads();
  await test3_malformedRequests();
  await test4_batchRequests();
  await test5_rapidFireTransfers();
  await test6_concurrentTransfers();
  await test7_edgeCases();

  // Final health check
  const final = await rpc('getHealth');
  assert(final.result === 'ok', 'server still healthy at the end');

  console.log('\n══════════════════════════════════════════════════');
  console.log(`  PASSED: ${passed}   FAILED: ${failed}`);
  console.log('══════════════════════════════════════════════════');

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Stress test crashed:', err);
  process.exit(1);
});
