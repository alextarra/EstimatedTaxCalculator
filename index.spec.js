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
const exportButton = page => button(page, "Export all years (HTML)");

async function downloadReport(page, testInfo) {
  await expect(exportButton(page)).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton(page).click()]);
  const path = testInfo.outputPath("report.html");
  await download.saveAs(path);
  const report = await page.context().newPage();
  await report.goto(pathToFileURL(path).href);
  return { filename: download.suggestedFilename(), report };
}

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

  it.describe("Quarterly breakdown", () => {
    it("should fill and save the rounded employer maximum when earlier quarters have contributions", async ({ page }) => {
      // Arrange
      await page.goto(calculator);
      await page.getByLabel("Include employer").check();
      await profit(page).fill("11378.57");
      const inputs = page.getByLabel("Employer 401(k)", { exact: true });
      await inputs.first().fill("1550");
      const panel = page.locator("#limit-1");
      await expect(panel).toContainText("Max Contribution:$564.94");

      // Act
      await button(page, "Max").nth(1).click();

      // Assert
      await expect(inputs.nth(1)).toHaveValue("565");
      await expect(inputs.first()).toHaveValue("1550");
      await expect(panel).toContainText("Over limit by $0.06");
      await expect(page.locator("#results-1")).toContainText("Less employer 401(k)-$2,115.00");
      await page.reload();
      await expect(inputs.nth(1)).toHaveValue("565");
      await expect(button(page, "Max").nth(2)).toBeDisabled();
    });

    it("should show the employer excess beside the input and both credits after payments", async ({ page }) => {
      // Arrange
      await page.goto(calculator);
      await page.getByLabel("Federal income-tax rate").fill("24");
      await page.getByLabel("State income-tax rate").fill("5.3");
      await page.getByLabel("Include employer").check();
      await profit(page).fill("3182.85");

      // Act
      await page.getByLabel("Employer 401(k)", { exact: true }).first().fill("600");
      await page.getByLabel("IRS payment made").first().fill("1107");
      await page.getByLabel("State payment made").first().fill("137");

      // Assert
      const employer = page.locator("#limit-0");
      await expect(employer).toContainText("$591.60");
      await expect(employer).toContainText("Over limit by $8.40");
      const results = page.locator("#results-0");
      await expect(results.getByText("Self-employment tax", { exact: true })).toHaveCount(1);
      await expect(results.locator(".result-row")).toHaveText([
        "Net SE profit$3,182.85", "Less ½ SE-tax deduction-$224.86", "Less employer 401(k)-$600.00",
        "Taxable income$2,357.99", "Income tax$565.92", "Self-employment tax$449.72",
        "Total owed (cumulative)$1,015.64", "Paid in prior quarters$0.00", "Recommended payment$1,016",
        "Payment made this quarter$1,107.00", "Overpaid$91.36", "State tax owed (cumulative)$124.97",
        "Paid in prior quarters$0.00", "Recommended payment$125", "Payment made this quarter$137.00", "Overpaid$12.03"
      ]);
    });

    it("should separate deductions and apply each payment once when prior quarters have payments", async ({ page }) => {
      // Arrange
      await seedStorage(page, "estTaxCalc.v3", JSON.stringify(legacy));
      await page.goto(calculator);
      const results = page.locator("#results-1");

      // Act
      await page.getByLabel("IRS payment made").nth(1).fill("100");

      // Assert
      await expect(results).toContainText("Less employee 401(k)-$1,900.00");
      await expect(results).toContainText("Less employer 401(k)-$737.00");
      await expect(results).toContainText("Paid in prior quarters$3,200.00");
      await expect(results).toContainText("Remaining balance$3,753.72");
    });
  });

  it.describe("HTML report", () => {
    it("should download every year of just the selected business without changing the open year", async ({ page }, testInfo) => {
      // Arrange
      await seedStorage(page, "estTaxCalc.v3", JSON.stringify(legacy));
      await page.goto(calculator);
      await submitAction(page, "Add year", "2024");
      await profit(page).fill("-300.25");
      await page.getByLabel("IRS payment made").first().fill("71");
      await submitAction(page, "Add business", "Other");
      await profit(page).fill("999888");
      await business(page).selectOption("Default");
      const before = await page.evaluate(() => localStorage.getItem("estTaxCalc.v4"));

      // Act
      const { filename, report } = await downloadReport(page, testInfo);

      // Assert
      expect(filename).toBe("estimated-tax-Default-all-years.html");
      await expect(report.getByRole("heading", { name: "Default", exact: true })).toBeVisible();
      await expect(report.getByRole("heading", { name: /^Tax year / })).toHaveText(["Tax year 2024", "Tax year 2026"]);
      const overview = report.getByRole("table", { name: "Annual overview" });
      await expect(overview.getByRole("row")).toHaveCount(3);
      await expect(overview.getByRole("row").last()).toContainText("$25,701.00");
      await expect(report.locator("body")).not.toContainText("Other");
      await expect(report.locator("body")).not.toContainText("999,888");
      const firstYear = report.getByRole("region", { name: "Tax year 2024" });
      await expect(firstYear).toContainText("-$300.25");
      await expect(firstYear).toContainText("$71 overpaid");
      const lastYear = report.getByRole("region", { name: "Tax year 2026" });
      await expect(lastYear).toContainText("27.5%");
      await expect(lastYear).toContainText("6.2%");
      await expect(lastYear).toContainText("$65,000.00");
      await expect(lastYear.getByRole("row", { name: /Net SE profit/ }).getByRole("cell")).toHaveText(
        ["$11,200.75", "$8,400.00", "-$500.00", "$6,600.25"]
      );
      for (const amount of ["$1,150.00", "$312.00", "$610.00", "$3,957", "$235", "$3,103.00", "$4,777.06",
        "$20,782.28", "$3,631.44", "$5,715.13", "$9,346.56", "$7,090.00", "$2,257", "$1,288.50", "$1,369.00", "$80 overpaid"]) {
        await expect(lastYear).toContainText(amount);
      }
      await expect(year(page)).toHaveValue("2024");
      await expect(profit(page)).toHaveValue("-300.25");
      await expect(page.locator("#summary")).toContainText("$71 overpaid");
      expect(await page.evaluate(() => localStorage.getItem("estTaxCalc.v4"))).toBe(before);
    });

    it("should render the name as text and exclude disabled contributions when opening a single-year report", async ({ page }, testInfo) => {
      // Arrange
      const name = 'Studio <b>East</b> & "Café" / West';
      await page.goto(calculator);
      await submitAction(page, "Add business", name);
      await page.getByLabel("Include employee").check();
      await page.getByLabel("Employee 401(k)", { exact: true }).first().fill("200");
      await page.getByLabel("Include employee").uncheck();

      // Act
      const { filename, report } = await downloadReport(page, testInfo);

      // Assert
      expect(filename).toMatch(/^estimated-tax-[^/:*?"<>|\\]+-all-years\.html$/);
      await expect(report.getByRole("heading", { name, exact: true })).toBeVisible();
      await expect(report.locator("script, b, link, iframe, img")).toHaveCount(0);
      await expect(report.getByRole("heading", { name: /^Tax year / })).toHaveText(["Tax year 2030"]);
      await expect(report.locator("body")).not.toContainText("$200.00");
      await report.emulateMedia({ media: "print" });
      await expect(report.getByText("Tax year 2030", { exact: true })).toBeVisible();
    });

    it("should disable download when the selected business or its last year has been deleted", async ({ page }) => {
      // Arrange
      await page.goto(calculator);

      // Act
      await submitAction(page, "Delete year", null);

      // Assert
      await expect(exportButton(page)).toBeDisabled();
      await submitAction(page, "Delete business", null);
      await expect(exportButton(page)).toBeDisabled();
      await submitAction(page, "Add business", "New");
      await expect(exportButton(page)).toBeEnabled();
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
