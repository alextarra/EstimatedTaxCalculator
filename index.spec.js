const { test: it, expect } = require("@playwright/test");
const { pathToFileURL } = require("node:url");

const calculator = pathToFileURL("index.html").href;
const legacy = {
  fedRate: 27.5, stateRate: 6.2, soloLimit: 65000, useEmployee: true, useEmployer: true,
  quarters: [
    { income: 11200.75, emp401k: 1150, empr401k: 312, irsPaid: 3200, statePaid: 610 },
    { income: 8400, emp401k: 750, empr401k: 425, irsPaid: 2100, statePaid: 432 },
    { income: -500, emp401k: 0, empr401k: 35, irsPaid: 90, statePaid: 12 },
    { income: 6600.25, emp401k: 360, empr401k: 71, irsPaid: 1700, statePaid: 315 }
  ]
};

const business = page => page.getByRole("combobox", { name: "Business" });
const year = page => page.getByRole("combobox", { name: "Tax year" });
const profit = page => page.getByLabel("Net SE profit").first();
const button = (scope, name) => scope.getByRole("button", { name, exact: true });

async function submitAction(page, action, value) {
  await button(page, action).click();
  const dialog = page.getByRole("dialog");
  if (value !== null) await dialog.getByRole("textbox").fill(value);
  await button(dialog, action).click();
}

async function seedStorage(page, key, raw) {
  await page.addInitScript(([key, raw]) => {
    if (!localStorage.length) localStorage.setItem(key, raw);
  }, [key, raw]);
}

async function expectLegacyValues(page) {
  await expect(business(page)).toHaveValue("Default");
  await expect(year(page)).toHaveValue("2026");
  await expect(page.getByLabel("Federal income-tax rate")).toHaveValue("27.5");
  await expect(page.getByLabel("State income-tax rate")).toHaveValue("6.2");
  await expect(page.getByLabel("Solo 401(k) total limit")).toHaveValue("65000");
  await expect(page.getByLabel("Include employee")).toBeChecked();
  await expect(page.getByLabel("Include employer")).toBeChecked();
  for (const [index, quarter] of legacy.quarters.entries()) {
    for (const [name, amount] of Object.entries(quarter)) {
      await expect(page.locator(`#${name}-${index}`)).toHaveValue(String(amount));
    }
  }
  await expect(page.getByText("$25,701.00", { exact: true }).last()).toBeVisible();
}

it.describe("Estimated Tax Payment Calculator", () => {
  it.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date("2030-06-15T12:00:00Z"));
  });

  it.describe("Existing browser data", () => {
    it("should preserve every value under Default in 2026 when upgrading in a later year", async ({ page }) => {
      // Arrange
      await seedStorage(page, "estTaxCalc.v3", JSON.stringify(legacy));

      // Act
      await page.goto(calculator);
      await expectLegacyValues(page);
      await submitAction(page, "Add year", "2027");
      await profit(page).fill("900");
      await submitAction(page, "Add business", "Studio");
      await page.reload();

      // Assert
      await expect(business(page)).toHaveValue("Studio");
      await business(page).selectOption("Default");
      await expect(year(page)).toHaveValue("2027");
      await expect(profit(page)).toHaveValue("900");
      await year(page).selectOption("2026");
      await expectLegacyValues(page);
      expect(await page.evaluate(() => localStorage.getItem("estTaxCalc.v3"))).toBe(JSON.stringify(legacy));
    });

    it("should retain edits and intentional deletions when a legacy backup still exists", async ({ page }) => {
      // Arrange
      await seedStorage(page, "estTaxCalc.v3", JSON.stringify(legacy));
      await page.goto(calculator);

      // Act
      await profit(page).fill("4321");
      await page.reload();
      await expect(profit(page)).toHaveValue("4321");
      await submitAction(page, "Delete business", null);
      await page.reload();

      // Assert
      await expect(business(page)).toBeDisabled();
      await expect(profit(page)).toBeHidden();
      await submitAction(page, "Add business", "Default");
      await expect(year(page)).toHaveValue("2030");
      await expect(profit(page)).toHaveValue("0");
    });

    it("should warn and leave the saved records intact when the new data cannot be read", async ({ page }) => {
      // Arrange
      await seedStorage(page, "estTaxCalc.v4", "{invalid");

      // Act
      await page.goto(calculator);
      await profit(page).fill("88");

      // Assert
      await expect(page.getByRole("status")).toContainText(/not saved/i);
      expect(await page.evaluate(() => localStorage.getItem("estTaxCalc.v4"))).toBe("{invalid");
    });

    it("should protect all stored years when a different year contains a damaged amount", async ({ page }) => {
      // Arrange
      const damaged = { ...legacy, quarters: [{ ...legacy.quarters[0], income: "invalid" }, ...legacy.quarters.slice(1)] };
      const raw = JSON.stringify({
        selected: "Studio",
        businesses: [{ name: "Studio", year: "2026", years: { 2026: legacy, 2027: damaged } }]
      });
      await seedStorage(page, "estTaxCalc.v4", raw);

      // Act
      await page.goto(calculator);
      await profit(page).fill("300");

      // Assert
      expect(await page.evaluate(() => localStorage.getItem("estTaxCalc.v4"))).toBe(raw);
      await expect(page.getByRole("status")).toContainText(/not saved/i);
    });

    it("should preserve newer entries when a second tab edits an older copy", async ({ page, context }) => {
      // Arrange
      await page.goto(calculator);
      const other = await context.newPage();
      await other.goto(calculator);
      await profit(page).fill("2170");

      // Act
      await profit(other).fill("58");

      // Assert
      await expect(other.getByRole("status")).toContainText(/another tab/i);
      await other.reload();
      await expect(profit(other)).toHaveValue("2170");
    });
  });

  it.describe("Business and tax year selectors", () => {
    it("should restore settings, payments and totals when switching years and businesses", async ({ page }) => {
      // Arrange
      await page.goto(calculator);
      await expect(year(page)).toHaveValue("2030");
      await profit(page).fill("1200");
      await page.getByLabel("IRS payment made").first().fill("130");
      await page.getByLabel("Include employee").check();
      await page.getByLabel("Employee 401(k)", { exact: true }).first().fill("100");
      await submitAction(page, "Add year", "2031");
      await expect(profit(page)).toHaveValue("0");
      await page.getByLabel("State income-tax rate").fill("3");
      await profit(page).fill("2500");
      await submitAction(page, "Add business", "Studio");
      await expect(year(page)).toHaveValue("2031");
      await expect(profit(page)).toHaveValue("0");
      await expect(page.getByLabel("State income-tax rate")).toHaveValue("5");
      await profit(page).fill("6000");

      // Act
      await business(page).selectOption("Default");
      await expect(page.getByLabel("State income-tax rate")).toHaveValue("3");
      await expect(profit(page)).toHaveValue("2500");
      await year(page).selectOption("2030");
      await page.reload();

      // Assert
      await expect(year(page)).toHaveValue("2030");
      await expect(profit(page)).toHaveValue("1200");
      await expect(page.getByLabel("Employee 401(k)", { exact: true }).first()).toHaveValue("100");
      await expect(page.locator("#results-1")).toContainText("$130.00");
      await expect(page.locator("#summary")).toContainText("$1,200.00");
      await expect(page.getByText("Payment due ~Jan 15, 2031")).toBeVisible();
      await business(page).selectOption("Studio");
      await expect(year(page).getByRole("option")).toHaveCount(1);
      await expect(profit(page)).toHaveValue("6000");
      await expect(page.getByLabel("Employee 401(k)", { exact: true }).first()).toBeHidden();
      await expect(page.locator("#summary")).toContainText("$6,000.00");
      await expect(page.getByText("Payment due ~Jan 15, 2032")).toBeVisible();
      await expect(page.locator("#results-1")).not.toContainText("$130.00");
    });

    it("should display the full name as text when a business includes markup characters", async ({ page }) => {
      // Arrange
      const name = "Studio <Design> & Partners";
      await page.setViewportSize({ width: 320, height: 720 });
      await page.goto(calculator);

      // Act
      await submitAction(page, "Add business", "  " + name + "  ");
      await page.reload();

      // Assert
      await expect(business(page)).toHaveValue(name);
      await expect(page.getByRole("heading", { name: "Year summary · " + name + " · 2030" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });

    it("should affect only the named records when resetting or deleting a selection", async ({ page }) => {
      // Arrange
      await page.goto(calculator);
      await profit(page).fill("400");
      await submitAction(page, "Add business", "Studio");
      await profit(page).fill("500");
      await submitAction(page, "Add year", "2031");
      await profit(page).fill("600");

      // Act
      await button(page, "Delete year").click();
      await expect(page.getByRole("dialog")).toContainText("Studio");
      await expect(page.getByRole("dialog")).toContainText("2031");
      await expect(page.getByRole("dialog").getByText("Tax year", { exact: true })).toBeHidden();
      await button(page, "Cancel").click();
      await expect(profit(page)).toHaveValue("600");
      await submitAction(page, "Reset year", null);
      await expect(profit(page)).toHaveValue("0");
      await submitAction(page, "Delete year", null);
      await page.reload();

      // Assert
      await expect(year(page)).toHaveValue("2030");
      await expect(profit(page)).toHaveValue("500");
      await submitAction(page, "Delete year", null);
      await expect(year(page)).toBeDisabled();
      await expect(profit(page)).toBeHidden();
      await submitAction(page, "Add year", "2030");
      await expect(profit(page)).toHaveValue("0");
      await submitAction(page, "Delete business", null);
      await page.reload();
      await expect(business(page)).toHaveValue("Default");
      await expect(profit(page)).toHaveValue("400");
    });

    it("should keep the selection unchanged when an empty, duplicate or invalid entry is submitted", async ({ page }) => {
      // Arrange
      await page.goto(calculator);
      await profit(page).fill("730");
      const dialog = page.getByRole("dialog");

      // Act
      for (const name of ["    ", " dEfault "]) {
        await submitAction(page, "Add business", name);
        await expect(dialog).toBeVisible();
        await button(dialog, "Cancel").click();
      }
      for (const value of ["2030", "2e03", "20.5", "-100", "20265"]) {
        await submitAction(page, "Add year", value);
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
      }

      // Assert
      await expect(business(page).getByRole("option")).toHaveCount(1);
      await expect(year(page).getByRole("option")).toHaveCount(1);
      await expect(profit(page)).toHaveValue("730");
    });
  });
});
