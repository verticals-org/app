// Signs for the dev-only test wallet (src/mvp/dev.ts, ?wallet=test) with a devnet keypair. The key
// stays in this process; only the dev app on localhost:3001 may ask.
// Usage: pnpm dev:signer [keypair.json], default ~/.config/solana/verticals-devnet.json
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";

import { Keypair, VersionedTransaction } from "@solana/web3.js";

const ORIGIN = "http://localhost:3001";
const file = process.argv[2] ?? `${homedir()}/.config/solana/verticals-devnet.json`;
const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
const address = keypair.publicKey.toBase58();

createServer(async (req, res) => {
  if (req.headers.origin !== ORIGIN) return res.writeHead(403).end();
  res.setHeader("access-control-allow-origin", ORIGIN);
  if (req.method !== "POST") return res.end(address);
  let body = "";
  for await (const chunk of req) body += chunk;
  const transaction = VersionedTransaction.deserialize(Buffer.from(body, "base64"));
  transaction.sign([keypair]);
  res.end(Buffer.from(transaction.serialize()).toString("base64"));
}).listen(8788, "127.0.0.1", () => console.log(`Signing for ${address} on 127.0.0.1:8788`));
