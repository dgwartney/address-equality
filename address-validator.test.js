/**
 * Unit tests for AddressValidator
 *
 * LLMClient and SmartyClient are mocked so tests run without real API calls.
 * AddressValidator.match() and normalize() are tested with real logic.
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

// ── Mocks ────────────────────────────────────────────────────────────────────

function makeMockLLM(parseResult) {
  return {
    complete: jest.fn().mockResolvedValue(JSON.stringify(parseResult)),
  };
}

function makeMockSmarty(lookupResult) {
  return {
    lookup: jest.fn().mockResolvedValue(lookupResult),
  };
}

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

  test("both invalid returns isMatch false", () => {
    const result = validator.match(INVALID, INVALID);
    expect(result.isMatch).toBe(false);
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

// ── AddressValidator.run() — integration ────────────────────────────────────

describe("AddressValidator.run()", () => {
  test("matching addresses returns isMatch true", async () => {
    const standardized = makeValidation("1600 PENNSYLVANIA AVE NW", "WASHINGTON", "DC", "20500-0001");
    const llm = makeMockLLM({ street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500", confidence: "high", notes: null });
    llm.complete
      .mockResolvedValueOnce(JSON.stringify({ street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500", confidence: "high", notes: null }))
      .mockResolvedValueOnce(JSON.stringify({ street: "1600 Pennsylvania Ave NW", city: "Washington", state: "DC", zip: "20500", confidence: "high", notes: null }))
      .mockResolvedValue("Both addresses are valid and match.");

    const smarty = makeMockSmarty(standardized);
    const validator = new AddressValidator(llm, smarty);

    const result = await validator.run(
      "1600 Pennsylvania Ave NW, Washington DC 20500",
      "1600 Penn Ave NW Washington DC"
    );

    expect(result.success).toBe(true);
    expect(result.matchResult.isMatch).toBe(true);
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

    const validator = new AddressValidator(llm, smarty);
    const result = await validator.run(
      "1600 Pennsylvania Ave NW, Washington DC 20500",
      "1 Infinite Loop, Cupertino CA 95014"
    );

    expect(result.success).toBe(true);
    expect(result.matchResult.isMatch).toBe(false);
  });

  test("unrecognizable reference address returns success false", async () => {
    const llm = { complete: jest.fn().mockResolvedValue(JSON.stringify({ error: "Not a recognizable address" })) };
    const validator = new AddressValidator(llm, makeMockSmarty({}));

    const result = await validator.run("not an address", "1600 Pennsylvania Ave NW");
    expect(result.success).toBe(false);
    expect(result.error).toBe("Not a recognizable address");
  });
});
