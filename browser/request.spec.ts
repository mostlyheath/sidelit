import { PI, PLAN, dragSelect, editor, expect, test, toolbar } from "./fixtures";
import type { Page } from "@playwright/test";

const composer = (page: Page) => page.getByRole("region", { name: "Sidelit request" });
const actions = (page: Page) => page.getByRole("group", { name: "Ask about selection" });

async function selectSecondParagraph(page: Page) {
  await dragSelect(page, editor(page).getByText("The second paragraph explains"), 4, 300);
  await expect(actions(page)).toBeVisible();
  const quote = await page.evaluate(() => window.getSelection()!.toString());
  expect(quote.length).toBeGreaterThan(10);
  return quote;
}

test("selecting text offers Explain, Review, and Change", async ({ page }) => {
  await selectSecondParagraph(page);
  await expect(actions(page).getByRole("button")).toHaveText(["Explain", "Review", "Change", "Show me…"]);
});

for (const intent of ["Explain", "Review", "Change"] as const) {
  test(`${intent} opens the composer with the quote`, async ({ page }) => {
    const quote = await selectSecondParagraph(page);
    await actions(page).getByRole("button", { name: intent }).click();
    await expect(composer(page)).toBeVisible();
    await expect(composer(page).getByRole("group", { name: "Request intent" }).getByRole("button", { name: intent })).toHaveAttribute("aria-pressed", "true");
    await composer(page).getByText("Attached context").click();
    await expect(composer(page).locator(".feedback-excerpt")).toHaveText(quote);
  });
}

test("a request goes to the one Pi session and a finished turn is not called a success", async ({ page, mock }) => {
  const quote = await selectSecondParagraph(page);
  await actions(page).getByRole("button", { name: "Change" }).click();
  const send = composer(page).getByRole("button", { name: "Send to Pi" });
  // A change needs an instruction.
  await expect(send).toBeDisabled();
  await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Make this one sentence.");
  await expect(composer(page).getByRole("button", { name: /^to pi · notes/ })).toBeVisible();
  // The app asks Pi's status every 1.5 seconds. Held, so the first reply cannot replace the receipt before it is seen.
  await mock.hold("feedback_status");
  await send.click();

  await expect(composer(page).getByRole("status").filter({ hasText: "Received, waiting for Pi to accept" })).toBeVisible();
  await mock.release("feedback_status");
  const [call] = await mock.calls("send_feedback");
  const [opened] = await mock.calls("open_document");
  const message = call.args.message as { intent: string; instruction: string; selection: { type: string; text: string }; document: { path: string; diskHash: string; revision: number } };
  expect(call.args.targetId).toBe(PI.id);
  expect(message.intent).toBe("edit");
  expect(message.instruction).toContain("Make this one sentence.");
  expect(message.selection).toMatchObject({ type: "text", text: quote });
  // The document's identity was captured with the selection (invariant 15).
  expect(message.document).toMatchObject({ path: PLAN, revision: 0, diskHash: (opened.result as { snapshot: { hash: string } }).snapshot.hash });

  // Pi ends its turn. The app says only that the turn ended (invariant 16).
  await mock.settle();
  await expect(composer(page).getByRole("status").filter({ hasText: "Turn ended, not checked" })).toBeVisible();
  await expect(composer(page)).not.toContainText(/success|succeeded|done|complete/i);
  expect(await mock.documentWrites()).toEqual([]);
});

test("hiding the composer keeps the draft request", async ({ page, mock }) => {
  await selectSecondParagraph(page);
  await actions(page).getByRole("button", { name: "Review" }).click();
  await composer(page).getByRole("textbox", { name: "Request instruction" }).fill("Is the split clear?");
  await composer(page).getByRole("button", { name: "Hide" }).click();
  await expect(composer(page)).toBeHidden();

  // The toolbar says a draft is waiting, and opening it brings back the same request.
  const request = toolbar(page).getByRole("button", { name: "Request. Unsent draft" });
  await expect(request).toBeVisible();
  await request.click();
  await expect(composer(page)).toBeVisible();
  await expect(composer(page).getByRole("textbox", { name: "Request instruction" })).toHaveValue("Is the split clear?");
  await expect(composer(page).getByRole("group", { name: "Request intent" }).getByRole("button", { name: "Review" })).toHaveAttribute("aria-pressed", "true");
  expect(await mock.calls("send_feedback")).toEqual([]);
});
