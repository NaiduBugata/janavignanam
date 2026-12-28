import assert from "node:assert/strict";
import test from "node:test";
import {
  createEmptyLocationHierarchy,
  extractLocationLabel,
  normalizeLocationHierarchy,
  normalizeSavedLocationScope,
} from "./locationHierarchy.ts";

test("normalizes backend ConstituencyNode { name, division, mandals } structure without React Error #31 objects leaking into string arrays", () => {
  const apiPayload = {
    workspaceId: "default",
    constituencies: [
      {
        name: "Narasaraopet",
        division: "Narasaraopet",
        mandals: [
          {
            name: "Narasaraopet",
            constituency: "Narasaraopet",
            division: "Narasaraopet",
            villages: ["Lingamguntla", "Kakani"],
          },
          {
            name: "Rompicherla",
            constituency: "Narasaraopet",
            division: "Narasaraopet",
            villages: ["Annavaram", "Rompicherla"],
          },
        ],
      },
      {
        name: "Vinukonda",
        division: "Gurazala",
        mandals: [
          {
            name: "Savalyapuram",
            constituency: "Vinukonda",
            division: "Gurazala",
            villages: [{ name: "Karumanchi" }, "Potluru"],
          },
        ],
      },
    ],
  };

  const normalized = normalizeLocationHierarchy(apiPayload);
  assert.deepEqual(normalized.constituencies, ["Narasaraopet", "Vinukonda"]);
  assert.equal(normalized.constituencyNodes.length, 2);
  assert.equal(normalized.constituencyNodes[0].division, "Narasaraopet");
  assert.equal(normalized.constituencyNodes[1].division, "Gurazala");
  assert.deepEqual(normalized.mandalsByConstituency["Narasaraopet"], [
    "Narasaraopet",
    "Rompicherla",
  ]);
  assert.deepEqual(normalized.mandalsByConstituency["Vinukonda"], [
    "Savalyapuram",
  ]);
  assert.deepEqual(normalized.villagesByMandal["Savalyapuram"], [
    "Karumanchi",
    "Potluru",
  ]);
});

test("supports legacy flattened string-array payloads and deduplicates names safely", () => {
  const legacyPayload = {
    constituencies: ["Macherla", "Macherla", "Gurazala"],
    mandalsByConstituency: {
      Macherla: ["Macherla", "Veldurthi"],
      Gurazala: ["Dachepalli"],
    },
    villagesByMandal: {
      Macherla: ["Kambhampadu", "Macherla"],
      Dachepalli: ["Nadikudi"],
    },
  };

  const normalized = normalizeLocationHierarchy(legacyPayload);
  assert.deepEqual(normalized.constituencies, ["Macherla", "Gurazala"]);
  assert.deepEqual(normalized.mandalsByConstituency["Macherla"], [
    "Macherla",
    "Veldurthi",
  ]);
  assert.deepEqual(normalized.villagesByMandal["Dachepalli"], ["Nadikudi"]);
});

test("handles empty datasets cleanly and throws structured errors on null/malformed payloads", () => {
  const empty = normalizeLocationHierarchy({
    workspaceId: "ws-empty",
    constituencies: [],
  });
  assert.deepEqual(empty, createEmptyLocationHierarchy("ws-empty"));

  assert.throws(() => normalizeLocationHierarchy(null), /malformed/i);
  assert.throws(() => normalizeLocationHierarchy({}), /missing 'constituencies'/i);
  assert.throws(
    () =>
      normalizeLocationHierarchy({
        constituencies: [{ division: "X", mandals: [] }],
      }),
    /invalid constituency entry/i,
  );
});

test("extractLocationLabel and normalizeSavedLocationScope never yield [object Object]", () => {
  assert.equal(extractLocationLabel("Vinukonda"), "Vinukonda");
  assert.equal(
    extractLocationLabel({ name: "Sattenapalli", division: "Sattenapalli", mandals: [] }),
    "Sattenapalli",
  );
  assert.equal(extractLocationLabel({ unexpected: 1 }), "");

  const scope = normalizeSavedLocationScope({
    mode: "mandals",
    constituencies: [{ name: "Vinukonda" }],
    mandals: ["Savalyapuram", { name: "Nuzendla" }],
    villages: [],
  });
  assert.deepEqual(scope.constituencies, ["Vinukonda"]);
  assert.deepEqual(scope.mandals, ["Savalyapuram", "Nuzendla"]);
});
