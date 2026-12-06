const SANDBOX_API_URL = 'https://api-m.sandbox.paypal.com';
const LIVE_API_URL = 'https://api-m.paypal.com';

type JsonRecord = Record<string, unknown>;

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getPayPalApiUrl() {
  return process.env.PAYPAL_ENV === 'live' ? LIVE_API_URL : SANDBOX_API_URL;
}

export async function getPayPalAccessToken() {
  const clientId = process.env.PAYPAL_CLIENT_ID || process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID;
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error('PayPal server credentials are not configured.');
  }

  const response = await fetch(`${getPayPalApiUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    cache: 'no-store',
  });

  const payload: unknown = await response.json();
  if (!response.ok || !isJsonRecord(payload) || typeof payload.access_token !== 'string') {
    throw new Error('PayPal server authentication failed.');
  }

  return payload.access_token;
}
