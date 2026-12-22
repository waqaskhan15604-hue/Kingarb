# ArbScope Ultra 2.1
Vercel-ready, scanner-only triangular spot arbitrage project.

## Update existing GitHub repository
Replace `index.html`, `api/scan.js`, `vercel.json`, and `package.json` with the files in this ZIP. Keep `api/scan.js` inside the `api` folder. Commit changes and redeploy on Vercel.

## Environment variables (optional)
- START_CAPITAL=100
- MIN_NET_PROFIT=0.50

## Important
This version scans one exchange per HTTP request and limits cycles/order-book requests to reduce timeout risk. It may miss opportunities. It uses public CCXT market metadata and order books, with estimated fee metadata. It does not place orders. Validate actual account fee tiers, market precision, minimums, fee currency, and live fills before trading. No profit is guaranteed.
