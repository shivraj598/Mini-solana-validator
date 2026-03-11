/**
 * Integration test: uses @solana/web3.js to test the Mini Solana Validator.
 */

const {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmRawTransaction,
  LAMPORTS_PER_SOL,
} = require('@solana/web3.js');

const RPC_URL = 'http://localhost:3000';

async function main() {
  const connection = new Connection(RPC_URL, 'confirmed');

  // Test 1: getVersion
  console.log('--- Test 1: getVersion ---');
  const version = await connection.getVersion();
  console.log('Version:', version);

  // Test 2: getHealth (custom call)
  console.log('\n--- Test 2: getHealth ---');
  const health = await connection._rpcRequest('getHealth', []);
  console.log('Health:', health.result);

  // Test 3: requestAirdrop
  console.log('\n--- Test 3: requestAirdrop ---');
  const payer = Keypair.generate();
  console.log('Payer:', payer.publicKey.toBase58());
  const airdropSig = await connection.requestAirdrop(payer.publicKey, 10 * LAMPORTS_PER_SOL);
  console.log('Airdrop sig:', airdropSig);

  // Test 4: getBalance
  console.log('\n--- Test 4: getBalance ---');
  const balance = await connection.getBalance(payer.publicKey);
  console.log('Balance:', balance, 'lamports');

  // Test 5: SOL Transfer
  console.log('\n--- Test 5: SOL Transfer ---');
  const recipient = Keypair.generate();
  
  // Get blockhash
  const { blockhash } = await connection.getLatestBlockhash();
  console.log('Blockhash:', blockhash);
  
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: payer.publicKey,
      toPubkey: recipient.publicKey,
      lamports: 1 * LAMPORTS_PER_SOL,
    })
  );
  tx.recentBlockhash = blockhash;
  tx.feePayer = payer.publicKey;
  tx.sign(payer);

  const rawTx = tx.serialize();
  const txSig = await connection.sendRawTransaction(rawTx);
  console.log('Transfer sig:', txSig);

  // Check balances
  const payerBalance = await connection.getBalance(payer.publicKey);
  const recipientBalance = await connection.getBalance(recipient.publicKey);
  console.log('Payer balance after:', payerBalance);
  console.log('Recipient balance:', recipientBalance);

  // Test 6: getSignatureStatuses
  console.log('\n--- Test 6: getSignatureStatuses ---');
  const statuses = await connection.getSignatureStatuses([txSig, 'fakesig123']);
  console.log('Statuses:', JSON.stringify(statuses.value, null, 2));

  // Test 7: getSlot & getBlockHeight
  console.log('\n--- Test 7: getSlot & getBlockHeight ---');
  const slot = await connection.getSlot();
  const blockHeight = await connection.getBlockHeight();
  console.log('Slot:', slot, 'Block height:', blockHeight);

  // Test 8: getAccountInfo for non-existent account
  console.log('\n--- Test 8: getAccountInfo for non-existent ---');
  const randomKey = Keypair.generate().publicKey;
  const accInfo = await connection.getAccountInfo(randomKey);
  console.log('Account info (non-existent):', accInfo);

  console.log('\n=== All basic tests passed! ===');
}

main().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
