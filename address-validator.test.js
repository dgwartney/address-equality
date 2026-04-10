/**
 * Unit tests for AddressValidator, LLMClient, and SmartyClient.
 *
 * External HTTP calls (fetch) are mocked via jest.spyOn(global, "fetch").
 * LLMClient and SmartyClient are also mocked at the object level for
 * AddressValidator integration tests to keep those tests fast and focused.
 */

const { AddressValidator, LLMClient, SmartyClient } = require("./address-validator");

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeValidation(street, city, state, zip, rdi = "Residential") {
  return {
    valid: true,
    deliverable: true,
    standardized: { street, city, state, zip },
    metadata: { rdi, lat: 38.8977, lon: -77.0366 },
  };
}

const INVALID = { valid: false, reason: "Address not found in USPS database" };

function mockFetchOk(body) {
  return jest.spyOn(global, "fetch").mockResolvedValue({
    ok: true,
    json: jest.fn().mockResolvedValue(body),
    text: jest.fn().mockResolvedValue(JSON.stringify(body)),
  });
}

function mockFetchError(status, bodyText) {
  return jest.spyOn(global, "fetch").mockResolvedValue({
    ok: false,
    status,
    text: jest.fn().mockResolvedValue(bodyText),
  });
}

// Mocks for AddressValidator integration tests
function makeMockLLM(result) {
  return { complete: jest.fn().mockResolvedValue(JSON.stringify(result)) };
}

function makeMockSmarty(result) {
  return { lookup: jest.fn().mockResolvedValue(result) };
}

// ── LLMClient ────────────────────────────────────────────────────────────────

describe("LLMClient.complete()", () => {
  afterEach(() => jest.restoreAllMocks());

  test("returns joined text from content blocks", async () => {
    mockFetchOk({ content: [{ text: "Hello " }, { text: "world" }] });
    const client = new LLMClient("test-key");
    const result = await client.complete("system prompt", "user input");
    expect(result).toBe("Hello world");
  });

  test("returns empty string when content is missing", async () => {
    mockFetchOk({});
    const client = new LLMClient("test-key");
    const result = await client.complete("system", "user");
    expect(result).toBe("");
  });

  test("throws on non-ok HTTP response", async () => {
    mockFetchError(429, "Rate limit exceeded");
    const client = new LLMClient("test-key");
    await expect(client.complete("system", "user")).rejects.toThrow(
      "Anthropic API error 429: Rate limit exceeded"
    );
  });

  test("passes correct headers and body to fetch", async () => {
    const spy = mockFetchOk({ content: [{ text: "ok" }] });
    const client = new LLMClient("my-api-key", "claude-test-model");
    await client.complete("sys", "msg");

    const [url, options] = spy.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(options.method).toBe("POST");
    expect(options.headers["x-api-key"]).toBe("my-api-key");
    expect(options.headers["anthropic-version"]).toBe("2023-06-01");
    const body = JSON.parse(options.body);
    expect(body.model).toBe("claude-test-model");
    expect(body.messages[0].content).toBe("msg");
  });

  test("uses default model when none provided", async () => {
    const spy = mockFetchOk({ content: [] });
    const client = new LLMClient("key");
    await client.complete("s", "u");
    const body = JSON.parse(spy.mock.calls[0][1].body);
    expect(body.model).toBe("claude-sonnet-4-6");
  });
});

// ── SmartyClient ─────────────────────────────────────────────────────────────

describe("SmartyClient.lookup()", () => {
  afterEach(() => jest.restoreAllMocks());

  const smartyResponse = [{
    delivery_line_1: "1600 PENNSYLVANIA AVE NW",
    analysis: { dpv_match_code: "Y" },
    components: {
      city_name: "WASHINGTON",
      state_abbreviation: "DC",
      zipcode: "20500",
      plus4_code: "0001",
    },
    metadata: { rdi: "Commercial", latitude: 38.8977, longitude: -77.0366 },
  }];

  test("returns valid standardized result for a found address", async () => {
    mockFetchOk(smartyResponse);
    const client = new SmartyClient("auth-id", "auth-token");
    const result = await client.lookup({ street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500" });

    expect(result.valid).toBe(true);
    expect(result.deliverable).toBe(true);
    expect(result.standardized.street).toBe("1600 PENNSYLVANIA AVE NW");
    expect(result.standardized.zip).toBe("20500-0001");
    expect(result.metadata.rdi).toBe("Commercial");
  });

  test("returns valid: false when results array is empty", async () => {
    mockFetchOk([]);
    const client = new SmartyClient("auth-id", "auth-token");
    const result = await client.lookup({ street: "123 Fake St", city: "Nowhere", state: "XX", zip: "00000" });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe("Address not found in USPS database");
  });

  test("returns valid: false when result is not an array", async () => {
    mockFetchOk({ error: "bad request" });
    const client = new SmartyClient("auth-id", "auth-token");
    const result = await client.lookup({ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701" });
    expect(result.valid).toBe(false);
  });

  test("throws on non-ok HTTP response", async () => {
    mockFetchError(401, "Unauthorized");
    const client = new SmartyClient("bad-id", "bad-token");
    await expect(client.lookup({ street: "1 Main St", city: "Anytown", state: "CA", zip: "90210" }))
      .rejects.toThrow("Smarty API error 401: Unauthorized");
  });

  test("uses empty strings for missing city/state/zip fields", async () => {
    const spy = mockFetchOk([]);
    const client = new SmartyClient("id", "token");
    await client.lookup({ street: "100 Main St" });

    const calledUrl = spy.mock.calls[0][0];
    expect(calledUrl).toContain("city=");
    expect(calledUrl).toContain("state=");
    expect(calledUrl).toContain("zipcode=");
  });

  test("marks address as not deliverable when dpv_match_code is not Y", async () => {
    const nonDeliverable = [{ ...smartyResponse[0], analysis: { dpv_match_code: "S" } }];
    mockFetchOk(nonDeliverable);
    const client = new SmartyClient("id", "token");
    const result = await client.lookup({ street: "500 Main St", city: "Denver", state: "CO", zip: "80201" });
    expect(result.deliverable).toBe(false);
  });
});

// ── AddressValidator.match() ─────────────────────────────────────────────────

describe("AddressValidator.match()", () => {
  let validator;

  beforeEach(() => {
    validator = new AddressValidator(makeMockLLM({}), makeMockSmarty({}));
  });

  test("identical standardized addresses match", () => {
    const a = makeValidation("1600 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    const b = makeValidation("1600 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    expect(validator.match(a, b)).toMatchObject({ isMatch: true });
  });

  test("same address different plus4 zip still matches (5-digit comparison)", () => {
    const a = makeValidation("500 TERRY FRANCOIS BLVD", "SAN FRANCISCO", "CA", "94158-2200");
    const b = makeValidation("500 TERRY FRANCOIS BLVD", "SAN FRANCISCO", "CA", "94158-9999");
    expect(validator.match(a, b)).toMatchObject({ isMatch: true });
  });

  test("different street numbers do not match", () => {
    const a = makeValidation("1600 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    const b = makeValidation("1601 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    expect(validator.match(a, b)).toMatchObject({ isMatch: false });
  });

  test("different cities do not match", () => {
    const a = makeValidation("1 INFINITE LOOP", "CUPERTINO", "CA", "95014-2083");
    const b = makeValidation("1 INFINITE LOOP", "SAN JOSE", "CA", "95014-2083");
    expect(validator.match(a, b)).toMatchObject({ isMatch: false });
  });

  test("different states do not match", () => {
    const a = makeValidation("100 MAIN ST", "SPRINGFIELD", "IL", "62701-1000");
    const b = makeValidation("100 MAIN ST", "SPRINGFIELD", "MO", "62701-1000");
    expect(validator.match(a, b)).toMatchObject({ isMatch: false });
  });

  test("invalid reference returns isMatch false with reason", () => {
    const result = validator.match(INVALID, makeValidation("100 MAIN ST", "CHICAGO", "IL", "60601-0000"));
    expect(result).toMatchObject({ isMatch: false, reason: "Reference address is invalid" });
  });

  test("invalid user input returns isMatch false with reason", () => {
    const result = validator.match(makeValidation("100 MAIN ST", "CHICAGO", "IL", "60601-0000"), INVALID);
    expect(result).toMatchObject({ isMatch: false, reason: "Input address is invalid" });
  });

  test("both invalid returns isMatch false with combined reason", () => {
    const result = validator.match(INVALID, INVALID);
    expect(result).toMatchObject({ isMatch: false, reason: "Both addresses are invalid" });
  });
});

// ── AddressValidator.normalize() ─────────────────────────────────────────────

describe("AddressValidator.normalize()", () => {
  let validator;

  beforeEach(() => {
    validator = new AddressValidator(makeMockLLM({}), makeMockSmarty({}));
  });

  test("normalizes to uppercase pipe-delimited string", () => {
    const result = validator.normalize({
      street: "1600 Pennsylvania Ave NW",
      city: "Washington",
      state: "DC",
      zip: "20500-0001",
    });
    expect(result).toBe("1600 PENNSYLVANIA AVE NW|WASHINGTON|DC|20500");
  });

  test("omits undefined fields", () => {
    const result = validator.normalize({ street: "100 MAIN ST", city: "CHICAGO", state: "IL" });
    expect(result).toBe("100 MAIN ST|CHICAGO|IL");
  });
});

// ── AddressValidator.parse() ─────────────────────────────────────────────────

describe("AddressValidator.parse()", () => {
  test("returns parsed JSON from LLM", async () => {
    const parsed = { street: "1600 PENNSYLVANIA AVE NW", city: "WASHINGTON", state: "DC", zip: "20500", confidence: "high", notes: null };
    const llm = makeMockLLM(parsed);
    const validator = new AddressValidator(llm, makeMockSmarty({}));

    const result = await validator.parse("1600 Pennsylvania Ave NW Washington DC 20500");
    expect(result).toEqual(parsed);
    expect(llm.complete).toHaveBeenCalledTimes(1);
  });

  test("returns error object for unrecognizable input", async () => {
    const llm = makeMockLLM({ error: "Not a recognizable address" });
    const validator = new AddressValidator(llm, makeMockSmarty({}));

    const result = await validator.parse("banana");
    expect(result.error).toBe("Not a recognizable address");
  });

  test("throws when LLM returns unparseable text", async () => {
    const llm = { complete: jest.fn().mockResolvedValue("this is not json at all!!!") };
    const validator = new AddressValidator(llm, makeMockSmarty({}));

    await expect(validator.parse("some address")).rejects.toThrow(
      "LLM returned unparseable response"
    );
  });

  test("strips markdown fences before parsing", async () => {
    const payload = { street: "100 MAIN ST", city: "CHICAGO", state: "IL", zip: "60601", confidence: "high", notes: null };
    const llm = { complete: jest.fn().mockResolvedValue("```json\n" + JSON.stringify(payload) + "\n```") };
    const validator = new AddressValidator(llm, makeMockSmarty({}));

    const result = await validator.parse("100 Main St Chicago IL");
    expect(result).toEqual(payload);
  });
});

// ── AddressValidator.validate() ──────────────────────────────────────────────

describe("AddressValidator.validate()", () => {
  test("returns valid result from Smarty", async () => {
    const expected = makeValidation("1600 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    const smarty = makeMockSmarty(expected);
    const validator = new AddressValidator(makeMockLLM({}), smarty);

    const parsed = { street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500" };
    const result = await validator.validate(parsed);
    expect(result).toEqual(expected);
    expect(smarty.lookup).toHaveBeenCalledWith(parsed);
  });

  test("returns invalid result when Smarty finds nothing", async () => {
    const validator = new AddressValidator(makeMockLLM({}), makeMockSmarty(INVALID));
    const result = await validator.validate({ street: "123 Fake St", city: "Nowhere", state: "XX", zip: "00000" });
    expect(result.valid).toBe(false);
  });
});

// ── AddressValidator — custom logger ─────────────────────────────────────────

describe("AddressValidator custom logger", () => {
  test("uses provided logger instead of console", async () => {
    const logLines = [];
    const logger = { log: (msg) => logLines.push(msg) };

    const standardized = makeValidation("100 MAIN ST", "CHICAGO", "IL", "60601-0000");
    const llm = { complete: jest.fn() };
    llm.complete
      .mockResolvedValueOnce(JSON.stringify({ street: "100 Main St", city: "Chicago", state: "IL", zip: "60601", confidence: "high", notes: null }))
      .mockResolvedValueOnce(JSON.stringify({ street: "100 Main St", city: "Chicago", state: "IL", zip: "60601", confidence: "high", notes: null }))
      .mockResolvedValue("Addresses match.");

    const smarty = makeMockSmarty(standardized);
    const validator = new AddressValidator(llm, smarty, { logger });

    await validator.run("100 Main St Chicago IL", "100 Main Street Chicago IL 60601");
    expect(logLines.length).toBeGreaterThan(0);
    expect(logLines.some((l) => l.includes("Parsing"))).toBe(true);
  });

  test("can silence all output with a no-op logger", async () => {
    const consoleSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    const logger = { log: () => {} };

    const standardized = makeValidation("100 MAIN ST", "CHICAGO", "IL", "60601-0000");
    const llm = { complete: jest.fn() };
    llm.complete
      .mockResolvedValueOnce(JSON.stringify({ street: "100 Main St", city: "Chicago", state: "IL", zip: "60601", confidence: "high", notes: null }))
      .mockResolvedValueOnce(JSON.stringify({ street: "100 Main St", city: "Chicago", state: "IL", zip: "60601", confidence: "high", notes: null }))
      .mockResolvedValue("Match.");

    const validator = new AddressValidator(llm, makeMockSmarty(standardized), { logger });
    await validator.run("100 Main St", "100 Main Street");

    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});

// ── AddressValidator.run() — integration ────────────────────────────────────

describe("AddressValidator.run()", () => {
  test("matching addresses returns isMatch true", async () => {
    const standardized = makeValidation("1600 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    const parsed = { street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500", confidence: "high", notes: null };
    const llm = { complete: jest.fn() };
    llm.complete
      .mockResolvedValueOnce(JSON.stringify(parsed))
      .mockResolvedValueOnce(JSON.stringify(parsed))
      .mockResolvedValue("Both addresses are valid and match.");

    const validator = new AddressValidator(llm, makeMockSmarty(standardized), { logger: { log: () => {} } });
    const result = await validator.run(
      "1600 Pennsylvania Ave NW, Washington DC 20500",
      "1600 Penn Ave NW Washington DC"
    );

    expect(result.success).toBe(true);
    expect(result.matchResult.isMatch).toBe(true);
    expect(result.interpretation).toBe("Both addresses are valid and match.");
  });

  test("non-matching addresses returns isMatch false", async () => {
    const refValidation = makeValidation("1600 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    const userValidation = makeValidation("1 INFINITE LOOP", "CUPERTINO", "CA", "95014-2083");

    const llm = { complete: jest.fn() };
    llm.complete
      .mockResolvedValueOnce(JSON.stringify({ street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500", confidence: "high", notes: null }))
      .mockResolvedValueOnce(JSON.stringify({ street: "1 Infinite Loop", city: "Cupertino", state: "CA", zip: "95014", confidence: "high", notes: null }))
      .mockResolvedValue("The addresses do not match.");

    const smarty = { lookup: jest.fn() };
    smarty.lookup
      .mockResolvedValueOnce(refValidation)
      .mockResolvedValueOnce(userValidation);

    const validator = new AddressValidator(llm, smarty, { logger: { log: () => {} } });
    const result = await validator.run(
      "1600 Pennsylvania Ave NW, Washington DC 20500",
      "1 Infinite Loop, Cupertino CA 95014"
    );

    expect(result.success).toBe(true);
    expect(result.matchResult.isMatch).toBe(false);
  });

  test("unrecognizable reference address returns success false", async () => {
    const llm = { complete: jest.fn().mockResolvedValue(JSON.stringify({ error: "Not a recognizable address" })) };
    const validator = new AddressValidator(llm, makeMockSmarty({}), { logger: { log: () => {} } });

    const result = await validator.run("not an address", "1600 Pennsylvania Ave NW");
    expect(result.success).toBe(false);
    expect(result.error).toBe("Not a recognizable address");
  });

  test("unrecognizable user input address returns success false", async () => {
    const validParsed = { street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500", confidence: "high", notes: null };
    const llm = { complete: jest.fn() };
    llm.complete
      .mockResolvedValueOnce(JSON.stringify(validParsed))
      .mockResolvedValueOnce(JSON.stringify({ error: "Not a recognizable address" }));

    const validator = new AddressValidator(llm, makeMockSmarty({}), { logger: { log: () => {} } });
    const result = await validator.run("1600 Pennsylvania Ave NW", "not an address");

    expect(result.success).toBe(false);
    expect(result.error).toBe("Not a recognizable address");
  });

  test("non-matching result logs the reason", async () => {
    const logLines = [];
    const logger = { log: (msg) => logLines.push(msg) };

    const refValidation = makeValidation("100 MAIN ST", "CHICAGO", "IL", "60601-0000");
    const userValidation = makeValidation("200 MAIN ST", "CHICAGO", "IL", "60601-0000");

    const llm = { complete: jest.fn() };
    llm.complete
      .mockResolvedValueOnce(JSON.stringify({ street: "100 Main St", city: "Chicago", state: "IL", zip: "60601", confidence: "high", notes: null }))
      .mockResolvedValueOnce(JSON.stringify({ street: "200 Main St", city: "Chicago", state: "IL", zip: "60601", confidence: "high", notes: null }))
      .mockResolvedValue("Addresses do not match.");

    const smarty = { lookup: jest.fn() };
    smarty.lookup
      .mockResolvedValueOnce(refValidation)
      .mockResolvedValueOnce(userValidation);

    const validator = new AddressValidator(llm, smarty, { logger });
    await validator.run("100 Main St Chicago", "200 Main St Chicago");

    expect(logLines.some((l) => l.includes("DO NOT match"))).toBe(true);
  });
});
