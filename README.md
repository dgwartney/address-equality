# Address Validator

Confirms that an address provided by a user matches the address on file in a system of record — a common step in identity verification, account authentication, and fraud prevention workflows. For example: verifying that a caller's stated address matches what is stored in a CRM, or confirming a customer's billing address before processing a sensitive transaction.

The library handles the full normalization problem: users rarely type addresses exactly as they appear in a database. It uses Claude to parse free-text input into structured components and the [Smarty US Street Address API](https://www.smarty.com/docs/cloud/us-street-api) to standardize both addresses against the USPS database before comparing them. This means `"1600 Penn Ave NW Washington DC"` and `"1600 Pennsylvania Avenue Northwest, Washington, D.C. 20500"` correctly resolve to the same address.

## Use cases

- **Identity verification** — confirm a user-provided address matches the one on file before granting access or completing a transaction
- **Account authentication** — use address as a knowledge-based factor in a multi-step verification flow
- **Fraud prevention** — flag mismatches between a stated address and a system of record for manual review
- **Data quality** — standardize and deduplicate addresses across systems using USPS-canonical forms
- **Contact center agents** — give AI agents a reliable, structured way to verify caller identity without brittle string matching

## How it works

1. **Parse** — Claude extracts structured components (street, city, state, zip) from both free-text addresses
2. **Validate** — Smarty standardizes each address against the USPS database
3. **Compare** — The two USPS-standardized addresses are normalized and compared field-by-field
4. **Interpret** — Claude summarizes the result in plain language, noting whether the address is residential or commercial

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

## Using without a package manager

The only runtime dependency is `dotenv`, which is used to load credentials from a `.env` file. You can avoid it entirely by supplying the environment variables directly. The three classes (`LLMClient`, `SmartyClient`, `AddressValidator`) have no dependencies of their own — only the CLI entry point and `.env` loading use external packages.

**Node.js 20.6 or later** — use the built-in `--env-file` flag:

```bash
cp .env.example .env
# fill in .env, then:
node --env-file=.env address-validator.js "<reference>" "<input>"
```

**Node.js 18–19** — export the variables in your shell before running:

```bash
export ANTHROPIC_API_KEY=your-anthropic-api-key
export SMARTY_AUTH_ID=your-smarty-auth-id
export SMARTY_AUTH_TOKEN=your-smarty-auth-token
node address-validator.js "<reference>" "<input>"
```

Or prefix them inline for a one-off run:

```bash
ANTHROPIC_API_KEY=... SMARTY_AUTH_ID=... SMARTY_AUTH_TOKEN=... \
  node address-validator.js "<reference>" "<input>"
```

When embedding the classes in another script without a module system, copy the three class definitions and constants directly from `address-validator.js` (lines 15–288, stopping before `module.exports`) and pass credentials directly to the constructors:

```js
// Paste the class definitions here (no require/import needed)
// ...LLMClient, SmartyClient, AddressValidator...

const validator = new AddressValidator(
  new LLMClient("your-anthropic-api-key"),
  new SmartyClient("your-smarty-auth-id", "your-smarty-auth-token")
);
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

## Using as a Kore AI Agent Platform Code Tool

Kore AI [Code Tools](https://docs.kore.ai/agent-platform/tools/code/) run JavaScript in a sandboxed Node.js environment. There is no file system, no `require()`, and no npm packages — but `fetch` is available natively. Credentials are injected via `context.env` rather than `process.env`.

Because the three classes in this library (`LLMClient`, `SmartyClient`, `AddressValidator`) have no `require` calls of their own, they can be pasted directly into the code tool editor and wrapped in the required `execute` function.

### 1. Configure environment variables

In the code tool's **Environment** tab, add three entries and mark each as a secret:

| Name | Value |
|---|---|
| `ANTHROPIC_API_KEY` | Your Anthropic API key |
| `SMARTY_AUTH_ID` | Your Smarty Auth ID |
| `SMARTY_AUTH_TOKEN` | Your Smarty Auth Token |

### 2. Define input parameters

In the **Input Parameters** tab, add two string parameters:

| Name | Type | Description |
|---|---|---|
| `referenceAddress` | string | The known, trusted address to compare against |
| `userInput` | string | The address supplied by the user or external system |

### 3. Paste the code

Create a new Code Tool and paste the following into the editor. The class definitions are copied verbatim from `address-validator.js` — only the entry point changes.

```javascript
// ── Constants ────────────────────────────────────────────────────────────────

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_API_VERSION = "2023-06-01";
const SMARTY_API_URL = "https://us-street.api.smarty.com/street-address";

// ── LLMClient ────────────────────────────────────────────────────────────────

class LLMClient {
  constructor(apiKey, model = "claude-sonnet-4-6") {
    this.apiKey = apiKey;
    this.model = model;
  }

  async complete(system, userContent) {
    const res = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": ANTHROPIC_API_VERSION,
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 512,
        system,
        messages: [{ role: "user", content: userContent }],
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Anthropic API error ${res.status}: ${body}`);
    }

    const data = await res.json();
    return data.content?.map((b) => b.text || "").join("") || "";
  }
}

// ── SmartyClient ─────────────────────────────────────────────────────────────

class SmartyClient {
  constructor(authId, authToken) {
    this.authId = authId;
    this.authToken = authToken;
  }

  async lookup(parsed) {
    const params = new URLSearchParams({
      "auth-id": this.authId,
      "auth-token": this.authToken,
      street: parsed.street,
      city: parsed.city || "",
      state: parsed.state || "",
      zipcode: parsed.zip || "",
    });

    const res = await fetch(`${SMARTY_API_URL}?${params}`);

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Smarty API error ${res.status}: ${body}`);
    }

    const results = await res.json();

    if (!Array.isArray(results) || !results.length) {
      return { valid: false, reason: "Address not found in USPS database" };
    }

    const match = results[0];
    return {
      valid: true,
      deliverable: match.analysis.dpv_match_code === "Y",
      standardized: {
        street: match.delivery_line_1,
        city: match.components.city_name,
        state: match.components.state_abbreviation,
        zip: `${match.components.zipcode}-${match.components.plus4_code}`,
      },
      metadata: {
        rdi: match.metadata.rdi,
        lat: match.metadata.latitude,
        lon: match.metadata.longitude,
      },
    };
  }
}

// ── AddressValidator ─────────────────────────────────────────────────────────

class AddressValidator {
  constructor(llmClient, smartyClient, { logger = console } = {}) {
    this.llm = llmClient;
    this.smarty = smartyClient;
    this.log = (msg) => logger.log(msg);
  }

  async parse(rawInput) {
    const system = `You are an address parsing assistant. Extract structured US address
components from the user's free-text input.

Return ONLY valid JSON — no markdown fences, no commentary. Schema:
{
  "street": "string",
  "unit": "string or null",
  "city": "string",
  "state": "string (2-letter abbreviation)",
  "zip": "string (5 or 9 digit) or null",
  "confidence": "high | medium | low",
  "notes": "string or null"
}

If the input is clearly not an address, return: { "error": "Not a recognizable address" }`;

    const text = await this.llm.complete(system, rawInput);

    try {
      return JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch {
      throw new Error(`LLM returned unparseable response: ${text}`);
    }
  }

  async validate(parsed) {
    return this.smarty.lookup(parsed);
  }

  async interpret(rawInput, parsed, validation, matchResult) {
    const system = `You explain address validation results to a business user.
Be concise (2-3 sentences). If the address failed, suggest what might be wrong.
If valid, confirm and note whether it is residential or commercial.`;

    return this.llm.complete(
      system,
      `Original input: "${rawInput}"\nParsed: ${JSON.stringify(parsed)}\nValidation: ${JSON.stringify(validation)}\nMatch result: ${JSON.stringify(matchResult)}\n\nSummarize for the user.`
    );
  }

  normalize(standardized) {
    return [
      standardized.street?.toUpperCase().trim(),
      standardized.city?.toUpperCase().trim(),
      standardized.state?.toUpperCase().trim(),
      standardized.zip?.split("-")[0],
    ]
      .filter(Boolean)
      .join("|");
  }

  match(validationA, validationB) {
    const aInvalid = !validationA.valid;
    const bInvalid = !validationB.valid;

    if (aInvalid || bInvalid) {
      const reason = aInvalid && bInvalid
        ? "Both addresses are invalid"
        : aInvalid
          ? "Reference address is invalid"
          : "Input address is invalid";
      return { isMatch: false, reason };
    }

    const normA = this.normalize(validationA.standardized);
    const normB = this.normalize(validationB.standardized);

    return {
      isMatch: normA === normB,
      normalizedReference: normA,
      normalizedInput: normB,
    };
  }

  async run(referenceInput, userInput) {
    const [parsedRef, parsedUser] = await Promise.all([
      this.parse(referenceInput),
      this.parse(userInput),
    ]);

    if (parsedRef.error) return { success: false, error: parsedRef.error };
    if (parsedUser.error) return { success: false, error: parsedUser.error };

    const [validationRef, validationUser] = await Promise.all([
      this.validate(parsedRef),
      this.validate(parsedUser),
    ]);

    const matchResult = this.match(validationRef, validationUser);
    const interpretation = await this.interpret(userInput, parsedUser, validationUser, matchResult);

    return {
      success: true,
      reference: { parsed: parsedRef, validation: validationRef },
      input: { parsed: parsedUser, validation: validationUser },
      matchResult,
      interpretation,
    };
  }
}

// ── Kore AI Code Tool entry point ────────────────────────────────────────────

async function execute(input, context) {
  const { referenceAddress, userInput } = input;

  const validator = new AddressValidator(
    new LLMClient(context.env.ANTHROPIC_API_KEY),
    new SmartyClient(context.env.SMARTY_AUTH_ID, context.env.SMARTY_AUTH_TOKEN),
    { logger: { log: () => {} } }  // suppress console output in the platform
  );

  return validator.run(referenceAddress, userInput);
}
```

> The `run()` method's logging is suppressed with a no-op logger. The platform captures the return value of `execute()` as the tool's output, so logging to console is not needed.

### 4. Tool output

The `execute` function returns the same result object described in the [Result object](#result-object) section above. Configure how the platform exposes that output using the **Output Parameters** tab in the tool editor. There are three modes:

| Mode | When to use |
|---|---|
| **Use Complete Tool Output** | Pass the full result object to the agent as-is (default). The agent receives all fields and can reason over them. |
| **Include Tool Response in Artifacts** | Store the full response in the `artifacts` field of the Execute API response instead of routing it to the agent. |
| **Define Custom Parameters** | Extract specific fields by name and JSON path. Use this to expose only the values the agent needs. |

**Recommended custom parameters for this tool:**

| Name | Type | Path |
|---|---|---|
| `isMatch` | boolean | `matchResult.isMatch` |
| `interpretation` | string | `interpretation` |
| `reason` | string | `matchResult.reason` |
| `standardizedStreet` | string | `input.validation.standardized.street` |

Set **Route to** to **Agent** so the extracted values are available for agent reasoning, or **Artifacts** to return them directly in the API response.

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
