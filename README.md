# Address Validator

Validates a user-supplied address against a known reference address to determine if they refer to the same location. Uses Claude (LLM) to parse free-text input and the [Smarty US Street Address API](https://www.smarty.com/docs/cloud/us-street-api) to standardize and verify both addresses against the USPS database before comparing them.

## How it works

1. **Parse** — Claude extracts structured components (street, city, state, zip) from both free-text addresses
2. **Validate** — Smarty standardizes each address against the USPS database
3. **Compare** — The two standardized addresses are normalized and compared
4. **Interpret** — Claude summarizes the result in plain language

## Prerequisites

- Node.js 18+
- A [Smarty](https://www.smarty.com) account with a secret key pair
- An [Anthropic](https://www.anthropic.com) API key

---

## Getting your API keys

### Smarty (address verification)

Smarty offers two key types. This library uses **secret keys**, which are for server-side code only and are not restricted to a hostname.

**1. Create a free account**

Go to [https://www.smarty.com/free-trial](https://www.smarty.com/free-trial) and sign up with just your name and email address. **No credit card is required.** The free trial activates immediately and gives you full API access to test with.

**2. Navigate to API Keys**

After logging in:
- Click your account name in the top-right corner
- Select **Account** from the dropdown
- Click **API Keys** in the left sidebar

**3. Create a secret key pair**

- Under the **Secret Keys** section, click **Add Secret Key**
- Give it a name (e.g., `address-validator`) — optional but recommended
- Click **Create**
- Copy both values immediately — the **Auth Token is only shown once**

| Value | Environment variable | Description |
|---|---|---|
| Auth ID | `SMARTY_AUTH_ID` | Your account identifier — safe to share with Smarty support |
| Auth Token | `SMARTY_AUTH_TOKEN` | Your secret token — treat like a password, never commit to git |

> **Important:** The Auth Token is shown only at creation time. If you lose it, you must delete the key pair and create a new one.

**4. Free trial limits**

The free trial includes **1,000 US address lookups** at no cost, valid for **42 days** — whichever limit is reached first. No credit card is required at any point during the trial. This is enough to develop and fully test the integration end-to-end.

When you are ready to move to production, the **Professional** paid plan starts at **$17/month** for 1,000 lookups/month, scaling up to 170K lookups/month. All plans support up to 25,000 address lookups per second. See [smarty.com/pricing](https://www.smarty.com/pricing/us-address-verification) for the full tier breakdown.

**Key security rules**

- Never put secret keys in client-side (browser) code — use embedded keys for that
- Never commit `.env` to git — it is already listed in `.gitignore`
- If a key is accidentally exposed, delete it immediately from the API Keys page and create a new pair
- The Auth ID alone cannot be used to make API calls — both values are required

---

### Anthropic (Claude LLM)

**1. Create an account**

Go to [https://console.anthropic.com](https://console.anthropic.com) and sign up.

**2. Generate an API key**

- In the Console, click **API Keys** in the left sidebar
- Click **Create Key**
- Give it a name (e.g., `address-validator`)
- Copy the key — it is only shown once

| Value | Environment variable |
|---|---|
| API Key | `ANTHROPIC_API_KEY` |

**3. Add credits**

New accounts require a credit card to activate API access. Go to **Billing** → **Add Credits** to fund your account. Claude usage is pay-per-token; address parsing calls are small and inexpensive.

---

## Setup

```bash
npm install
cp .env.example .env
```

Edit `.env` and fill in your credentials:

```
ANTHROPIC_API_KEY=your-anthropic-api-key
SMARTY_AUTH_ID=your-smarty-auth-id
SMARTY_AUTH_TOKEN=your-smarty-auth-token
```

## Using in your own JavaScript program

Import the three classes and wire them together:

```js
require("dotenv").config();
const { AddressValidator, LLMClient, SmartyClient } = require("./address-validator");

const validator = new AddressValidator(
  new LLMClient(process.env.ANTHROPIC_API_KEY),
  new SmartyClient(process.env.SMARTY_AUTH_ID, process.env.SMARTY_AUTH_TOKEN)
);
```

`AddressValidator` accepts an optional third argument with configuration options:

| Option | Default | Description |
|---|---|---|
| `logger` | `console` | Object with a `log(msg)` method. Pass `{ log: () => {} }` to suppress all output. |

```js
// Suppress all console output
const validator = new AddressValidator(llm, smarty, { logger: { log: () => {} } });

// Route output to your own logger
const validator = new AddressValidator(llm, smarty, { logger: myLogger });
```

### Check if two addresses match

Pass the known reference address as the first argument and the unknown address as the second. The result tells you whether they resolve to the same USPS-standardized address.

```js
const result = await validator.run(
  "1600 Pennsylvania Ave NW, Washington DC 20500",  // reference — the address you know
  "1600 Penn Ave NW Washington DC"                   // input — the address to check
);

if (result.matchResult.isMatch) {
  console.log("Addresses match");
} else {
  console.log("Addresses do not match");
  console.log("Reference standardized to:", result.reference.validation.standardized);
  console.log("Input standardized to:    ", result.input.validation.standardized);
}
```

### Result object

```js
{
  success: true,
  reference: {
    parsed: { street, city, state, zip, confidence, notes },
    validation: {
      valid: true,
      deliverable: true,
      standardized: { street, city, state, zip },
      metadata: { rdi, lat, lon }
    }
  },
  input: {
    parsed: { ... },
    validation: { ... }
  },
  matchResult: {
    isMatch: true | false,
    normalizedReference: "1600 PENNSYLVANIA AVE NW|WASHINGTON|DC|20500",
    normalizedInput:     "1600 PENNSYLVANIA AVE NW|WASHINGTON|DC|20500",
    // or, if one or both addresses were invalid:
    reason: "Reference address is invalid"
          | "Input address is invalid"
          | "Both addresses are invalid"
  },
  interpretation: "Both addresses are valid and refer to the same location..."
}
```

### Handling invalid or unrecognizable addresses

```js
const result = await validator.run(referenceAddress, userInput);

if (!result.success) {
  // One of the inputs could not be parsed as an address at all
  console.error("Parse failed:", result.error);
} else if (!result.reference.validation.valid) {
  console.error("Reference address not found in USPS database");
} else if (!result.input.validation.valid) {
  console.error("Input address not found in USPS database");
} else if (!result.matchResult.isMatch) {
  console.log("Addresses are valid but do not match");
}
```

Network or API failures (e.g., invalid credentials, HTTP errors) throw an `Error` with a descriptive message such as `"Anthropic API error 429: Rate limit exceeded"` or `"Smarty API error 401: Unauthorized"`. Wrap calls in try/catch if you need to handle these separately from logic errors.

### Using the pipeline steps individually

You can call each step directly if you need finer control:

```js
// Parse free-text to structured components
const parsed = await validator.parse("suite 200, 500 Terry Francois Blvd San Francisco CA");
// { street: "500 Terry Francois Blvd", unit: "Suite 200", city: "San Francisco", state: "CA", ... }

// Validate a parsed address against USPS
const validation = await validator.validate(parsed);
// { valid: true, standardized: { street: "500 TERRY FRANCOIS BLVD STE 200", ... } }

// Compare two already-validated results
const matchResult = validator.match(validationA, validationB);
// { isMatch: true, normalizedReference: "...", normalizedInput: "..." }
```

## CLI usage

```bash
node address-validator.js "<reference address>" "<user input address>"
```

**Examples:**

```bash
# Matching addresses expressed differently
node address-validator.js \
  "1600 Pennsylvania Ave NW, Washington DC 20500" \
  "1600 Penn Ave NW Washington DC"

# Addresses that do not match
node address-validator.js \
  "1 Infinite Loop, Cupertino CA 95014" \
  "1600 Amphitheatre Pkwy, Mountain View CA 94043"
```

## Running tests

```bash
npm test
```

Tests mock both the LLM and Smarty clients so no API credentials are required.

---

## Alternative address verification APIs

Smarty is the default in this library, but the `SmartyClient` class can be swapped for any provider by implementing the same `lookup(parsed)` interface. Below are the most common alternatives.

### Google Address Validation API

**Best for:** Projects already using Google Maps or needing global coverage alongside geocoding.

- Validates against both Google's database and USPS data for US addresses
- Returns component-level validation (street number, route, city, zip separately)
- Includes geocoordinates in the response
- **Pricing:** Pay-as-you-go via Google Cloud. Requires a Google Cloud account with billing enabled. A $200/month credit is provided, covering roughly 1,000–2,000 validations depending on the tier
- **Limitation:** Does not confirm USPS deliverability (DPV match) — can accept addresses that are geographically valid but not mail-deliverable
- Docs: [developers.google.com/maps/documentation/address-validation](https://developers.google.com/maps/documentation/address-validation)

### USPS Web Tools API

**Best for:** US-only use cases where cost is the primary concern.

- Free with a USPS Web Tools account — no credit card required
- Validates directly against the authoritative USPS database (CASS-certified)
- Returns standardized address and ZIP+4
- **Limitation:** US addresses only; older XML-based API with less developer-friendly tooling; requires a USPS business account approval
- Docs: [www.usps.com/business/web-tools-apis](https://www.usps.com/business/web-tools-apis/address-information-api.htm)

### Melissa Global Address

**Best for:** Enterprise use cases requiring deep US accuracy plus strong international coverage.

- CASS-certified for US addresses; covers 240+ countries
- Returns deliverability, geocodes, and demographic enrichment
- Better apartment/subpremise handling than Google
- **Pricing:** Free tier available (1,000 lookups/month); paid plans scale by volume
- Docs: [www.melissa.com/developer](https://www.melissa.com/developer)

### Loqate (formerly PCA Predict)

**Best for:** International address validation, especially UK and Europe.

- Covers 250 countries and territories with postal-authority data
- Real-time autocomplete and full verification in one API
- Strong sub-premise (apartment/unit) accuracy internationally
- **Pricing:** Pay-per-use; free trial available
- Docs: [www.loqate.com/developers](https://www.loqate.com/en-us/developers/)

### PostGrid

**Best for:** Teams that also need to send physical mail (postcards, letters) and want verification built into the same workflow.

- CASS-certified for US; Canada Post SERP-certified for Canada
- Combines address verification with a print-and-mail API
- **Pricing:** Free trial available; paid plans by volume
- Docs: [docs.postgrid.com](https://docs.postgrid.com)

### Geocodio

**Best for:** Geocoding-heavy workloads where address verification is secondary.

- 2,500 free lookups/day (no credit card)
- Returns USPS data alongside rooftop geocoordinates
- US and Canada only
- **Pricing:** Free tier; paid plans from ~$0.50 per 1,000 lookups
- Docs: [www.geocod.io/docs](https://www.geocod.io/docs/)

---

### Comparison summary

| Provider | US USPS-certified | International | Free tier | Starts at |
|---|---|---|---|---|
| **Smarty** | Yes | Yes (separate API) | 1,000 lookups / 42 days | $17/month |
| **Google Address Validation** | Partial | Yes (240+ countries) | $200/month credit | Pay-as-you-go |
| **USPS Web Tools** | Yes (authoritative) | No | Free | Free |
| **Melissa** | Yes | Yes (240+ countries) | 1,000 lookups/month | Volume-based |
| **Loqate** | Yes | Yes (250 territories) | Trial available | Pay-per-use |
| **PostGrid** | Yes | US & Canada only | Trial available | Volume-based |
| **Geocodio** | Yes | US & Canada only | 2,500/day free | ~$0.50/1K lookups |

### Swapping providers

To use a different provider, implement a class with the same `lookup(parsed)` signature that `SmartyClient` exposes:

```js
class MyProviderClient {
  async lookup(parsed) {
    // Call your provider's API with parsed.street, parsed.city, parsed.state, parsed.zip
    // Return this shape:
    return {
      valid: true,
      deliverable: true,
      standardized: { street, city, state, zip },
      metadata: { rdi, lat, lon },
    };
    // Or on failure:
    // return { valid: false, reason: "Address not found" };
  }
}

const validator = new AddressValidator(
  new LLMClient(process.env.ANTHROPIC_API_KEY),
  new MyProviderClient(...)
);
```
