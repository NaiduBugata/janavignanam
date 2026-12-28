import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { normalizeLocationHierarchy } from "./locationHierarchy.ts";

test("React components render backend { name, division, mandals } payload without React Error #31", async () => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });

  try {
    const [{ LocationScopeSelector }, { PermissionMatrix }, { CreateUserModal }] =
      await Promise.all([
        vite.ssrLoadModule("/src/iam/LocationScopeSelector.tsx"),
        vite.ssrLoadModule("/src/iam/PermissionMatrix.tsx"),
        vite.ssrLoadModule("/src/iam/CreateUserModal.tsx"),
      ]);

    const rawHierarchy = {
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
              villages: ["Karumanchi"],
            },
          ],
        },
      ],
    };

    const normalized = normalizeLocationHierarchy(rawHierarchy);

    // 1. Even if raw backend object structure were passed directly into LocationScopeSelector,
    // defensive normalization renders constituency names and never crashes with React Error #31.
    const selectorHtmlRaw = renderToStaticMarkup(
      React.createElement(LocationScopeSelector, {
        hierarchy: rawHierarchy,
        value: {
          mode: "mandals",
          constituencies: ["Narasaraopet"],
          mandals: ["Narasaraopet"],
          villages: [],
        },
        onChange: () => {},
      }),
    );
    assert.ok(selectorHtmlRaw.includes("Narasaraopet"));
    assert.ok(selectorHtmlRaw.includes("Vinukonda"));
    assert.ok(selectorHtmlRaw.includes("Gurazala Division"));
    assert.equal(selectorHtmlRaw.includes("[object Object]"), false);

    // 2. Render PermissionMatrix with MODULE PERMISSIONS header, global Select All / Clear All,
    // and top-right per-module Select All controls.
    const matrixHtml = renderToStaticMarkup(
      React.createElement(PermissionMatrix, {
        modules: [
          {
            id: "grievances",
            label: "Grievances",
            description: "Citizen petitions",
            actions: { view: "grievances.view", create: "grievances.create" },
          },
          {
            id: "schedule",
            label: "Schedule",
            description: "MP Schedule",
            actions: { view: "schedule.view", share: "schedule.share_whatsapp" },
          },
        ],
        rolePermissions: ["schedule.view"],
        grants: ["grievances.view"],
        denials: [],
        actorPermissions: [
          "grievances.view",
          "grievances.create",
          "schedule.view",
          "schedule.share_whatsapp",
        ],
        actorIsProtectedOwner: true,
        onChange: () => {},
      }),
    );
    assert.ok(matrixHtml.includes("MODULE PERMISSIONS (2 SELECTED)"));
    assert.ok(matrixHtml.includes("Select All"));
    assert.ok(matrixHtml.includes("Clear All"));
    assert.ok(matrixHtml.includes("Select All Grievances permissions"));
    assert.ok(matrixHtml.includes("Select All Schedule permissions"));

    // 3. Render CreateUserModal against normalized hierarchy with WhatsApp onboarding controls
    const modalHtml = renderToStaticMarkup(
      React.createElement(CreateUserModal, {
        token: "test-token",
        roles: [
          {
            id: "pa",
            name: "Personal Assistant",
            description: "PA role",
            permissions: ["schedule.view"],
            isSystem: true,
            isProtected: false,
            isActive: true,
            userCount: 1,
          },
        ],
        modules: [],
        hierarchy: normalized,
        departments: ["Revenue"],
        onClose: () => {},
        onCreated: () => {},
      }),
    );
    assert.ok(modalHtml.includes("Create Workspace User"));
    assert.ok(modalHtml.includes("WhatsApp Mobile Number"));
    assert.ok(modalHtml.includes("owns this WhatsApp number"));
    assert.equal(modalHtml.includes("[object Object]"), false);

    // 4. Confirm permissions.ts helpers normalize +91 default and format statuses cleanly
    const { normalizeWhatsAppInput, formatWhatsAppStatusLabel } = await vite.ssrLoadModule(
      "/src/iam/permissions.ts",
    );
    const waInd = normalizeWhatsAppInput("9876543210");
    assert.equal(waInd.valid, true);
    assert.equal(waInd.e164Digits, "919876543210");
    assert.equal(normalizeWhatsAppInput("12345").valid, false);
    assert.equal(formatWhatsAppStatusLabel("awaiting_template_approval"), "Awaiting Template Approval");
    assert.equal(formatWhatsAppStatusLabel("read"), "Read");
  } finally {
    await vite.close();
  }
});
