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
  <title>Checkout (Hardened App)</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 600px; margin: 40px auto; padding: 20px; line-height: 1.6; }
    .card { border: 1px solid #1a7f37; border-radius: 8px; padding: 24px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }
    .tag { display: inline-block; padding: 4px 8px; font-size: 12px; font-weight: bold; border-radius: 4px; margin-bottom: 12px; }
    .tag-hardened { background: #dcffe4; color: #1a7f37; }
    .status-badge { display: inline-block; padding: 6px 12px; border-radius: 20px; font-weight: bold; }
    .badge-v2 { background: #dcffe4; color: #1a7f37; }
    .badge-v1 { background: #f6f8fa; color: #57606a; }
    button { background: #1a7f37; color: white; border: none; padding: 10px 20px; border-radius: 6px; font-size: 15px; cursor: pointer; }
    button:hover { background: #116327; }
  </style>
</head>
<body>
  <div class="card">
    <span class="tag tag-hardened">HARDENED RESILIENT (PORT ${port})</span>
    <h2>🛒 Store Checkout</h2>
    ${
      isV2
        ? `<div class="status-badge badge-v2">✨ Checkout v2 (One-Click) Active</div>
           <p>Modern streamlined checkout flow enabled via Flagsmith local evaluation.</p>
           <button>Complete One-Click Purchase</button>`
        : `<div class="status-badge badge-v1">📦 Legacy Checkout v1 Active</div>
           <p>Standard multi-step checkout form (Safe Fallback).</p>
           <button>Proceed to Step 2</button>`
    }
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
