import express from 'express';
import { Flagsmith, DefaultFlag } from '@flagsmith/nodejs';
import dotenv from 'dotenv';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Load root .env if present (Docker Compose passes env vars directly)
const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, '../../../.env') });

const app = express();
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 4002;
const flagsmithUrl = process.env.FLAGSMITH_PROXY_URL || 'http://localhost:8001/api/v1/';

// ─── Schema Validation for Remote Config ────────────────────────────────────
// Hardened: guarantees valid typed configuration even if Flagsmith serves malformed data
const CheckoutConfigSchema = z.object({
  maxItems: z.number().int().positive(),
  theme: z.string().min(1),
});

type CheckoutConfig = z.infer<typeof CheckoutConfigSchema>;

const SAFE_FALLBACK_CONFIG: CheckoutConfig = {
  maxItems: 1,
  theme: 'default',
};

// ─── Hardened Flagsmith Client ──────────────────────────────────────────────
// Best practices implemented:
// 1. enableLocalEvaluation: true evaluates flags in-memory in < 1ms
// 2. defaultFlagHandler: returns safe DefaultFlag instead of throwing
// 3. requestTimeoutSeconds: 1, retries: 1, requestRetryDelayMilliseconds: 100
//    ensures fast fallback even on startup outage when no cache exists yet
// 4. environmentRefreshIntervalSeconds: 5 polls in background, decoupling user traffic
const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY || '',
  apiUrl: flagsmithUrl,
  enableLocalEvaluation: true,
  environmentRefreshIntervalSeconds: 5,
  requestTimeoutSeconds: 1,
  retries: 1,
  requestRetryDelayMilliseconds: 100,
  defaultFlagHandler: (_featureName: string) =>
    new DefaultFlag(JSON.stringify(SAFE_FALLBACK_CONFIG), false),
});

app.use(express.json());

/**
 * Safely parses and validates remote config.
 * Returns { valid: false, config: SAFE_FALLBACK_CONFIG } on malformed JSON or wrong types.
 */
function parseCheckoutConfig(raw: unknown): { valid: boolean; config: CheckoutConfig } {
  if (typeof raw !== 'string') {
    return { valid: false, config: SAFE_FALLBACK_CONFIG };
  }
  try {
    const json: unknown = JSON.parse(raw);
    const parsed = CheckoutConfigSchema.safeParse(json);
    if (!parsed.success) {
      return { valid: false, config: SAFE_FALLBACK_CONFIG };
    }
    return { valid: true, config: parsed.data };
  } catch {
    return { valid: false, config: SAFE_FALLBACK_CONFIG };
  }
}

// ─── Healthcheck ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'checkout-hardened' });
});

// ─── Probe Endpoint: /api/checkout/status ────────────────────────────────────
app.get('/api/checkout/status', async (_req, res) => {
  try {
    const flags = await flagsmith.getEnvironmentFlags();
    const enabled = flags.isFeatureEnabled('checkout_v2');
    const rawVal = flags.getFeatureValue('checkout_v2');
    const parsed = parseCheckoutConfig(rawVal);

    // If remote config is malformed or invalid type, safely fall back to v1 checkout
    const safeEnabled = enabled && parsed.valid;

    res.json({
      checkoutV2Enabled: safeEnabled,
      config: parsed.config,
    });
  } catch {
    // Even if Flagsmith fails completely, serve safe fallback with HTTP 200
    res.json({
      checkoutV2Enabled: false,
      config: SAFE_FALLBACK_CONFIG,
    });
  }
});

// ─── Web UI: / ───────────────────────────────────────────────────────────────
app.get('/', async (_req, res) => {
  let isV2 = false;
  try {
    const flags = await flagsmith.getEnvironmentFlags();
    const enabled = flags.isFeatureEnabled('checkout_v2');
    const parsed = parseCheckoutConfig(flags.getFeatureValue('checkout_v2'));
    isV2 = enabled && parsed.valid;
  } catch {
    isV2 = false;
  }

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Checkout | Resilient Integration</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: #f6f6f4;
      color: #18181b;
      margin: 0;
      padding: 48px 20px;
      line-height: 1.5;
    }
    .wrap { max-width: 520px; margin: 0 auto; }
    .card {
      background: #ffffff;
      border: 1px solid #e4e4e7;
      border-radius: 8px;
      padding: 24px 28px;
    }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
      padding-bottom: 14px;
      border-bottom: 1px solid #e4e4e7;
    }
    .env-label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #15803d;
    }
    h1 { margin: 0 0 6px; font-size: 20px; font-weight: 700; }
    .summary {
      background: #f4f4f5;
      border: 1px solid #e4e4e7;
      border-radius: 6px;
      padding: 12px 14px;
      margin: 16px 0;
      font-size: 14px;
    }
    .row { display: flex; justify-content: space-between; margin: 4px 0; }
    .total { border-top: 1px solid #d4d4d8; padding-top: 8px; margin-top: 8px; font-weight: 700; }
    .status-line {
      font-size: 13px;
      font-weight: 600;
      padding: 8px 12px;
      border-radius: 6px;
      border: 1px solid #e4e4e7;
      margin-bottom: 14px;
    }
    .status-ok { color: #15803d; border-color: #bbf7d0; background: #ffffff; }
    .status-v1 { color: #3f3f46; border-color: #d4d4d8; background: #ffffff; }
    .note { font-size: 13.5px; color: #52525b; margin: 0 0 16px; }
    button {
      width: 100%;
      background: #18181b;
      color: #ffffff;
      border: 1px solid #18181b;
      padding: 10px 16px;
      border-radius: 6px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #27272a; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head">
        <h1>Order Checkout</h1>
        <span class="env-label">Hardened App :${port}</span>
      </div>
      <div class="summary">
        <div class="row"><span>Pro Plan (Annual)</span><span>$120.00</span></div>
        <div class="row"><span>Tax</span><span>$0.00</span></div>
        <div class="row total"><span>Total</span><span>$120.00</span></div>
      </div>
      ${
        isV2
          ? `<div class="status-line status-ok">Checkout v2 (One-Click) Active</div>
             <p class="note">Streamlined checkout evaluated in-memory via Flagsmith local evaluation.</p>
             <button type="button">Complete One-Click Purchase</button>`
          : `<div class="status-line status-v1">Legacy Checkout v1 Active (Safe Fallback)</div>
             <p class="note">Standard multi-step checkout served safely during flag fallback.</p>
             <button type="button">Proceed to Step 2</button>`
      }
    </div>
  </div>
</body>
</html>`;

  res.send(html);
});

app.listen(port, () => {
  console.log(`[checkout-hardened] listening on http://localhost:${port}`);
  console.log(`[checkout-hardened] Flagsmith Proxy URL: ${flagsmithUrl}`);
  console.log(`[checkout-hardened] Local evaluation active (interval: 5s, timeout: 1s, retries: 1)`);
});
