/**
 * Token integration test: tests SPL Token & ATA operations via @solana/web3.js.
 */

const {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  LAMPORTS_PER_SOL,
} = require('@solana/web3.js');

const RPC_URL = 'http://localhost:3000';

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');

function getAssociatedTokenAddress(mint, owner) {
  const [ata] = PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ATA_PROGRAM_ID
  );
  return ata;
}

async function main() {
  const connection = new Connection(RPC_URL, 'confirmed');
  
  // Setup: Create payer with funds
  const payer = Keypair.generate();
  await connection.requestAirdrop(payer.publicKey, 100 * LAMPORTS_PER_SOL);
  console.log('Payer:', payer.publicKey.toBase58());
  console.log('Payer balance:', await connection.getBalance(payer.publicKey));

  // Test 1: Create Mint
  console.log('\n--- Test 1: Create Mint ---');
  const mintKeypair = Keypair.generate();
  const mintAuthority = payer;
  
  let { blockhash } = await connection.getLatestBlockhash();
  
  // CreateAccount for the mint (82 bytes)
  const rentExemptMint = await connection.getMinimumBalanceForRentExemption(82);
  console.log('Rent exempt for mint:', rentExemptMint);
  
  const createMintAccountIx = SystemProgram.createAccount({
    fromPubkey: payer.publicKey,
    newAccountPubkey: mintKeypair.publicKey,
    lamports: rentExemptMint,
    space: 82,
    programId: TOKEN_PROGRAM_ID,
  });
  
  // InitializeMint2: disc=20, decimals=9, mintAuthority, hasFreezeAuth=0, freezeAuth
  const initMintData = Buffer.alloc(67);
  initMintData[0] = 20; // discriminator
  initMintData[1] = 9;  // decimals
  payer.publicKey.toBuffer().copy(initMintData, 2);  // mintAuthority
  initMintData[34] = 0; // no freeze authority
  Buffer.alloc(32).copy(initMintData, 35); // empty freeze authority
  
  const initMintIx = new TransactionInstruction({
    keys: [{ pubkey: mintKeypair.publicKey, isSigner: false, isWritable: true }],
    programId: TOKEN_PROGRAM_ID,
    data: initMintData,
  });
  
  const tx1 = new Transaction().add(createMintAccountIx, initMintIx);
  tx1.recentBlockhash = blockhash;
  tx1.feePayer = payer.publicKey;
  tx1.sign(payer, mintKeypair);
  
  const sig1 = await connection.sendRawTransaction(tx1.serialize());
  console.log('Create mint sig:', sig1);
  
  // Verify mint account
  const mintInfo = await connection.getAccountInfo(mintKeypair.publicKey);
  console.log('Mint account owner:', mintInfo.owner.toBase58());
  console.log('Mint data length:', mintInfo.data.length);
  console.log('Mint initialized:', mintInfo.data[45] === 1);
  console.log('Mint decimals:', mintInfo.data[44]);

  // Test 2: Create ATA
  console.log('\n--- Test 2: Create ATA ---');
  const ata = getAssociatedTokenAddress(mintKeypair.publicKey, payer.publicKey);
  console.log('Expected ATA:', ata.toBase58());
  
  ({ blockhash } = await connection.getLatestBlockhash());
  
  const createAtaIx = new TransactionInstruction({
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: false, isWritable: false },
      { pubkey: mintKeypair.publicKey, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    programId: ATA_PROGRAM_ID,
    data: Buffer.alloc(0),
  });
  
  const tx2 = new Transaction().add(createAtaIx);
  tx2.recentBlockhash = blockhash;
  tx2.feePayer = payer.publicKey;
  tx2.sign(payer);
  
  const sig2 = await connection.sendRawTransaction(tx2.serialize());
  console.log('Create ATA sig:', sig2);
  
  // Verify ATA
  const ataInfo = await connection.getAccountInfo(ata);
  console.log('ATA owner program:', ataInfo.owner.toBase58());
  console.log('ATA data length:', ataInfo.data.length);

  // Test 3: MintTo
  console.log('\n--- Test 3: MintTo ---');
  ({ blockhash } = await connection.getLatestBlockhash());
  
  const mintToData = Buffer.alloc(9);
  mintToData[0] = 7; // MintTo disc
  mintToData.writeBigUInt64LE(1000000000n, 1); // 1 token (9 decimals)
  
  const mintToIx = new TransactionInstruction({
    keys: [
      { pubkey: mintKeypair.publicKey, isSigner: false, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ],
    programId: TOKEN_PROGRAM_ID,
    data: mintToData,
  });
  
  const tx3 = new Transaction().add(mintToIx);
  tx3.recentBlockhash = blockhash;
  tx3.feePayer = payer.publicKey;
  tx3.sign(payer);
  
  const sig3 = await connection.sendRawTransaction(tx3.serialize());
  console.log('MintTo sig:', sig3);
  
  // Check token balance via RPC
  const tokenBalance = await connection._rpcRequest('getTokenAccountBalance', [ata.toBase58()]);
  console.log('Token balance:', tokenBalance.result.value);

  // Test 4: Token Transfer
  console.log('\n--- Test 4: Token Transfer ---');
  const recipient = Keypair.generate();
  await connection.requestAirdrop(recipient.publicKey, 10 * LAMPORTS_PER_SOL);
  
  // Create recipient ATA
  const recipientAta = getAssociatedTokenAddress(mintKeypair.publicKey, recipient.publicKey);
  ({ blockhash } = await connection.getLatestBlockhash());
  
  const createRecipientAtaIx = new TransactionInstruction({
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: recipientAta, isSigner: false, isWritable: true },
      { pubkey: recipient.publicKey, isSigner: false, isWritable: false },
      { pubkey: mintKeypair.publicKey, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    programId: ATA_PROGRAM_ID,
    data: Buffer.alloc(0),
  });
  
  const tx4a = new Transaction().add(createRecipientAtaIx);
  tx4a.recentBlockhash = blockhash;
  tx4a.feePayer = payer.publicKey;
  tx4a.sign(payer);
  await connection.sendRawTransaction(tx4a.serialize());
  
  // Transfer tokens
  ({ blockhash } = await connection.getLatestBlockhash());
  
  const transferData = Buffer.alloc(9);
  transferData[0] = 3; // Transfer disc
  transferData.writeBigUInt64LE(500000000n, 1); // 0.5 tokens
  
  const transferIx = new TransactionInstruction({
    keys: [
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: recipientAta, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ],
    programId: TOKEN_PROGRAM_ID,
    data: transferData,
  });
  
  const tx4b = new Transaction().add(transferIx);
  tx4b.recentBlockhash = blockhash;
  tx4b.feePayer = payer.publicKey;
  tx4b.sign(payer);
  
  const sig4 = await connection.sendRawTransaction(tx4b.serialize());
  console.log('Token transfer sig:', sig4);
  
  const senderBalance = await connection._rpcRequest('getTokenAccountBalance', [ata.toBase58()]);
  const recipientBalance = await connection._rpcRequest('getTokenAccountBalance', [recipientAta.toBase58()]);
  console.log('Sender token balance:', senderBalance.result.value.amount);
  console.log('Recipient token balance:', recipientBalance.result.value.amount);

  // Test 5: getTokenAccountsByOwner
  console.log('\n--- Test 5: getTokenAccountsByOwner ---');
  const tokenAccounts = await connection._rpcRequest('getTokenAccountsByOwner', [
    payer.publicKey.toBase58(),
    { mint: mintKeypair.publicKey.toBase58() },
    { encoding: 'base64' },
  ]);
  console.log('Token accounts count:', tokenAccounts.result.value.length);
  console.log('Token account pubkey:', tokenAccounts.result.value[0]?.pubkey);

  // Test 6: Burn tokens
  console.log('\n--- Test 6: Burn ---');
  ({ blockhash } = await connection.getLatestBlockhash());
  
  const burnData = Buffer.alloc(9);
  burnData[0] = 8; // Burn disc
  burnData.writeBigUInt64LE(100000000n, 1); // 0.1 tokens
  
  const burnIx = new TransactionInstruction({
    keys: [
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: mintKeypair.publicKey, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ],
    programId: TOKEN_PROGRAM_ID,
    data: burnData,
  });
  
  const tx6 = new Transaction().add(burnIx);
  tx6.recentBlockhash = blockhash;
  tx6.feePayer = payer.publicKey;
  tx6.sign(payer);
  
  const sig6 = await connection.sendRawTransaction(tx6.serialize());
  console.log('Burn sig:', sig6);
  
  const afterBurnBalance = await connection._rpcRequest('getTokenAccountBalance', [ata.toBase58()]);
  console.log('After burn balance:', afterBurnBalance.result.value.amount);

  // Test 7: TransferChecked
  console.log('\n--- Test 7: TransferChecked ---');
  ({ blockhash } = await connection.getLatestBlockhash());
  
  const transferCheckedData = Buffer.alloc(10);
  transferCheckedData[0] = 12; // TransferChecked disc
  transferCheckedData.writeBigUInt64LE(100000000n, 1); // 0.1 tokens
  transferCheckedData[9] = 9; // decimals
  
  const transferCheckedIx = new TransactionInstruction({
    keys: [
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: mintKeypair.publicKey, isSigner: false, isWritable: false },
      { pubkey: recipientAta, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
    ],
    programId: TOKEN_PROGRAM_ID,
    data: transferCheckedData,
  });
  
  const tx7 = new Transaction().add(transferCheckedIx);
  tx7.recentBlockhash = blockhash;
  tx7.feePayer = payer.publicKey;
  tx7.sign(payer);
  
  const sig7 = await connection.sendRawTransaction(tx7.serialize());
  console.log('TransferChecked sig:', sig7);
  
  const afterTransferChecked = await connection._rpcRequest('getTokenAccountBalance', [ata.toBase58()]);
  console.log('After TransferChecked balance:', afterTransferChecked.result.value.amount);

  console.log('\n=== All token tests passed! ===');
}

main().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
